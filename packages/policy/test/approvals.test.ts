import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approvals, budgetPeriods, InvalidTransitionError, outboxEvents, payments, transition } from '#db';
import { createTestDb, type TestDatabase } from '#db/testing';
import { listAudit } from '#audit';
import { beginRegistration, finishRegistration, registerAgent, type RelyingParty } from '#identity';
import { SoftAuthenticator } from '#identity/testing';
import type { PaymentIntent } from '#shared';
import {
  approvalOptions,
  changePermission,
  expireApprovals,
  getApproval,
  grantPermission,
  listApprovals,
  requestPayment,
  resolveApproval,
  type AgentIdentity,
} from '../src/index.ts';
import { codeOf, grantBody, helpers, useTestKeys } from './helpers.ts';

const rp: RelyingParty = { id: 'localhost', name: 'HIAB', origins: ['http://localhost:3000'] };
let database: TestDatabase;
let h: ReturnType<typeof helpers>;
beforeAll(async () => {
  useTestKeys();
  database = await createTestDb();
  h = helpers(database);
  await h.trustMerchant('skyair', 'travel');
});
afterAll(async () => {
  await database.drop();
});

let n = 0;
const flight: PaymentIntent = { merchant: { ref: 'skyair', name: 'SkyAir' }, category: 'travel', amount: { value: 4_000_000, currency: 'INR' }, purpose: 'Flight to Delhi' };

/** A signed-up person with a passkey, an agent, a permission and one payment waiting for approval. */
async function setup() {
  const key = new SoftAuthenticator({ rpId: 'localhost', origin: 'http://localhost:3000' });
  const details = { email: `approver${++n}@example.com`, displayName: 'Meera' };
  const options = await h.tx((t) => beginRegistration(t, rp, details));
  const { personId } = await h.tx((t) => finishRegistration(t, rp, { ...details, response: key.register(options) }));
  const agent = await h.tx((t) => registerAgent(t, personId, 'Travel bot'));
  const owner: AgentIdentity = { personId, agentId: agent.id };
  const permission = await h.tx((t) => grantPermission(t, personId, grantBody(agent.id, {
    perPaymentMax: { value: 5_000_000, currency: 'INR' },
    periodLimit: { value: 10_000_000, currency: 'INR' },
  })));
  const request = await requestPayment(database.db, owner, flight, `flight-${String(n).padStart(8, '0')}`);
  const [approval] = (await listApprovals(database.db, personId)).items;
  if (!approval) throw new Error('no approval');
  return { key, owner, permission, paymentId: request.paymentId, approval };
}

const approve = (personId: string, approvalId: string, assertion: ReturnType<SoftAuthenticator['assert']>) =>
  h.tx((t) => resolveApproval(t, rp, personId, approvalId, { decision: 'approve', assertion }));
const reject = (personId: string, approvalId: string) => h.tx((t) => resolveApproval(t, rp, personId, approvalId, { decision: 'reject' }));
const reserved = async (permissionId: string) => (await database.db.select().from(budgetPeriods).where(eq(budgetPeriods.permissionId, permissionId)))[0]?.reserved;

describe('the request (FR-018)', () => {
  it('shows amount, merchant, purpose and why, with a challenge for the passkey', async () => {
    const { owner, paymentId, approval } = await setup();
    expect(approval.payment).toMatchObject({
      id: paymentId,
      agentName: 'Travel bot',
      merchantName: 'SKYAIR',
      merchantVerified: true,
      amount: { value: 4_000_000, currency: 'INR' },
      purpose: 'Flight to Delhi',
      state: 'PENDING_APPROVAL',
      reasons: [{ code: 'OVER_APPROVAL_THRESHOLD', message: 'Above your approval amount' }],
    });
    expect(approval.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await getApproval(database.db, owner.personId, approval.id)).toEqual(approval);
    const options = await h.tx((t) => approvalOptions(t, rp, owner.personId, approval.id));
    expect(options.challenge).toBe(approval.challenge);
    expect(options.userVerification).toBe('required');
  });

  it('cannot be paid before it is approved', async () => {
    const { paymentId } = await setup();
    await expect(h.tx((t) => transition(t, paymentId, 'PENDING_APPROVAL', 'SUBMITTING', { source: 'worker' }))).rejects.toBeInstanceOf(InvalidTransitionError);
  });

  it("is invisible to another person", async () => {
    const { approval } = await setup();
    const other = await setup();
    expect(await codeOf(getApproval(database.db, other.owner.personId, approval.id))).toBe('NOT_FOUND');
    expect(await codeOf(reject(other.owner.personId, approval.id))).toBe('NOT_FOUND');
    expect(await codeOf(getApproval(database.db, other.owner.personId, 'not-a-uuid'))).toBe('NOT_FOUND');
    expect((await listApprovals(database.db, other.owner.personId)).items.map((a) => a.id)).toEqual([other.approval.id]);
  });
});

describe('approving (FR-019)', () => {
  it('authorizes exactly this payment after a passkey answer and a fresh policy check', async () => {
    const { key, owner, paymentId, approval } = await setup();
    const payment = await approve(owner.personId, approval.id, key.assert({ challenge: approval.challenge }));
    expect(payment).toMatchObject({ id: paymentId, state: 'AUTHORIZED', approval: 'approved' });
    expect((await database.db.select().from(approvals).where(eq(approvals.id, approval.id)))[0]).toMatchObject({ state: 'APPROVED', assertionRef: key.id });
    expect((await listApprovals(database.db, owner.personId)).items).toEqual([]);
    expect((await getApproval(database.db, owner.personId, approval.id)).challenge).toBe('');

    const kinds = (await database.db.select().from(outboxEvents).where(eq(outboxEvents.personId, owner.personId))).map((e) => [e.kind, e.payload['result'] ?? null]);
    expect(kinds).toContainEqual(['approval.resolved', 'approved']);
    expect(kinds).toContainEqual(['payment.authorized', null]);
    expect((await listAudit(database.db, owner.personId, { subject: `approval:${approval.id}` })).map((e) => e.action)).toEqual(['approval.requested', 'approval.approved']);
  });

  it('refuses a missing, replayed, borrowed or another person’s answer', async () => {
    const first = await setup();
    const second = await setup();
    // An answer to another request's challenge, even from the right passkey.
    const otherRequest = await requestPayment(database.db, first.owner, { ...flight, purpose: 'Return flight' }, `other-${String(++n).padStart(8, '0')}`);
    const otherApproval = (await listApprovals(database.db, first.owner.personId)).items.find((a) => a.payment.id === otherRequest.paymentId);
    expect(await codeOf(approve(first.owner.personId, first.approval.id, first.key.assert({ challenge: otherApproval?.challenge ?? '' })))).toBe('UNAUTHENTICATED');
    // Someone else's passkey.
    expect(await codeOf(approve(first.owner.personId, first.approval.id, second.key.assert({ challenge: first.approval.challenge })))).toBe('UNAUTHENTICATED');
    // A made-up answer.
    expect(await codeOf(approve(first.owner.personId, first.approval.id, {} as never))).toBe('UNAUTHENTICATED');

    const answer = first.key.assert({ challenge: first.approval.challenge });
    await approve(first.owner.personId, first.approval.id, answer);
    expect(await codeOf(approve(first.owner.personId, first.approval.id, answer))).toBe('STATE_CONFLICT');
  });

  it('cancels instead when the rules changed since it was requested', async () => {
    const { key, owner, permission, paymentId, approval } = await setup();
    await h.tx((t) => changePermission(t, owner.personId, permission.id, grantBody(owner.agentId, { perPaymentMax: { value: 1_000_000, currency: 'INR' }, periodLimit: { value: 10_000_000, currency: 'INR' } })));
    const payment = await approve(owner.personId, approval.id, key.assert({ challenge: approval.challenge }));
    expect(payment).toMatchObject({ id: paymentId, state: 'CANCELLED', approval: 'approved', reasons: [{ code: 'OVER_PAYMENT_LIMIT' }] });
    expect(await reserved(permission.id)).toBe(0);
  });

  it('refuses when the payment no longer matches what was approved', async () => {
    const { key, owner, paymentId, approval } = await setup();
    await database.db.update(payments).set({ amount: 4_000_001 }).where(eq(payments.id, paymentId));
    expect(await codeOf(approve(owner.personId, approval.id, key.assert({ challenge: approval.challenge })))).toBe('STATE_CONFLICT');
  });

  it('lets only one of approve and reject win', async () => {
    const { key, owner, approval } = await setup();
    const results = await Promise.allSettled([
      approve(owner.personId, approval.id, key.assert({ challenge: approval.challenge })),
      reject(owner.personId, approval.id),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const [row] = await database.db.select().from(approvals).where(eq(approvals.id, approval.id));
    expect(['APPROVED', 'REJECTED']).toContain(row?.state);
  });
});

describe('rejecting and expiry (FR-019)', () => {
  it('rejecting cancels the payment and gives the money back', async () => {
    const { key, owner, permission, paymentId, approval } = await setup();
    expect(await reserved(permission.id)).toBe(4_000_000);
    const payment = await reject(owner.personId, approval.id);
    expect(payment).toMatchObject({ id: paymentId, state: 'CANCELLED', approval: 'rejected', reasons: [{ code: 'APPROVAL_REJECTED', message: 'You rejected this payment' }] });
    expect(await reserved(permission.id)).toBe(0);
    expect(await codeOf(approve(owner.personId, approval.id, key.assert({ challenge: approval.challenge })))).toBe('STATE_CONFLICT');
    const resolved = await database.db.select().from(outboxEvents).where(and(eq(outboxEvents.personId, owner.personId), eq(outboxEvents.kind, 'approval.resolved')));
    expect(resolved.map((e) => e.payload['result'])).toEqual(['rejected']);
  });

  it('silence means no: an expired request cannot be approved and is cancelled', async () => {
    const { key, owner, permission, paymentId, approval } = await setup();
    await database.pool.query("UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id = $1", [approval.id]);
    expect(await codeOf(approve(owner.personId, approval.id, key.assert({ challenge: approval.challenge })))).toBe('STATE_CONFLICT');
    expect((await listApprovals(database.db, owner.personId)).items).toEqual([]);

    expect(await expireApprovals(database.db)).toBeGreaterThanOrEqual(1);
    expect(await expireApprovals(database.db)).toBe(0);
    const view = await getApproval(database.db, owner.personId, approval.id);
    expect(view.payment).toMatchObject({ id: paymentId, state: 'CANCELLED', approval: 'expired', reasons: [{ code: 'APPROVAL_EXPIRED' }] });
    expect(await reserved(permission.id)).toBe(0);
    expect((await listAudit(database.db, owner.personId, { subject: `approval:${approval.id}` })).map((e) => e.action)).toEqual(['approval.requested', 'approval.expired']);
  });
});
