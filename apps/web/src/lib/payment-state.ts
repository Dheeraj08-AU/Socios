import type { PaymentState } from '#shared';

const LABELS: Record<PaymentState, string> = {
  DENIED: 'Denied',
  PENDING_APPROVAL: 'Waiting for your approval',
  AUTHORIZED: 'Authorized, not yet sent',
  CANCELLED: 'Cancelled',
  SUBMITTING: 'Sent to the provider',
  SUCCEEDED: 'Paid',
  FAILED: 'Failed',
  UNKNOWN: 'Outcome unknown',
  NEEDS_REVIEW: 'Needs review',
  REFUND_PENDING: 'Refund pending',
  REFUNDED: 'Refunded',
};

/** Only a completed payment is shown as success. Pending, denied and unknown stay distinct. */
export function paymentStateLabel(state: PaymentState): string {
  return LABELS[state];
}

export function paymentStateTone(state: PaymentState): 'success' | 'danger' | 'pending' {
  if (state === 'SUCCEEDED' || state === 'REFUNDED') return 'success';
  if (state === 'DENIED' || state === 'FAILED' || state === 'CANCELLED') return 'danger';
  return 'pending';
}
