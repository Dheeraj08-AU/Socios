import { describe, expect, it } from 'vitest';
import {
  API_ERROR_CODES,
  CATEGORIES,
  categorySchema,
  merchantSearchQuerySchema,
  permissionListQuerySchema,
  canTransition,
  eventDataSchemas,
  idempotencyKeySchema,
  INITIAL_STATES,
  moneySchema,
  nullMemory,
  PAYMENT_STATES,
  paymentIntentSchema,
  positiveMoneySchema,
  reason,
  REASON_MESSAGES,
  RESERVATION_HELD_STATES,
  TRANSITIONS,
} from '#shared';

const intent = {
  merchant: { ref: 'freshmart', name: 'FreshMart' },
  category: 'groceries',
  amount: { value: 4000, currency: 'INR' },
  purpose: 'Refill order',
};

describe('money', () => {
  it('accepts whole minor units in a real currency', () => {
    expect(moneySchema.parse({ value: 0, currency: 'INR' })).toEqual({ value: 0, currency: 'INR' });
  });

  it.each([
    ['fraction', { value: 40.5, currency: 'INR' }],
    ['negative', { value: -1, currency: 'INR' }],
    ['beyond safe integer', { value: Number.MAX_SAFE_INTEGER + 2, currency: 'INR' }],
    ['numeric string', { value: '40', currency: 'INR' }],
    ['not a number', { value: Number.NaN, currency: 'INR' }],
    ['lowercase currency', { value: 1, currency: 'inr' }],
    ['unknown currency', { value: 1, currency: 'ZZZ' }],
    ['extra field', { value: 1, currency: 'INR', fee: 1 }],
  ])('rejects %s', (_name, input) => {
    expect(moneySchema.safeParse(input).success).toBe(false);
  });

  it('requires a payment amount above zero', () => {
    expect(positiveMoneySchema.safeParse({ value: 0, currency: 'INR' }).success).toBe(false);
  });
});

describe('payment intent (FR-008, FR-035)', () => {
  it('accepts a complete request, with or without a category', () => {
    expect(paymentIntentSchema.parse(intent)).toEqual(intent);
    const uncategorised = { merchant: intent.merchant, amount: intent.amount, purpose: intent.purpose };
    expect(paymentIntentSchema.safeParse(uncategorised).success).toBe(true);
  });

  it('trims surrounding spaces', () => {
    expect(paymentIntentSchema.parse({ ...intent, purpose: '  Refill  ' }).purpose).toBe('Refill');
  });

  it.each([
    ['missing merchant', { ...intent, merchant: undefined }],
    ['blank purpose', { ...intent, purpose: '   ' }],
    ['over-long purpose', { ...intent, purpose: 'x'.repeat(501) }],
    ['newline in purpose', { ...intent, purpose: 'Refill\nAPPROVED' }],
    ['right-to-left override in name', { ...intent, merchant: { ref: 'a', name: 'Fresh‮traM' } }],
    ['zero-width space in name', { ...intent, merchant: { ref: 'a', name: 'Fresh​Mart' } }],
    ['uppercase merchant ref', { ...intent, merchant: { ref: 'FreshMart', name: 'FreshMart' } }],
    ['unknown field', { ...intent, approved: true }],
  ])('rejects %s', (_name, input) => {
    expect(paymentIntentSchema.safeParse(input).success).toBe(false);
  });

  it('keeps the joiners that Indian scripts need', () => {
    const name = 'क्‍ष स्टोर';
    expect(paymentIntentSchema.parse({ ...intent, merchant: { ref: 'a', name } }).merchant.name).toBe(name);
  });

  it('validates idempotency keys', () => {
    expect(idempotencyKeySchema.safeParse('order-2026-0001').success).toBe(true);
    expect(idempotencyKeySchema.safeParse('short').success).toBe(false);
    expect(idempotencyKeySchema.safeParse('has spaces in it').success).toBe(false);
  });
});

describe('payment states', () => {
  it('defines transitions for every state and only to known states', () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...PAYMENT_STATES].sort());
    for (const targets of Object.values(TRANSITIONS)) {
      for (const target of targets) expect(PAYMENT_STATES).toContain(target);
    }
  });

  it('never leaves a final state', () => {
    for (const state of ['DENIED', 'CANCELLED', 'FAILED', 'REFUNDED'] as const) {
      expect(TRANSITIONS[state]).toEqual([]);
    }
  });

  it('gives every state that holds money a way out', () => {
    for (const state of RESERVATION_HELD_STATES) expect(TRANSITIONS[state].length).toBeGreaterThan(0);
  });

  it('does not let a denied or pending payment reach the provider', () => {
    expect(canTransition('DENIED', 'SUBMITTING')).toBe(false);
    expect(canTransition('PENDING_APPROVAL', 'SUBMITTING')).toBe(false);
    expect(canTransition('AUTHORIZED', 'SUBMITTING')).toBe(true);
  });

  it('never resubmits an unknown outcome', () => {
    expect(canTransition('UNKNOWN', 'SUBMITTING')).toBe(false);
  });

  it('creates payments only as denied, pending or authorized', () => {
    expect(INITIAL_STATES).toEqual(['DENIED', 'PENDING_APPROVAL', 'AUTHORIZED']);
  });
});

describe('reasons and events', () => {
  it('builds a readable reason', () => {
    expect(reason('OVER_BUDGET')).toEqual({ code: 'OVER_BUDGET', message: REASON_MESSAGES.OVER_BUDGET });
  });

  it('keeps sensitive fields out of events', () => {
    const paymentId = '01890000-0000-7000-8000-000000000000';
    expect(eventDataSchemas['payment.authorized'].safeParse({ paymentId }).success).toBe(true);
    expect(eventDataSchemas['payment.authorized'].safeParse({ paymentId, merchant: 'x' }).success).toBe(false);
    expect(eventDataSchemas['payment.authorized'].safeParse({ paymentId: 'not-an-id' }).success).toBe(false);
  });
});

describe('list queries and categories', () => {
  it('uses categories that payment requests can name', () => {
    for (const category of CATEGORIES) expect(categorySchema.safeParse(category).success).toBe(true);
    expect(new Set(CATEGORIES).size).toBe(CATEGORIES.length);
  });

  it('filters permissions only by a real status', () => {
    expect(permissionListQuerySchema.safeParse({}).success).toBe(true);
    expect(permissionListQuerySchema.safeParse({ status: 'expired' }).success).toBe(true);
    expect(permissionListQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
    expect(permissionListQuerySchema.safeParse({ personId: 'x' }).success).toBe(false);
  });

  it('needs a clean, bounded merchant search term', () => {
    expect(merchantSearchQuerySchema.parse({ q: ' fresh ' }).q).toBe('fresh');
    for (const q of ['', '   ', 'x'.repeat(101), 'a\u202Eb']) {
      expect(merchantSearchQuerySchema.safeParse({ q }).success).toBe(false);
    }
  });
});

describe('API error codes', () => {
  it('gives every status at least one unique code', () => {
    const codes = Object.values(API_ERROR_CODES).flat();
    expect(codes.length).toBeGreaterThanOrEqual(Object.keys(API_ERROR_CODES).length);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z_]+$/);
  });
});

describe('memory stub', () => {
  it('reports memory as unavailable and never raises a hint', async () => {
    await expect(nullMemory.recallContext('p', 'q')).resolves.toEqual({ available: false, items: [] });
    await expect(nullMemory.unusualHint('p', intent)).resolves.toBe(false);
  });
});
