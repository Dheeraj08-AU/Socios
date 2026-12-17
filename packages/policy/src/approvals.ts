import { and, asc, eq, gt, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { approvals, outbox, passkeyChallenges, payments, transition, withTx, type Db, type Tx } from '#db';
import { constantTimeEqual, hashCanonical } from '#crypto';
import { confirmationOptions, createChallenge, verifyConfirmation, type AuthenticationResponseJSON, type RelyingParty } from '#identity';
import { audit } from '#audit';
import { issueEvidence } from '#evidence';
import { HiabError, type ApprovalView, type Page, type PaymentView } from '#shared';
import { cancelUnsentPayments } from './cancel.ts';
import { recheck } from './intake.ts';
import { paymentViews } from './views.ts';

/** How long a person has to answer an approval request. PLACEHOLDER (PLACEHOLDERS.md P-17). */
export const APPROVAL_TTL_MS = 15 * 60 * 1000;

/** Exactly what an approval approves. A change to any of it needs a new request (FR-019). */
export type ApprovedIntent = {
  paymentId: string;
  merchantRef: string;
  merchantName: string;
  merchantVerified: boolean;
  category: string | null;
  amount: number;
  currency: string;
  purpose: string;
};

export function intentHash(intent: ApprovedIntent): Buffer {
  return hashCanonical({ approve: intent });
}

/**
 * Opens an approval request for a PENDING_APPROVAL payment, with the passkey challenge that must
 * answer it: single use, bound to the exact intent, expiring with the request.
 */
export async function openApproval(tx: Tx, personId: string, intent: ApprovedIntent): Promise<{ approvalId: string; expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + APPROVAL_TTL_MS);
  const hash = intentHash(intent);
  const [row] = await tx.insert(approvals).values({ paymentId: intent.paymentId, intentHash: hash, expiresAt }).returning({ id: approvals.id });
  if (!row) throw new Error('approval insert returned no row');
  await createChallenge(tx, { purpose: 'approval', personId, binding: hash, expiresAt });
  await outbox.add(tx, {
    kind: 'approval.requested',
    personId,
    dedupeKey: `approval.requested:${row.id}`,
    data: { approvalId: row.id, paymentId: intent.paymentId, expiresAt: expiresAt.toISOString() },
  });
  await audit(tx, {
    personId,
    actor: 'system:policy',
    action: 'approval.requested',
    subject: `approval:${row.id}`,
    data: { paymentId: intent.paymentId, expiresAt: expiresAt.toISOString() },
  });
  return { approvalId: row.id, expiresAt };
}

type ApprovalRow = typeof approvals.$inferSelect;

/** The approval's passkey challenge, while it can still be answered. */
async function challengeFor(db: Db | Tx, personId: string, approval: ApprovalRow): Promise<string> {
  if (approval.state !== 'PENDING') return '';
  const [row] = await db
    .select({ challenge: passkeyChallenges.challenge })
    .from(passkeyChallenges)
    .where(
      and(
        eq(passkeyChallenges.personId, personId),
        eq(passkeyChallenges.purpose, 'approval'),
        eq(passkeyChallenges.binding, approval.intentHash),
        isNull(passkeyChallenges.usedAt),
      ),
    );
  return row?.challenge ?? '';
}

async function findApproval(db: Db | Tx, personId: string, approvalId: string): Promise<ApprovalRow> {
  if (!/^[0-9a-f-]{36}$/.test(approvalId)) throw new HiabError('NOT_FOUND', 'Approval not found');
  const [row] = await db
    .select({ approval: approvals })
    .from(approvals)
    .innerJoin(payments, eq(payments.id, approvals.paymentId))
    .where(and(eq(approvals.id, approvalId), eq(payments.personId, personId)));
  if (!row) throw new HiabError('NOT_FOUND', 'Approval not found');
  return row.approval;
}

async function toView(db: Db | Tx, personId: string, approval: ApprovalRow): Promise<ApprovalView> {
  const [payment] = await paymentViews(db, sql`p.id = ${approval.paymentId}`, 1);
  if (!payment) throw new Error('approval payment missing');
  return { id: approval.id, payment, expiresAt: approval.expiresAt.toISOString(), challenge: await challengeFor(db, personId, approval) };
}

/** Requests waiting for the person, soonest to expire first (FR-018). */
export async function listApprovals(db: Db | Tx, personId: string): Promise<Page<ApprovalView>> {
  const rows = await db
    .select({ approval: approvals })
    .from(approvals)
    .innerJoin(payments, eq(payments.id, approvals.paymentId))
    .where(and(eq(payments.personId, personId), eq(approvals.state, 'PENDING'), gt(approvals.expiresAt, sql`now()`)))
    .orderBy(asc(approvals.expiresAt))
    .limit(100);
  return { items: await Promise.all(rows.map((row) => toView(db, personId, row.approval))), nextCursor: null };
}

/** One request. `challenge` is empty once it can no longer be answered. */
export async function getApproval(db: Db | Tx, personId: string, approvalId: string): Promise<ApprovalView> {
  return toView(db, personId, await findApproval(db, personId, approvalId));
}

/** WebAuthn options for answering a request with the person's passkey. */
export async function approvalOptions(tx: Tx, rp: RelyingParty, personId: string, approvalId: string) {
  const approval = await findApproval(tx, personId, approvalId);
  const challenge = await challengeFor(tx, personId, approval);
  if (!challenge || approval.expiresAt.getTime() <= Date.now()) throw new HiabError('STATE_CONFLICT', 'This request can no longer be answered');
  return confirmationOptions(tx, rp, personId, challenge);
}

export type ApprovalDecision =
  | { decision: 'approve'; assertion: AuthenticationResponseJSON }
  | { decision: 'reject' };

/**
 * Approves or rejects a request (FR-019). Approving needs a fresh passkey answer to the request's
 * own challenge, which is bound to the exact intent; then the full policy runs again, and a payment
 * it now denies is cancelled instead. Rejecting needs no passkey. Either way the result is the payment.
 * Locks: stop, permission and budget (through recheck), then payment, then approval.
 */
export async function resolveApproval(
  tx: Tx,
  rp: RelyingParty,
  personId: string,
  approvalId: string,
  decision: ApprovalDecision,
): Promise<PaymentView> {
  const approval = await findApproval(tx, personId, approvalId);
  if (approval.state !== 'PENDING') throw new HiabError('STATE_CONFLICT', `This request was already ${approval.state.toLowerCase()}`);
  if (approval.expiresAt.getTime() <= Date.now()) throw new HiabError('STATE_CONFLICT', 'This request has expired');
  const paymentId = approval.paymentId;
  const view = async () => {
    const [payment] = await paymentViews(tx, sql`p.id = ${paymentId}`, 1);
    if (!payment) throw new Error('payment missing');
    return payment;
  };

  if (decision.decision === 'reject') {
    // Only while it still waits: once approved and authorized, a late reject must not cancel it.
    // The state condition is checked again on the locked row.
    const cancelled = await cancelUnsentPayments(tx, and(eq(payments.id, paymentId), eq(payments.state, 'PENDING_APPROVAL')) as SQL, {
      reasonCode: 'APPROVAL_REJECTED',
      actor: `person:${personId}`,
      source: 'approvals',
      approvalState: 'REJECTED',
    });
    if (cancelled.length === 0) throw new HiabError('STATE_CONFLICT', 'This payment can no longer be rejected');
    await audit(tx, { personId, actor: `person:${personId}`, action: 'approval.rejected', subject: `approval:${approvalId}`, data: { paymentId } });
    return view();
  }

  await verifyConfirmation(tx, rp, { personId, purpose: 'approval', binding: approval.intentHash, response: decision.assertion });
  const check = await recheck(tx, paymentId, { approved: true });

  const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
  const [locked] = await tx.select().from(approvals).where(eq(approvals.id, approvalId)).for('update');
  if (payment?.state !== 'PENDING_APPROVAL' || locked?.state !== 'PENDING') {
    throw new HiabError('STATE_CONFLICT', 'This payment changed while you were approving it');
  }
  // What was approved must be exactly what will be paid (FR-019).
  const current = intentHash({
    paymentId,
    merchantRef: payment.merchantRef,
    merchantName: payment.merchantName,
    merchantVerified: payment.merchantVerified,
    category: payment.category,
    amount: payment.amount,
    currency: payment.currency,
    purpose: payment.purpose,
  });
  if (!constantTimeEqual(current, locked.intentHash)) throw new HiabError('STATE_CONFLICT', 'The payment no longer matches what was approved');

  await tx.update(approvals).set({ state: 'APPROVED', resolvedAt: sql`now()`, assertionRef: decision.assertion.id.slice(0, 200) }).where(eq(approvals.id, approvalId));
  await outbox.add(tx, { kind: 'approval.resolved', personId, dedupeKey: `approval.resolved:${approvalId}`, data: { approvalId, paymentId, result: 'approved' } });
  await audit(tx, { personId, actor: `person:${personId}`, action: 'approval.approved', subject: `approval:${approvalId}`, data: { paymentId, recheck: check.reasons.map((r) => r.code) } });

  if (!check.ok) {
    // Approved, but the rules no longer allow it (for example a stop or a lower limit since).
    await cancelUnsentPayments(tx, eq(payments.id, paymentId), { reasonCode: check.reasons[0]?.code ?? 'NO_PERMISSION', actor: 'system:policy', source: 'approvals' });
    await tx.update(payments).set({ reasons: check.reasons }).where(eq(payments.id, paymentId));
    return view();
  }

  await transition(tx, paymentId, 'PENDING_APPROVAL', 'AUTHORIZED', { source: 'approvals', reasons: payment.reasons });
  await issueEvidence(tx, paymentId);
  await outbox.add(tx, { kind: 'payment.authorized', personId, dedupeKey: `payment.authorized:${paymentId}`, data: { paymentId } });
  await outbox.add(tx, {
    kind: 'payment.decided',
    personId,
    dedupeKey: `payment.decided:${paymentId}:AUTHORIZED`,
    data: { paymentId, state: 'AUTHORIZED', reasons: payment.reasons },
  });
  return view();
}

/**
 * Expires unanswered requests (FR-019: silence means no). C's worker runs it on a schedule.
 * Each request is handled in its own transaction. Returns how many expired.
 */
export async function expireApprovals(db: Db, limit = 100): Promise<number> {
  const due = await db
    .select({ id: approvals.id, paymentId: approvals.paymentId, personId: payments.personId })
    .from(approvals)
    .innerJoin(payments, eq(payments.id, approvals.paymentId))
    .where(and(eq(approvals.state, 'PENDING'), lte(approvals.expiresAt, sql`now()`)))
    .orderBy(asc(approvals.expiresAt))
    .limit(limit);
  let expired = 0;
  for (const approval of due) {
    expired += await withTx(db, async (tx) => {
      const cancelled = await cancelUnsentPayments(tx, and(eq(payments.id, approval.paymentId), eq(payments.state, 'PENDING_APPROVAL'), sql`EXISTS (SELECT 1 FROM approvals a WHERE a.id = ${approval.id} AND a.state = 'PENDING' AND a.expires_at <= now())`) as SQL, {
        reasonCode: 'APPROVAL_EXPIRED',
        actor: 'system:policy',
        source: 'approvals',
        approvalState: 'EXPIRED',
      });
      if (cancelled.length === 0) return 0;
      await audit(tx, { personId: approval.personId, actor: 'system:policy', action: 'approval.expired', subject: `approval:${approval.id}`, data: { paymentId: approval.paymentId } });
      return 1;
    });
  }
  return expired;
}
