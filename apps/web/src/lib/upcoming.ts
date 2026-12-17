import type { PaymentView, RecurringView } from '#shared';

/**
 * Assumed `GET /upcoming` shape until C publishes it.
 * Pending payments and recurring charges are future or uncertain, not completed spending.
 */
export type UpcomingView = {
  pending: PaymentView[];
  recurring: RecurringView[];
};

export const UPCOMING_STATES = new Set(['PENDING_APPROVAL', 'AUTHORIZED']);
