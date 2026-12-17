import type { RecurringView } from '#shared';

const inr = (rupees: number) => ({ value: rupees * 100, currency: 'INR' as const });

/** Scheduled charges. None of these is a completed payment. */
export const recurringCharges = [
  {
    id: '0193f5a0-0000-7000-8000-00000000d001',
    merchantName: 'FreshMart',
    amount: inr(40),
    frequency: 'week',
    nextChargeAt: '2026-12-22T04:30:00.000Z',
    status: 'active',
    cancellationStatus: 'none',
  },
  {
    id: '0193f5a0-0000-7000-8000-00000000d002',
    merchantName: 'City Fibre',
    amount: inr(799),
    frequency: 'month',
    nextChargeAt: '2027-01-01T04:30:00.000Z',
    status: 'active',
    cancellationStatus: 'manual_action_needed',
  },
] satisfies RecurringView[];
