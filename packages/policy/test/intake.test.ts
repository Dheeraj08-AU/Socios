import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { approvals, budgetPeriods, outboxEvents, passkeyChallenges, payments, persons, reservations, stopStates, transition } from '#db';
import { createTestDb, type TestDatabase } from '#db/testing';
import { listAudit } from '#audit';
import type { Memory, PaymentIntent } from '#shared';
import {
  changePermission,
  getPermission,
  grantPermission,
  recheck,
  release,
  requestPayment,
  settle,
  type AgentIdentity,
} from '../src/index.ts';
import { codeOf, grantBody, helpers, useTestKeys } from './helpers.ts';

let database: TestDatabase;
let h: ReturnType<typeof helpers>;
beforeAll(async () => {
  useTestKeys();
  database = await createTestDb();
  h = helpers(database);
  await h.trustMerchant('freshmart');
  await h.trustMerchant('skyair', 'travel');
});
afterAll(async () => {
  await database.drop();
});

let keys = 0;
const key = () => `key-${String(++keys).padStart(8, '0')}`;
const refill: PaymentIntent = { merchant: { ref: 'freshmart', name: 'FreshMart' }, category: 'groceries', amount: { value: 4_000, currency: 'INR' }, purpose: 'Refill order' };
const flight: PaymentIntent = { merchant: { ref: 'skyair', name: 'SkyAir' }, category: 'travel', amount: { value: 4_000_000, currency: 'INR' }, purpose: 'Flight to Delhi' };

/** A person and agent with one permission: Rs 50,000 per payment, Rs 1,00,000 a month, approval above Rs 500. */
async function setup(overrides: Parameters<typeof grantBody>[1] = {}) {
  const owner = await h.owner();
  const permission = await h.tx((t) =>
    grantPermission(t, owner.personId, grantBody(owner.agentId, {
      perPaymentMax: { value: 5_000_000, currency: 'INR' },
      periodLimit: { value: 10_000_000, currency: 'INR' },
      ...overrides,
    })),
  );
  return { owner, permission };
}
const pay = (owner: AgentIdentity, intent: unknown = refill, idempotencyKey: unknown = key(), options = {}) =>
  requestPayment(database.db, owner, intent, idempotencyKey, options);
const paymentRow = async (id: string) => (await database.db.select().from(payments).where(eq(payments.id, id)))[0];

describe('deciding a request', () => {
  it('lets a Rs 40 refill through and holds the money (FR-017, FR-014)', async () => {
    const { owner, permission } = await setup();
    const result = await pay(owner);
    expect(result).toEqual({ paymentId: result.paymentId, state: 'AUTHORIZED', reasons: [{ code: 'WITHIN_POLICY', message: 'Within your spending rules' }] });

    const row = await paymentRow(result.paymentId);
    expect(row).toMatchObject({ state: 'AUTHORIZED', merchantName: 'FRESHMART', merchantVerified: true, amount: 4_000 });
    const [held] = await database.db.select().from(reservations).where(eq(reservations.paymentId, result.paymentId));
    expect(held).toMatchObject({ amount: 4_000, state: 'RESERVED' });
    expect((await getPermission(database.db, owner.personId, permission.id)).remaining).toEqual({ value: 9_996_000, currency: 'INR' });

    const events = await database.db.select().from(outboxEvents).where(eq(outboxEvents.personId, owner.personId));
    expect(events.map((e) => e.kind)).toEqual(['permission.changed', 'payment.authorized', 'payment.decided']);
    const [entry] = await listAudit(database.db, owner.personId, { subject: `payment:${result.paymentId}` });
    expect(entry).toMatchObject({ actor: `agent:${owner.agentId}`, action: 'payment.decided', data: { state: 'AUTHORIZED', merchantVerified: true } });
  });

  it('holds a Rs 40,000 flight for approval, with a passkey challenge bound to it (FR-018)', async () => {
    const { owner } = await setup();
    const result = await pay(owner, flight);
    expect(result.state).toBe('PENDING_APPROVAL');
    expect(result.reasons.map((r) => r.code)).toEqual(['OVER_APPROVAL_THRESHOLD']);
    const expires = Date.parse(result.approvalExpiresAt ?? '');
    expect(expires - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(expires - Date.now()).toBeLessThanOrEqual(15 * 60_000);

    const [approval] = await database.db.select().from(approvals).where(eq(approvals.paymentId, result.paymentId));
    expect(approval?.state).toBe('PENDING');
    const [challenge] = await database.db.select().from(passkeyChallenges).where(eq(passkeyChallenges.personId, owner.personId));
    expect(challenge).toMatchObject({ purpose: 'approval', usedAt: null });
    expect(challenge?.binding?.equals(approval?.intentHash ?? Buffer.alloc(0))).toBe(true);
    // The money is held while waiting, so the person cannot be surprised by an over-budget approval.
    expect((await database.db.select().from(reservations).where(eq(reservations.paymentId, result.paymentId)))[0]?.state).toBe('RESERVED');
    expect(await pay(owner, flight, key())).toMatchObject({ state: 'PENDING_APPROVAL' });
  });

  it('records denials in the history without holding money', async () => {
    const { owner } = await setup();
    const result = await pay(owner, { ...refill, amount: { value: 6_000_000, currency: 'INR' } });
    expect(result.state).toBe('DENIED');
    expect(result.reasons.map((r) => r.code)).toEqual(['OVER_PAYMENT_LIMIT']);
    expect((await paymentRow(result.paymentId))?.state).toBe('DENIED');
    expect(await database.db.select().from(reservations).where(eq(reservations.paymentId, result.paymentId))).toEqual([]);
  });

  it('denies an agent with no permission', async () => {
    const owner = await h.owner();
    const result = await pay(owner);
    expect(result.reasons.map((r) => r.code)).toEqual(['NO_PERMISSION']);
    expect((await paymentRow(result.paymentId))?.permissionVersionId).toBeNull();
  });

  it('denies while stopped (FR-021)', async () => {
    const { owner } = await setup();
    await pay(owner);
    await database.db.update(stopStates).set({ stopped: true, version: 1 }).where(eq(stopStates.agentId, owner.agentId));
    expect((await pay(owner)).reasons.map((r) => r.code)).toEqual(['STOPPED']);
  });

  it('refuses invalid input and changes nothing (FR-035)', async () => {
    const { owner } = await setup();
    const bad: unknown[] = [
      { ...refill, amount: { value: -1, currency: 'INR' } },
      { ...refill, amount: { value: 40.5, currency: 'INR' } },
      { ...refill, amount: { value: 4_000, currency: 'RUPEES' } },
      { ...refill, purpose: '' },
      { ...refill, purpose: 'Pay‮evil' },
      { ...refill, merchant: { ref: 'Fresh Mart', name: 'x' } },
      { ...refill, approved: true },
      null,
      'pay me',
    ];
    for (const body of bad) expect(await codeOf(pay(owner, body))).toBe('INVALID_INPUT');
    for (const badKey of ['short', 'has space in it', undefined, 42]) {
      expect(await codeOf(requestPayment(database.db, owner, refill, badKey))).toBe('INVALID_INPUT');
    }
    expect(await database.db.select().from(payments).where(eq(payments.agentId, owner.agentId))).toEqual([]);
  });

  it('uses the trusted name, not the agent’s, and the permission that lets the request through', async () => {
    const { owner } = await setup({ perPaymentMax: { value: 1_000, currency: 'INR' }, periodLimit: { value: 10_000_000, currency: 'INR' } });
    expect((await pay(owner)).state).toBe('DENIED');
    const wide = await h.tx((t) => grantPermission(t, owner.personId, grantBody(owner.agentId)));
    const result = await pay(owner, { ...refill, merchant: { ref: 'freshmart', name: 'Not Really FreshMart' } });
    expect(result.state).toBe('AUTHORIZED');
    expect((await paymentRow(result.paymentId))?.merchantName).toBe('FRESHMART');
    const [period] = await database.db
      .select({ permissionId: budgetPeriods.permissionId })
      .from(reservations)
      .innerJoin(budgetPeriods, eq(budgetPeriods.id, reservations.budgetPeriodId))
      .where(eq(reservations.paymentId, result.paymentId));
    expect(period?.permissionId).toBe(wide.id);
  });
});

describe('retries (FR-014)', () => {
  it('returns the original result for a repeat, and refuses the same key with other content', async () => {
    const { owner } = await setup();
    const k = key();
    const first = await pay(owner, refill, k);
    expect(await pay(owner, refill, k)).toEqual(first);
    expect(await codeOf(pay(owner, { ...refill, amount: { value: 4_001, currency: 'INR' } }, k))).toBe('IDEMPOTENCY_CONFLICT');
    expect(await database.db.select().from(payments).where(eq(payments.agentId, owner.agentId))).toHaveLength(1);
  });

  it('makes one payment from ten copies sent at once', async () => {
    const { owner } = await setup();
    const k = key();
    const results = await Promise.all(Array.from({ length: 10 }, () => pay(owner, refill, k)));
    expect(new Set(results.map((r) => r.paymentId)).size).toBe(1);
    expect(await database.db.select().from(payments).where(eq(payments.agentId, owner.agentId))).toHaveLength(1);
  });
});

describe('budget under concurrency (FR-014)', () => {
  it('never lets concurrent requests spend the same money twice', async () => {
    const { owner, permission } = await setup({ perPaymentMax: { value: 1_000, currency: 'INR' }, periodLimit: { value: 10_000, currency: 'INR' } });
    const results = await Promise.all(Array.from({ length: 20 }, () => pay(owner, { ...refill, amount: { value: 1_000, currency: 'INR' } })));
    expect(results.filter((r) => r.state === 'AUTHORIZED')).toHaveLength(10);
    expect(results.filter((r) => r.state === 'DENIED').every((r) => r.reasons[0]?.code === 'OVER_BUDGET')).toBe(true);
    const [period] = await database.db.select().from(budgetPeriods).where(eq(budgetPeriods.permissionId, permission.id));
    expect(period).toMatchObject({ reserved: 10_000, settled: 0, limitAmount: 10_000 });
    expect((await getPermission(database.db, owner.personId, permission.id)).remaining).toEqual({ value: 0, currency: 'INR' });
  });

  it('settles and releases exactly once', async () => {
    const { owner, permission } = await setup();
    const a = await pay(owner);
    const b = await pay(owner);
    const period = async () => (await database.db.select().from(budgetPeriods).where(eq(budgetPeriods.permissionId, permission.id)))[0];

    await h.tx((t) => settle(t, a.paymentId));
    await h.tx((t) => settle(t, a.paymentId));
    await h.tx((t) => release(t, a.paymentId));
    expect(await period()).toMatchObject({ reserved: 4_000, settled: 4_000 });

    await h.tx((t) => release(t, b.paymentId));
    await h.tx((t) => release(t, b.paymentId));
    await h.tx((t) => settle(t, b.paymentId));
    expect(await period()).toMatchObject({ reserved: 0, settled: 4_000 });
    expect((await getPermission(database.db, owner.personId, permission.id)).remaining?.value).toBe(9_996_000);
    await h.tx((t) => release(t, '01900000-0000-7000-8000-000000000000'));
  });

  it('lets a limit be lowered below what is used, then blocks further spending (D-02)', async () => {
    const { owner, permission } = await setup();
    await pay(owner);
    await h.tx((t) => changePermission(t, owner.personId, permission.id, grantBody(owner.agentId, {
      perPaymentMax: { value: 2_000, currency: 'INR' },
      periodLimit: { value: 2_000, currency: 'INR' },
    })));
    expect((await getPermission(database.db, owner.personId, permission.id)).remaining).toEqual({ value: 0, currency: 'INR' });
    expect((await pay(owner, { ...refill, amount: { value: 100, currency: 'INR' } })).reasons.map((r) => r.code)).toEqual(['OVER_BUDGET']);
  });
});

describe('memory hints', () => {
  const hinting = (answer: () => Promise<boolean>): Memory => ({ recallContext: vi.fn(), unusualHint: vi.fn(answer) });

  it('can only add an approval step, and is asked only when memory is on', async () => {
    const { owner } = await setup();
    const asked = vi.fn(() => Promise.resolve(true));
    const memory: Memory = { recallContext: vi.fn(), unusualHint: asked };
    expect((await pay(owner, refill, key(), { memory })).state).toBe('AUTHORIZED');
    expect(asked).not.toHaveBeenCalled();

    await database.db.update(persons).set({ memoryEnabled: true }).where(eq(persons.id, owner.personId));
    const held = await pay(owner, refill, key(), { memory });
    expect(held.state).toBe('PENDING_APPROVAL');
    expect(held.reasons.map((r) => r.code)).toEqual(['UNUSUAL_PURCHASE']);
    const denied = await pay(owner, { ...refill, amount: { value: 6_000_000, currency: 'INR' } }, key(), { memory });
    expect(denied.state).toBe('DENIED');
  });

  it('is ignored when it fails or is slow', async () => {
    const { owner } = await setup();
    await database.db.update(persons).set({ memoryEnabled: true }).where(eq(persons.id, owner.personId));
    expect((await pay(owner, refill, key(), { memory: hinting(() => Promise.reject(new Error('402 out of credit'))) })).state).toBe('AUTHORIZED');
    const slow = hinting(() => new Promise((resolve) => setTimeout(() => { resolve(true); }, 2_500)));
    const started = Date.now();
    expect((await pay(owner, refill, key(), { memory: slow })).state).toBe('AUTHORIZED');
    expect(Date.now() - started).toBeLessThan(2_400);
  });
});

describe('recheck', () => {
  it('passes an authorized payment, counting its own reservation', async () => {
    const { owner } = await setup({ perPaymentMax: { value: 4_000, currency: 'INR' }, periodLimit: { value: 4_000, currency: 'INR' } });
    const result = await pay(owner);
    expect(await h.tx((t) => recheck(t, result.paymentId))).toEqual({ ok: true, reasons: [] });
  });

  it('fails after a stop, or when a changed rule would now ask for approval', async () => {
    const { owner, permission } = await setup();
    const auto = await pay(owner);
    await h.tx((t) => changePermission(t, owner.personId, permission.id, grantBody(owner.agentId, {
      perPaymentMax: { value: 5_000_000, currency: 'INR' },
      periodLimit: { value: 10_000_000, currency: 'INR' },
      approvalThreshold: { value: 0, currency: 'INR' },
    })));
    expect(await h.tx((t) => recheck(t, auto.paymentId))).toEqual({ ok: false, reasons: [{ code: 'OVER_APPROVAL_THRESHOLD', message: 'Above your approval amount' }] });
    expect((await h.tx((t) => recheck(t, auto.paymentId, { approved: true }))).ok).toBe(true);

    await database.db.update(stopStates).set({ stopped: true, version: 1 }).where(and(eq(stopStates.personId, owner.personId)));
    expect((await h.tx((t) => recheck(t, auto.paymentId, { approved: true }))).reasons.map((r) => r.code)).toEqual(['STOPPED']);
  });

  it('fails when the permission expired', async () => {
    const { owner, permission } = await setup();
    const auto = await pay(owner);
    await database.pool.query(
      `INSERT INTO permission_versions (permission_id, version, currency, per_payment_max, timezone, valid_from, valid_to, approval_threshold)
       VALUES ($1, 2, 'INR', 5000000, 'UTC', now() - interval '2 days', now() - interval '1 second', 50000)`,
      [permission.id],
    );
    expect((await h.tx((t) => recheck(t, auto.paymentId))).reasons.map((r) => r.code)).toEqual(['PERMISSION_EXPIRED']);
  });

  it('is what C calls before submitting', async () => {
    const { owner } = await setup();
    const result = await pay(owner);
    await h.tx(async (t) => {
      expect((await recheck(t, result.paymentId)).ok).toBe(true);
      await transition(t, result.paymentId, 'AUTHORIZED', 'SUBMITTING', { source: 'worker' });
    });
    expect((await paymentRow(result.paymentId))?.state).toBe('SUBMITTING');
  });
});
