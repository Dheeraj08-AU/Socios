export const PAYMENT_STATES = [
  'DENIED',
  'PENDING_APPROVAL',
  'AUTHORIZED',
  'CANCELLED',
  'SUBMITTING',
  'SUCCEEDED',
  'FAILED',
  'UNKNOWN',
  'NEEDS_REVIEW',
  'REFUND_PENDING',
  'REFUNDED',
] as const;

export type PaymentState = (typeof PAYMENT_STATES)[number];

/** States a payment can be created in. */
export const INITIAL_STATES = ['DENIED', 'PENDING_APPROVAL', 'AUTHORIZED'] as const satisfies readonly PaymentState[];

export type InitialPaymentState = (typeof INITIAL_STATES)[number];

export const TRANSITIONS: Readonly<Record<PaymentState, readonly PaymentState[]>> = {
  DENIED: [],
  PENDING_APPROVAL: ['AUTHORIZED', 'CANCELLED'],
  AUTHORIZED: ['CANCELLED', 'SUBMITTING'],
  CANCELLED: [],
  SUBMITTING: ['SUCCEEDED', 'FAILED', 'UNKNOWN'],
  SUCCEEDED: ['REFUND_PENDING'],
  FAILED: [],
  UNKNOWN: ['SUCCEEDED', 'FAILED', 'NEEDS_REVIEW'],
  NEEDS_REVIEW: ['SUCCEEDED', 'FAILED'],
  REFUND_PENDING: ['REFUNDED', 'SUCCEEDED'],
  REFUNDED: [],
};

/** While a payment is in one of these states its budget reservation stays held. */
export const RESERVATION_HELD_STATES = [
  'PENDING_APPROVAL',
  'AUTHORIZED',
  'SUBMITTING',
  'UNKNOWN',
  'NEEDS_REVIEW',
] as const satisfies readonly PaymentState[];

export function canTransition(from: PaymentState, to: PaymentState): boolean {
  return TRANSITIONS[from].includes(to);
}
