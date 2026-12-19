import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agents, approvals, budgetPeriods, outboxEvents, payments, persons, transition, withTx } from '#db';
import { createTestDb, type TestDatabase } from '#db/testing';
import { listAudit } from '#audit';
import { authenticateAgent, issueAgentToken } from '#identity';
import type { PaymentIntent } from '#shared';
import {
  activateStop,
  assertNotStopped,
  closeAccountWithStop,
  disableAgentAndCancel,
  getPermission,
  getStopView,
  grantPermission,
  recheck,
  releaseStop,
  requestPayment,
  revokePermission,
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
});
afterAll(async () => {
  await database.drop();
});

let keys = 0;
const refill: PaymentIntent = { merchant: { ref: 'freshmart', name: 'FreshMart' }, category: 'groceries', amount: { value: 4_000, currency: 'INR' }, purpose: 'Refill' };
const big: PaymentIntent = { ...refill, amount: { value: 60_000, currency: 'INR' } };
const pay = (owner: AgentIdentity, intent: PaymentIntent = refill) => requestPayment(database.db, owner, intent, `stop-${String(++keys).padStart(8, '0')}`);
const stateOf = async (id: string) => (await database.db.select({ state: payments.state }).from(payments).where(eq(payments.id, id)))[0]?.state;

async function setup() {
  const owner = await h.owner();
  const permission = await h.tx((t) => grantPermission(t, owner.personId, grantBody(owner.agentId)));
  return { owner, permission };
}

async function moveTo(id: string, ...path: ('SUBMITTING' | 'UNKNOWN')[]) {
  let from = 'AUTHORIZED' as const as 'AUTHORIZED' | 'SUBMITTING' | 'UNKNOWN';
  for (const to of path) {
    await h.tx((t) => transition(t, id, from, to, { source: 'worker' }));
    from = to;
  }
}

describe('stopping everything (FR-021, FR-023)', () => {
  it('cancels what has not been sent, and reports what has, without promising to reverse it', async () => {
    const { owner, permission } = await setup();
    const authorized = await pay(owner);
    const pending = await pay(owner, big);
    const submitting = await pay(owner);
    const unknown = await pay(owner);
    await moveTo(submitting.paymentId, 'SUBMITTING');
    await moveTo(unknown.paymentId, 'SUBMITTING', 'UNKNOWN');
    await database.pool.query(
      `INSERT INTO recurring (person_id, agent_id, merchant_ref, amount, currency, frequency, status) VALUES ($1, $2, 'freshmart', 19900, 'INR', 'monthly', 'active')`,
      [owner.personId, owner.agentId],
    );

    const view = await h.tx((t) => activateStop(t, owner.personId));

    expect(view.stopped).toBe(true);
    expect(view.inFlight.map((p) => [p.id, p.state]).sort()).toEqual([[submitting.paymentId, 'SUBMITTING'], [unknown.paymentId, 'UNKNOWN']].sort());
    expect(view.recurring).toEqual([
      { id: view.recurring[0]?.id, merchantName: 'FRESHMART', amount: { value: 19_900, currency: 'INR' }, frequency: 'monthly', status: 'active', cancellationStatus: 'none' },
    ]);
    expect(await stateOf(authorized.paymentId)).toBe('CANCELLED');
    expect(await stateOf(pending.paymentId)).toBe('CANCELLED');
    expect((await database.db.select().from(approvals).where(eq(approvals.paymentId, pending.paymentId)))[0]?.state).toBe('CANCELLED');
    // Only the two in-flight payments still hold money.
    const [period] = await database.db.select().from(budgetPeriods).where(eq(budgetPeriods.permissionId, permission.id));
    expect(period?.reserved).toBe(8_000);

    const events = await database.db.select().from(outboxEvents).where(and(eq(outboxEvents.personId, owner.personId), eq(outboxEvents.kind, 'stop.activated')));
    expect(events.map((e) => e.payload)).toEqual([{}]);
    const entry = (await listAudit(database.db, owner.personId)).find((e) => e.action === 'stop.activated');
    expect(entry?.data).toMatchObject({ version: 1, cancelled: expect.arrayContaining([authorized.paymentId, pending.paymentId]) as unknown });
  });

  it('refuses every new request afterwards, including ones that would have been allowed', async () => {
    const { owner } = await setup();
    const before = await pay(owner);
    expect(before.state).toBe('AUTHORIZED');
    await h.tx((t) => activateStop(t, owner.personId));
    expect((await pay(owner)).reasons.map((r) => r.code)).toEqual(['STOPPED']);
    expect(await codeOf(h.tx((t) => assertNotStopped(t, owner.personId, owner.agentId)))).toBe('STATE_CONFLICT');
  });

  it('leaves nothing authorized when it races twenty requests', async () => {
    const { owner } = await setup();
    const requests = Array.from({ length: 20 }, () => pay(owner));
    const stop = h.tx((t) => activateStop(t, owner.personId));
    const results = await Promise.all(requests);
    await stop;
    const authorized = results.filter((r) => r.state === 'AUTHORIZED').map((r) => r.paymentId);
    for (const id of authorized) expect(await stateOf(id)).toBe('CANCELLED');
    const open = await database.db.select().from(payments).where(and(eq(payments.agentId, owner.agentId), eq(payments.state, 'AUTHORIZED')));
    expect(open).toEqual([]);
  });

  it('waits for a payment the worker is starting, and then no payment can start', async () => {
    const { owner } = await setup();
    const result = await pay(owner);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const order: string[] = [];

    const worker = withTx(database.db, async (t) => {
      await assertNotStopped(t, owner.personId, owner.agentId);
      await held;
      await transition(t, result.paymentId, 'AUTHORIZED', 'SUBMITTING', { source: 'worker' });
      order.push('submitted');
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const stop = h.tx((t) => activateStop(t, owner.personId)).then((view) => {
      order.push('stopped');
      return view;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(order).toEqual([]);
    release();
    await worker;
    const view = await stop;
    expect(order).toEqual(['submitted', 'stopped']);
    expect(view.inFlight.map((p) => p.id)).toEqual([result.paymentId]);
    expect(await codeOf(h.tx((t) => assertNotStopped(t, owner.personId, owner.agentId)))).toBe('STATE_CONFLICT');
  });

  it('is safe to press twice', async () => {
    const { owner } = await setup();
    await h.tx((t) => activateStop(t, owner.personId));
    await h.tx((t) => activateStop(t, owner.personId));
    expect((await listAudit(database.db, owner.personId)).filter((e) => e.action === 'stop.activated')).toHaveLength(1);
    expect(await database.db.select().from(outboxEvents).where(and(eq(outboxEvents.personId, owner.personId), eq(outboxEvents.kind, 'stop.activated')))).toHaveLength(1);
  });
});

describe('stopping one agent', () => {
  it('stops only that agent', async () => {
    const { owner } = await setup();
    const [second] = await database.db.insert(agents).values({ personId: owner.personId, name: 'Second' }).returning({ id: agents.id });
    const other: AgentIdentity = { personId: owner.personId, agentId: second?.id ?? '' };
    await h.tx((t) => grantPermission(t, owner.personId, grantBody(other.agentId)));
    const theirs = await pay(other);

    const view = await h.tx((t) => activateStop(t, owner.personId, { agentId: owner.agentId }));
    expect(view).toMatchObject({ stopped: true, agentId: owner.agentId });
    expect((await pay(owner)).reasons.map((r) => r.code)).toEqual(['STOPPED']);
    expect((await pay(other)).state).toBe('AUTHORIZED');
    expect(await stateOf(theirs.paymentId)).toBe('AUTHORIZED');
    expect((await getStopView(database.db, owner.personId)).stopped).toBe(false);
  });

  it("refuses another person's agent", async () => {
    const { owner } = await setup();
    const stranger = await h.owner();
    expect(await codeOf(h.tx((t) => activateStop(t, stranger.personId, { agentId: owner.agentId })))).toBe('NOT_FOUND');
    expect(await codeOf(getStopView(database.db, stranger.personId, { agentId: owner.agentId }))).toBe('NOT_FOUND');
  });
});

describe('releasing a stop (FR-026)', () => {
  it('restores nothing by itself: new requests are evaluated again, revoked stays revoked', async () => {
    const { owner, permission } = await setup();
    const before = await pay(owner);
    await h.tx((t) => revokePermission(t, owner.personId, permission.id));
    const second = await h.tx((t) => grantPermission(t, owner.personId, grantBody(owner.agentId)));
    await h.tx((t) => activateStop(t, owner.personId));
    await h.tx((t) => activateStop(t, owner.personId, { agentId: owner.agentId }));

    const view = await h.tx((t) => releaseStop(t, owner.personId));
    expect(view.stopped).toBe(false);
    // The agent's own stop is still on.
    expect((await pay(owner)).reasons.map((r) => r.code)).toEqual(['STOPPED']);
    await h.tx((t) => releaseStop(t, owner.personId, { agentId: owner.agentId }));

    expect(await stateOf(before.paymentId)).toBe('CANCELLED');
    expect((await getPermission(database.db, owner.personId, permission.id)).status).toBe('revoked');
    const after = await pay(owner);
    expect(after.state).toBe('AUTHORIZED');
    expect((await database.db.select().from(payments).where(eq(payments.id, after.paymentId)))[0]?.permissionVersionId).not.toBeNull();
    expect(second.status).toBe('active');
    expect((await listAudit(database.db, owner.personId)).filter((e) => e.action === 'stop.released')).toHaveLength(2);
  });
});

describe('disabling an agent and closing an account', () => {
  it('cancels the agent’s unsent payments, and recheck refuses the rest', async () => {
    const { owner } = await setup();
    const unsent = await pay(owner);
    const sent = await pay(owner);
    await moveTo(sent.paymentId, 'SUBMITTING');
    const { token } = await h.tx((t) => issueAgentToken(t, owner.personId, owner.agentId));

    await h.tx((t) => disableAgentAndCancel(t, owner.personId, owner.agentId));
    expect(await stateOf(unsent.paymentId)).toBe('CANCELLED');
    expect(await stateOf(sent.paymentId)).toBe('SUBMITTING');
    expect(await authenticateAgent(database.db, token)).toBeNull();
    expect(await h.tx((t) => recheck(t, sent.paymentId))).toEqual({ ok: false, reasons: [{ code: 'NO_PERMISSION', message: 'This agent has no permission to spend' }] });
  });

  it('stops everything before closing the account', async () => {
    const { owner } = await setup();
    const unsent = await pay(owner);
    await h.tx((t) => closeAccountWithStop(t, owner.personId));
    expect(await stateOf(unsent.paymentId)).toBe('CANCELLED');
    expect((await getStopView(database.db, owner.personId)).stopped).toBe(true);
    expect((await database.db.select().from(persons).where(eq(persons.id, owner.personId)))[0]?.status).toBe('closed');
    const kinds = (await database.db.select().from(outboxEvents).where(and(eq(outboxEvents.personId, owner.personId), inArray(outboxEvents.kind, ['stop.activated', 'account.closed'])))).map((e) => e.kind);
    expect(kinds).toEqual(['stop.activated', 'account.closed']);
  });
});
