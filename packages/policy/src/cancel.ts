import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { approvals, budgetPeriods, evidence, outbox, payments, reservations, transition, type Tx } from '#db';
import { audit } from '#audit';
import { reason, type ReasonCode } from '#shared';

/** Payment states that have not reached the provider, so HIAB can still cancel them. */
export const UNSENT_STATES = ['PENDING_APPROVAL', 'AUTHORIZED'] as const;
/** States already with the provider: reported, never silently cancelled (FR-023). */
export const IN_FLIGHT_STATES = ['SUBMITTING', 'UNKNOWN', 'NEEDS_REVIEW'] as const;

/**
 * Releases a payment's budget reservation if it is still held. Safe to call twice.
 * The caller must already hold the budget period lock (lock order: stop, permission, budget period, payment).
 */
export async function releaseReservation(tx: Tx, paymentId: string): Promise<void> {
  const [held] = await tx
    .update(reservations)
    .set({ state: 'RELEASED' })
    .where(and(eq(reservations.paymentId, paymentId), eq(reservations.state, 'RESERVED')))
    .returning({ periodId: reservations.budgetPeriodId, amount: reservations.amount });
  if (!held) return;
  await tx
    .update(budgetPeriods)
    .set({ reserved: sql`${budgetPeriods.reserved} - ${held.amount}` })
    .where(eq(budgetPeriods.id, held.periodId));
}

/**
 * Cancels every unsent payment matching `where` (a condition on the payments table): moves it to
 * CANCELLED with `reasonCode`, releases its reservation, cancels its pending approval and revokes
 * unused evidence, then tells C (`payment.decided`, and `approval.resolved` for an approval it closes)
 * and records it. Returns the cancelled IDs.
 *
 * Locks follow the global order: the matching budget periods first, then the payments.
 */
export async function cancelUnsentPayments(
  tx: Tx,
  where: SQL,
  meta: {
    reasonCode: ReasonCode;
    actor: string;
    source: string;
    /** What a pending approval of a cancelled payment becomes. */
    approvalState?: 'CANCELLED' | 'REJECTED' | 'EXPIRED';
  },
): Promise<string[]> {
  const unsent = and(where, inArray(payments.state, [...UNSENT_STATES]));
  const periods = await tx
    .selectDistinct({ id: reservations.budgetPeriodId })
    .from(reservations)
    .innerJoin(payments, eq(payments.id, reservations.paymentId))
    .where(and(unsent, eq(reservations.state, 'RESERVED')));
  if (periods.length > 0) {
    await tx
      .select({ id: budgetPeriods.id })
      .from(budgetPeriods)
      .where(inArray(budgetPeriods.id, periods.map((p) => p.id)))
      .orderBy(asc(budgetPeriods.id))
      .for('update');
  }

  const locked = await tx
    .select({ id: payments.id, state: payments.state, personId: payments.personId })
    .from(payments)
    .where(unsent)
    .orderBy(asc(payments.id))
    .for('update');

  const why = reason(meta.reasonCode);
  for (const payment of locked) {
    await transition(tx, payment.id, payment.state, 'CANCELLED', { source: meta.source, reasons: [why] });
    await releaseReservation(tx, payment.id);
    const approvalState = meta.approvalState ?? 'CANCELLED';
    const resolved = await tx
      .update(approvals)
      .set({ state: approvalState, resolvedAt: sql`now()` })
      .where(and(eq(approvals.paymentId, payment.id), eq(approvals.state, 'PENDING')))
      .returning({ id: approvals.id });
    for (const approval of resolved) {
      await outbox.add(tx, {
        kind: 'approval.resolved',
        personId: payment.personId,
        dedupeKey: `approval.resolved:${approval.id}`,
        data: { approvalId: approval.id, paymentId: payment.id, result: approvalState.toLowerCase() as 'cancelled' | 'rejected' | 'expired' },
      });
    }
    await tx
      .update(evidence)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(evidence.paymentId, payment.id), isNull(evidence.consumedAt), isNull(evidence.revokedAt)));
    await outbox.add(tx, {
      kind: 'payment.decided',
      personId: payment.personId,
      dedupeKey: `payment.decided:${payment.id}:CANCELLED`,
      data: { paymentId: payment.id, state: 'CANCELLED', reasons: [why] },
    });
    await audit(tx, {
      personId: payment.personId,
      actor: meta.actor,
      action: 'payment.decided',
      subject: `payment:${payment.id}`,
      data: { from: payment.state, state: 'CANCELLED', reasons: [why.code] },
    });
  }
  return locked.map((payment) => payment.id);
}
