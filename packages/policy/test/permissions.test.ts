import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agents, approvals, budgetPeriods, evidence, outboxEvents, payments, permissionVersions, reservations } from '#db';
import { createTestDb, type TestDatabase } from '#db/testing';
import { listAudit } from '#audit';
import type { PermissionRequest } from '#shared';
import { changePermission, getPermission, grantPermission, listPermissions, revokePermission } from '../src/index.ts';
import { codeOf, grantBody, helpers, inDays, useTestKeys } from './helpers.ts';

let database: TestDatabase;
let h: ReturnType<typeof helpers>;
beforeAll(async () => {
  useTestKeys();
  database = await createTestDb();
  h = helpers(database);
  await h.trustMerchant('freshmart');
  await h.trustMerchant('quickfuel', 'fuel');
  await h.trustMerchant('closedshop', 'shopping', 'disabled');
});
afterAll(async () => {
  await database.drop();
});

const grant = (personId: string, body: unknown) => h.tx((t) => grantPermission(t, personId, body));

describe('granting', () => {
  it('creates version 1 with the exact terms, and records and announces it', async () => {
    const owner = await h.owner();
    const body = grantBody(owner.agentId, { merchants: { mode: 'allow', list: ['freshmart'] }, categories: { mode: 'block', list: ['travel'] } });
    const view = await grant(owner.personId, body);
    expect(view).toEqual({
      id: view.id,
      agentId: owner.agentId,
      status: 'active',
      version: 1,
      timezone: 'Asia/Kolkata',
      strictMetadata: false,
      perPaymentMax: { value: 100_000, currency: 'INR' },
      periodLimit: { value: 500_000, currency: 'INR' },
      remaining: { value: 500_000, currency: 'INR' },
      period: 'month',
      validFrom: body.validFrom,
      validTo: body.validTo,
      approvalThreshold: { value: 50_000, currency: 'INR' },
      merchants: { mode: 'allow', list: ['freshmart'] },
      categories: { mode: 'block', list: ['travel'] },
    });
    expect(await getPermission(database.db, owner.personId, view.id)).toEqual(view);

    const [entry] = await listAudit(database.db, owner.personId, { subject: `permission:${view.id}` });
    expect(entry).toMatchObject({ action: 'permission.granted', actor: `person:${owner.personId}` });
    expect(entry?.data).toMatchObject({ version: 1, terms: { perPaymentMax: { value: 100_000 } } });
    const events = await database.db.select().from(outboxEvents).where(eq(outboxEvents.personId, owner.personId));
    expect(events.map((e) => [e.kind, e.payload])).toEqual([['permission.changed', { permissionId: view.id, version: 1 }]]);
  });

  it('allows no period limit', async () => {
    const owner = await h.owner();
    const body: PermissionRequest = { ...grantBody(owner.agentId) };
    delete body.period;
    delete body.periodLimit;
    const view = await grant(owner.personId, body);
    expect(view.period).toBeUndefined();
    expect(view.periodLimit).toBeUndefined();
  });

  it('allows only trusted, active merchants on an allow list', async () => {
    const owner = await h.owner();
    for (const ref of ['unknownshop', 'closedshop']) {
      const work = grant(owner.personId, grantBody(owner.agentId, { merchants: { mode: 'allow', list: ['freshmart', ref] } }));
      await expect(work).rejects.toThrow(`not trusted: ${ref}`);
    }
    // A block list may name anything: it only makes things stricter.
    await expect(grant(owner.personId, grantBody(owner.agentId, { merchants: { mode: 'block', list: ['unknownshop'] } }))).resolves.toBeTruthy();
  });

  it.each<[string, (agentId: string) => unknown]>([
    ['another currency', (a) => grantBody(a, { perPaymentMax: { value: 100, currency: 'USD' } })],
    ['an unknown currency', (a) => grantBody(a, { perPaymentMax: { value: 100, currency: 'XYZ' } })],
    ['a period without a limit', (a) => ({ ...grantBody(a), periodLimit: undefined })],
    ['a per-payment maximum above the period limit', (a) => grantBody(a, { perPaymentMax: { value: 600_000, currency: 'INR' } })],
    ['a zero per-payment maximum', (a) => grantBody(a, { perPaymentMax: { value: 0, currency: 'INR' } })],
    ['a fractional amount', (a) => grantBody(a, { perPaymentMax: { value: 10.5, currency: 'INR' } })],
    ['a negative approval amount', (a) => grantBody(a, { approvalThreshold: { value: -1, currency: 'INR' } })],
    ['an end before the start', (a) => grantBody(a, { validFrom: inDays(2), validTo: inDays(1) })],
    ['an end in the past', (a) => grantBody(a, { validFrom: inDays(-3), validTo: inDays(-2) })],
    ['more than a year', (a) => grantBody(a, { validFrom: inDays(0), validTo: inDays(400) })],
    ['a local time without Z', (a) => grantBody(a, { validTo: '2027-01-01T00:00:00' })],
    ['an offset instead of a zone', (a) => grantBody(a, { timezone: '+05:30' })],
    ['an unknown zone', (a) => grantBody(a, { timezone: 'Mars/Olympus' })],
    ['a list with mode any', (a) => grantBody(a, { merchants: { mode: 'any', list: ['freshmart'] } })],
    ['an empty block list', (a) => grantBody(a, { categories: { mode: 'block', list: [] } })],
    ['a duplicated entry', (a) => grantBody(a, { categories: { mode: 'block', list: ['travel', 'travel'] } })],
    ['an unknown category', (a) => grantBody(a, { categories: { mode: 'allow', list: ['weapons' as never] } })],
    ['a badly formed merchant ref', (a) => grantBody(a, { merchants: { mode: 'block', list: ['Fresh Mart'] } })],
    ['an extra field', (a) => ({ ...grantBody(a), approvedBy: 'agent' })],
    ['a missing field', (a) => ({ ...grantBody(a), timezone: undefined })],
  ])('refuses %s', async (_case, body) => {
    const owner = await h.owner();
    expect(await codeOf(grant(owner.personId, body(owner.agentId)))).toBe('INVALID_INPUT');
    expect((await listPermissions(database.db, owner.personId)).items).toEqual([]);
  });

  it("refuses another person's agent and a disabled agent", async () => {
    const owner = await h.owner();
    const other = await h.owner();
    expect(await codeOf(grant(owner.personId, grantBody(other.agentId)))).toBe('NOT_FOUND');
    await database.db.update(agents).set({ status: 'disabled' }).where(eq(agents.id, owner.agentId));
    expect(await codeOf(grant(owner.personId, grantBody(owner.agentId)))).toBe('STATE_CONFLICT');
  });
});

describe('changing', () => {
  it('adds a version and keeps the old one', async () => {
    const owner = await h.owner();
    const v1 = await grant(owner.personId, grantBody(owner.agentId));
    const v2 = await h.tx((t) =>
      changePermission(t, owner.personId, v1.id, grantBody(owner.agentId, { approvalThreshold: { value: 0, currency: 'INR' }, strictMetadata: true })),
    );
    expect(v2).toMatchObject({ id: v1.id, version: 2, approvalThreshold: { value: 0 }, strictMetadata: true, status: 'active' });
    const versions = await database.db.select().from(permissionVersions).where(eq(permissionVersions.permissionId, v1.id));
    expect(versions.map((v) => [v.version, v.approvalThreshold]).sort()).toEqual([[1, 50_000], [2, 0]]);
    expect((await listAudit(database.db, owner.personId, { subject: `permission:${v1.id}` })).map((e) => e.action)).toEqual([
      'permission.granted',
      'permission.changed',
    ]);
  });

  it('refuses moving it to another agent, and changing a revoked, expired or unknown permission', async () => {
    const owner = await h.owner();
    const second = await h.tx((t) => t.insert(agents).values({ personId: owner.personId, name: 'Second' }).returning({ id: agents.id }));
    const view = await grant(owner.personId, grantBody(owner.agentId));
    const change = (id: string, body: unknown) => h.tx((t) => changePermission(t, owner.personId, id, body));

    expect(await codeOf(change(view.id, grantBody(second[0]?.id ?? '')))).toBe('INVALID_INPUT');
    expect(await codeOf(change('01900000-0000-7000-8000-000000000000', grantBody(owner.agentId)))).toBe('NOT_FOUND');
    const other = await h.owner();
    expect(await codeOf(h.tx((t) => changePermission(t, other.personId, view.id, grantBody(owner.agentId))))).toBe('NOT_FOUND');

    // Versions are immutable, so expire it by adding a version that ends now.
    await database.pool.query(
      `INSERT INTO permission_versions (permission_id, version, currency, per_payment_max, timezone, valid_from, valid_to, approval_threshold)
       VALUES ($1, 2, 'INR', 100, 'UTC', now() - interval '2 days', now() - interval '1 minute', 0)`,
      [view.id],
    );
    expect((await getPermission(database.db, owner.personId, view.id)).status).toBe('expired');
    expect(await codeOf(change(view.id, grantBody(owner.agentId)))).toBe('STATE_CONFLICT');

    const revoked = await grant(owner.personId, grantBody(owner.agentId));
    await h.tx((t) => revokePermission(t, owner.personId, revoked.id));
    expect(await codeOf(change(revoked.id, grantBody(owner.agentId)))).toBe('STATE_CONFLICT');
  });
});

describe('revoking (FR-022)', () => {
  it('cancels unsent payments, releases their money and lists the ones already with the provider', async () => {
    const owner = await h.owner();
    const view = await grant(owner.personId, grantBody(owner.agentId));
    const keep = await grant(owner.personId, grantBody(owner.agentId));
    const [version] = await database.db.select().from(permissionVersions).where(eq(permissionVersions.permissionId, view.id));
    const [keepVersion] = await database.db.select().from(permissionVersions).where(eq(permissionVersions.permissionId, keep.id));
    if (!version || !keepVersion) throw new Error('versions missing');
    const [period] = await database.db
      .insert(budgetPeriods)
      .values({ permissionId: view.id, periodStart: new Date(inDays(-1)), periodEnd: new Date(inDays(29)), limitAmount: 500_000 })
      .returning();
    if (!period) throw new Error('period missing');

    const authorized = await h.payment(owner, version.id, 'AUTHORIZED', { periodId: period.id, amount: 1_000 });
    const pending = await h.payment(owner, version.id, 'PENDING_APPROVAL', { periodId: period.id, amount: 2_000 });
    const submitting = await h.payment(owner, version.id, 'SUBMITTING', { periodId: period.id, amount: 4_000 });
    const unknown = await h.payment(owner, version.id, 'UNKNOWN', { periodId: period.id, amount: 8_000 });
    const done = await h.payment(owner, version.id, 'SUCCEEDED');
    const otherPermission = await h.payment(owner, keepVersion.id, 'AUTHORIZED');

    const result = await h.tx((t) => revokePermission(t, owner.personId, view.id));

    expect(result.permission).toMatchObject({ id: view.id, status: 'revoked' });
    expect(result.agent).toMatchObject({ id: owner.agentId, name: 'Test agent', status: 'active' });
    expect(result.outstanding.map((p) => p.id).sort()).toEqual([submitting, unknown].sort());
    expect(result.outstanding.every((p) => p.permissionId === view.id)).toBe(true);

    const state = async (id: string) => (await database.db.select().from(payments).where(eq(payments.id, id)))[0];
    expect((await state(authorized))?.state).toBe('CANCELLED');
    expect((await state(authorized))?.reasons).toEqual([{ code: 'PERMISSION_REVOKED', message: 'The permission was revoked' }]);
    expect((await state(pending))?.state).toBe('CANCELLED');
    expect((await state(submitting))?.state).toBe('SUBMITTING');
    expect((await state(unknown))?.state).toBe('UNKNOWN');
    expect((await state(done))?.state).toBe('SUCCEEDED');
    expect((await state(otherPermission))?.state).toBe('AUTHORIZED');

    const [after] = await database.db.select().from(budgetPeriods).where(eq(budgetPeriods.id, period.id));
    expect(after?.reserved).toBe(12_000);
    const released = await database.db.select().from(reservations).where(eq(reservations.state, 'RELEASED'));
    expect(released.map((r) => r.paymentId).sort()).toEqual([authorized, pending].sort());
    expect((await database.db.select().from(approvals).where(eq(approvals.paymentId, pending)))[0]?.state).toBe('CANCELLED');
    expect((await database.db.select().from(evidence).where(eq(evidence.paymentId, authorized)))[0]?.revokedAt).toBeInstanceOf(Date);
    expect((await database.db.select().from(evidence).where(eq(evidence.paymentId, otherPermission)))[0]?.revokedAt).toBeNull();

    const decided = await database.db.select().from(outboxEvents).where(sql`${outboxEvents.kind} = 'payment.decided' AND ${outboxEvents.personId} = ${owner.personId}`);
    expect(decided.map((e) => e.payload['paymentId']).sort()).toEqual([authorized, pending].sort());
    expect((await listAudit(database.db, owner.personId, { subject: `permission:${view.id}` })).at(-1)?.action).toBe('permission.revoked');

    expect(await codeOf(h.tx((t) => revokePermission(t, owner.personId, view.id)))).toBe('STATE_CONFLICT');
  });

  it("cannot revoke another person's permission", async () => {
    const owner = await h.owner();
    const other = await h.owner();
    const view = await grant(owner.personId, grantBody(owner.agentId));
    expect(await codeOf(h.tx((t) => revokePermission(t, other.personId, view.id)))).toBe('NOT_FOUND');
    expect((await getPermission(database.db, owner.personId, view.id)).status).toBe('active');
  });
});

describe('listing (FR-007)', () => {
  it('filters by status and pages newest first', async () => {
    const owner = await h.owner();
    const ids: string[] = [];
    for (let n = 0; n < 52; n += 1) ids.push((await grant(owner.personId, grantBody(owner.agentId))).id);
    const revoked = ids[0] ?? '';
    await h.tx((t) => revokePermission(t, owner.personId, revoked));

    const first = await listPermissions(database.db, owner.personId);
    expect(first.items).toHaveLength(50);
    expect(first.items[0]?.id).toBe(ids.at(-1));
    const second = await listPermissions(database.db, owner.personId, { cursor: first.nextCursor ?? '' });
    expect(second.nextCursor).toBeNull();
    expect([...first.items, ...second.items].map((p) => p.id)).toEqual([...ids].reverse());

    expect((await listPermissions(database.db, owner.personId, { status: 'revoked' })).items.map((p) => p.id)).toEqual([revoked]);
    expect((await listPermissions(database.db, owner.personId, { status: 'expired' })).items).toEqual([]);
    const active = await listPermissions(database.db, owner.personId, { status: 'active' });
    expect(active.items.every((p) => p.status === 'active')).toBe(true);

    expect(await codeOf(listPermissions(database.db, owner.personId, { cursor: "x' OR 1=1" }))).toBe('INVALID_INPUT');
    expect(await codeOf(listPermissions(database.db, owner.personId, { status: 'paused' as never }))).toBe('INVALID_INPUT');
    expect((await listPermissions(database.db, (await h.owner()).personId)).items).toEqual([]);
  });
});
