import { reason, type Page, type PaymentState, type PaymentView } from '#shared';
import { groceryBot, travelAssistant } from './agents.ts';
import { activeNoPeriodLimit, activeWithPeriodLimit } from './permissions.ts';

const inr = (rupees: number) => ({ value: rupees * 100, currency: 'INR' });

const refill = {
  agentName: groceryBot.name,
  merchantRef: 'freshmart',
  merchantName: 'FreshMart',
  merchantVerified: true,
  category: 'groceries',
  amount: inr(40),
  purpose: 'Refill order: milk and bread',
  permissionId: activeWithPeriodLimit.id,
};

const flight = {
  agentName: travelAssistant.name,
  merchantRef: 'skyways',
  merchantName: 'Skyways Airlines',
  merchantVerified: true,
  category: 'travel',
  amount: inr(40000),
  purpose: 'Flight BLR to DEL, 20 Dec',
  permissionId: activeNoPeriodLimit.id,
};

const id = (n: number) => `0193f5a0-0000-7000-8000-00000000c${String(n).padStart(3, '0')}`;

/** One payment in every state. Adding a state to `PaymentState` fails the type check until it has a fixture. */
export const paymentsByState = {
  DENIED: {
    ...refill,
    id: id(1),
    amount: inr(650),
    state: 'DENIED',
    reasons: [reason('OVER_PAYMENT_LIMIT')],
    createdAt: '2026-12-17T08:05:00.000Z',
  },
  PENDING_APPROVAL: {
    ...flight,
    id: id(2),
    state: 'PENDING_APPROVAL',
    reasons: [reason('OVER_APPROVAL_THRESHOLD')],
    createdAt: '2026-12-17T09:00:00.000Z',
  },
  AUTHORIZED: {
    ...refill,
    id: id(3),
    state: 'AUTHORIZED',
    reasons: [reason('WITHIN_POLICY')],
    createdAt: '2026-12-17T09:10:00.000Z',
    approval: 'auto',
  },
  CANCELLED: {
    ...flight,
    id: id(4),
    state: 'CANCELLED',
    reasons: [reason('STOPPED')],
    createdAt: '2026-12-16T18:00:00.000Z',
    approval: 'approved',
  },
  SUBMITTING: {
    ...refill,
    id: id(5),
    state: 'SUBMITTING',
    reasons: [reason('WITHIN_POLICY')],
    createdAt: '2026-12-17T09:12:00.000Z',
    approval: 'auto',
  },
  SUCCEEDED: {
    ...refill,
    id: id(6),
    state: 'SUCCEEDED',
    reasons: [reason('WITHIN_POLICY')],
    createdAt: '2026-12-15T07:30:00.000Z',
    approval: 'auto',
  },
  FAILED: {
    ...refill,
    id: id(7),
    state: 'FAILED',
    reasons: [reason('WITHIN_POLICY')],
    createdAt: '2026-12-14T07:30:00.000Z',
    approval: 'auto',
  },
  UNKNOWN: {
    ...flight,
    id: id(8),
    state: 'UNKNOWN',
    reasons: [reason('OVER_APPROVAL_THRESHOLD')],
    createdAt: '2026-12-17T07:45:00.000Z',
    approval: 'approved',
  },
  NEEDS_REVIEW: {
    ...flight,
    id: id(9),
    state: 'NEEDS_REVIEW',
    reasons: [reason('OVER_APPROVAL_THRESHOLD')],
    createdAt: '2026-12-16T11:00:00.000Z',
    approval: 'approved',
  },
  REFUND_PENDING: {
    ...refill,
    id: id(10),
    state: 'REFUND_PENDING',
    reasons: [reason('WITHIN_POLICY')],
    createdAt: '2026-12-13T07:30:00.000Z',
    approval: 'auto',
  },
  REFUNDED: {
    ...refill,
    id: id(11),
    state: 'REFUNDED',
    reasons: [reason('WITHIN_POLICY')],
    createdAt: '2026-12-12T07:30:00.000Z',
    approval: 'auto',
  },
} satisfies { [S in PaymentState]: PaymentView & { state: S } };

/**
 * Untrusted text for rendering tests, waiting for approval because the travel permission's
 * block list cannot be confirmed for an unverified merchant and strict mode is off.
 * Markup that must show as text, a long purpose, and Hindi with a zero-width joiner,
 * which the shared schema allows.
 */
export const untrustedTextPayment = {
  ...flight,
  id: id(12),
  merchantRef: 'skyways-offers',
  merchantName: '<img src=x onerror=alert(1)>Skyways Airlines',
  merchantVerified: false,
  amount: inr(2500),
  purpose: `\u0915\u094D\u200D\u0937 ${'Seat upgrade offer, '.repeat(24)}`.trim(),
  state: 'PENDING_APPROVAL',
  reasons: [reason('MERCHANT_UNKNOWN'), reason('FIRST_TIME_MERCHANT')],
  createdAt: '2026-12-17T09:20:00.000Z',
} satisfies PaymentView;

/** Unverified merchant under an allow list: denied outright, no approval offered. */
export const notOnAllowListPayment = {
  ...refill,
  id: id(13),
  merchantRef: 'freshmart-deals',
  merchantVerified: false,
  state: 'DENIED',
  reasons: [reason('MERCHANT_BLOCKED')],
  createdAt: '2026-12-17T09:25:00.000Z',
} satisfies PaymentView;

export const paymentsPage = {
  items: Object.values(paymentsByState),
  nextCursor: null,
} satisfies Page<PaymentView>;
