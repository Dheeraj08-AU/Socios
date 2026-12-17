import { and, eq, sql } from 'drizzle-orm';
import { canTransition, INITIAL_STATES, type InitialPaymentState, type PaymentState, type Reason } from '#shared';
import type { Tx } from './client.ts';
import { paymentEvents, payments } from './schema.ts';

export class InvalidTransitionError extends Error {
  override readonly name = 'InvalidTransitionError';
}

/** Another actor changed the payment first. The caller must re-read before acting. */
export class StaleStateError extends Error {
  override readonly name = 'StaleStateError';
}

export type TransitionMeta = {
  /** Module making the change, such as "approvals" or "worker". */
  source: string;
  detail?: Record<string, unknown>;
  /** Replaces the reasons shown to the person. */
  reasons?: Reason[];
};

export type NewPayment = Omit<typeof payments.$inferInsert, 'state' | 'createdAt' | 'updatedAt'> & {
  state: InitialPaymentState;
};

/** Creates a payment in an initial state and records it in the history. */
export async function createPayment(tx: Tx, payment: NewPayment, source: string): Promise<string> {
  if (!(INITIAL_STATES as readonly PaymentState[]).includes(payment.state)) {
    throw new InvalidTransitionError(`A payment cannot be created as ${payment.state}`);
  }
  const [row] = await tx.insert(payments).values(payment).returning({ id: payments.id });
  if (!row) throw new Error('payment insert returned no row');
  await tx.insert(paymentEvents).values({ paymentId: row.id, toState: payment.state, source });
  return row.id;
}

/** The only way to change a payment's state (specs/integration.md section 2). */
export async function transition(
  tx: Tx,
  paymentId: string,
  from: PaymentState,
  to: PaymentState,
  meta: TransitionMeta,
): Promise<void> {
  if (!canTransition(from, to)) throw new InvalidTransitionError(`${from} to ${to} is not allowed`);

  // Matching on the old state makes the check and the change one atomic step.
  const updated = await tx
    .update(payments)
    .set({ state: to, updatedAt: sql`now()`, ...(meta.reasons && { reasons: meta.reasons }) })
    .where(and(eq(payments.id, paymentId), eq(payments.state, from)))
    .returning({ id: payments.id });
  if (updated.length === 0) throw new StaleStateError(`Payment ${paymentId} is no longer ${from}`);

  await tx.insert(paymentEvents).values({
    paymentId,
    fromState: from,
    toState: to,
    source: meta.source,
    detail: meta.detail ?? {},
  });
}
