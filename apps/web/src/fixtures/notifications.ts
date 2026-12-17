import type { NotificationView, Page } from '#shared';
import { paymentsByState } from './payments.ts';

export const failedPaymentNotice = {
  id: '0193f5a0-0000-7000-8000-00000000e001',
  title: 'Payment failed',
  body: 'FreshMart · ₹40.00 · 14 Dec 2026. The provider reported a failure.',
  link: `/payments/${paymentsByState.FAILED.id}`,
  createdAt: '2026-12-14T07:31:00.000Z',
} satisfies NotificationView;

export const reviewNotice = {
  id: '0193f5a0-0000-7000-8000-00000000e002',
  title: 'Payment needs review',
  body: 'Skyways Airlines · ₹40,000.00 · 16 Dec 2026. The outcome is unresolved.',
  link: `/payments/${paymentsByState.NEEDS_REVIEW.id}`,
  createdAt: '2026-12-16T11:01:00.000Z',
} satisfies NotificationView;

/** A link that is not an app path must not be followed. */
export const unsafeLinkNotice = {
  id: '0193f5a0-0000-7000-8000-00000000e003',
  title: 'Flagged payment',
  body: 'FreshMart · ₹650.00 · 17 Dec 2026. This payment was denied.',
  link: 'https://example.invalid/phish',
  createdAt: '2026-12-17T08:06:00.000Z',
} satisfies NotificationView;

export const notificationsPage = {
  items: [unsafeLinkNotice, reviewNotice, failedPaymentNotice],
  nextCursor: null,
} satisfies Page<NotificationView>;
