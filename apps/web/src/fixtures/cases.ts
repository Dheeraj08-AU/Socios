import type { CaseView, Page } from '#shared';
import { paymentsByState } from './payments.ts';

export const openReviewCase = {
  id: '0193f5a0-0000-7000-8000-00000000f001',
  kind: 'unresolved_payment',
  status: 'open',
  payment: paymentsByState.NEEDS_REVIEW,
  openedAt: '2026-12-16T11:02:00.000Z',
} satisfies CaseView;

export const resolvedDeniedCase = {
  id: '0193f5a0-0000-7000-8000-00000000f002',
  kind: 'denied_payment',
  status: 'resolved',
  payment: paymentsByState.DENIED,
  openedAt: '2026-12-17T08:07:00.000Z',
} satisfies CaseView;

export const casesPage = {
  items: [openReviewCase, resolvedDeniedCase],
  nextCursor: null,
} satisfies Page<CaseView>;
