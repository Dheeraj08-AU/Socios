import { describe, expect, it } from 'vitest';
import type { PaymentIntent } from '#shared';
import { decide, evaluate, type PolicyInput, type PolicyTerms } from '../src/evaluate.ts';

const NOW = new Date('2026-12-17T10:00:00Z');

const terms = (overrides: Partial<PolicyTerms> = {}): PolicyTerms => ({
  versionId: 'v1',
  status: 'active',
  currency: 'INR',
  perPaymentMax: 5_000_000,
  periodLimit: 10_000_000,
  validFrom: new Date('2026-12-01T00:00:00Z'),
  validTo: new Date('2027-01-01T00:00:00Z'),
  merchantMode: 'any',
  merchants: [],
  categoryMode: 'any',
  categories: [],
  approvalThreshold: 50_000,
  strictMetadata: false,
  ...overrides,
});

const intent = (overrides: Partial<PaymentIntent> = {}): PaymentIntent => ({
  merchant: { ref: 'freshmart', name: 'FreshMart' },
  category: 'groceries',
  amount: { value: 4_000, currency: 'INR' },
  purpose: 'Refill order',
  ...overrides,
});

const FRESHMART = { ref: 'freshmart', name: 'FreshMart', category: 'groceries' };

const input = (overrides: Partial<PolicyInput> = {}): PolicyInput => ({
  intent: intent(),
  now: NOW,
  stopped: { person: false, agent: false },
  permission: terms(),
  remaining: 10_000_000,
  merchant: FRESHMART,
  firstTimeMerchant: false,
  ...overrides,
});

const codes = (overrides: Partial<PolicyInput>) => {
  const result = evaluate(input(overrides));
  return [result.decision, ...result.reasons.map((r) => r.code)];
};

describe('the brief’s examples', () => {
  it('lets a Rs 40 refill through without asking (FR-017), even the first time at a trusted shop', () => {
    expect(codes({ firstTimeMerchant: true })).toEqual(['ALLOW', 'WITHIN_POLICY']);
  });

  it('holds a Rs 40,000 flight for approval (FR-018)', () => {
    const flight = intent({ merchant: { ref: 'skyair', name: 'SkyAir' }, category: 'travel', amount: { value: 4_000_000, currency: 'INR' } });
    const result = evaluate(input({ intent: flight, merchant: { ref: 'skyair', name: 'SkyAir', category: 'travel' } }));
    expect(result.decision).toBe('APPROVAL_REQUIRED');
    expect(result.reasons).toEqual([{ code: 'OVER_APPROVAL_THRESHOLD', message: 'Above your approval amount' }]);
    expect(result.permissionVersionId).toBe('v1');
  });
});

describe('stop and permission', () => {
  it('denies everything while stopped, person or agent (FR-021)', () => {
    expect(codes({ stopped: { person: true, agent: false } })).toEqual(['DENY', 'STOPPED']);
    expect(codes({ stopped: { person: false, agent: true } })).toEqual(['DENY', 'STOPPED']);
  });

  it('denies without a usable permission', () => {
    expect(codes({ permission: null })).toEqual(['DENY', 'NO_PERMISSION']);
    expect(codes({ permission: terms({ status: 'revoked' }) })).toEqual(['DENY', 'PERMISSION_REVOKED']);
    expect(codes({ permission: terms({ validTo: NOW }) })).toEqual(['DENY', 'PERMISSION_EXPIRED']);
    expect(codes({ permission: terms({ validFrom: new Date(NOW.getTime() + 1) }) })).toEqual(['DENY', 'PERMISSION_NOT_YET_VALID']);
    expect(codes({ permission: terms({ validFrom: NOW }) })).toEqual(['ALLOW', 'WITHIN_POLICY']);
  });
});

describe('merchant rules (FR-005, D-05)', () => {
  const allow = terms({ merchantMode: 'allow', merchants: ['freshmart'] });
  const block = terms({ merchantMode: 'block', merchants: ['badshop'] });

  it('allows a trusted merchant on the allow list', () => {
    expect(codes({ permission: allow })).toEqual(['ALLOW', 'WITHIN_POLICY']);
  });

  it('denies, without offering approval, anything not on the allow list, including an agent claiming a listed ref', () => {
    expect(codes({ permission: allow, intent: intent({ merchant: { ref: 'othershop', name: 'Other' } }), merchant: null })).toEqual(['DENY', 'MERCHANT_BLOCKED']);
    expect(codes({ permission: allow, merchant: null })).toEqual(['DENY', 'MERCHANT_BLOCKED']);
  });

  it('denies a blocked merchant, trusted or not', () => {
    const badshop = intent({ merchant: { ref: 'badshop', name: 'Bad Shop' } });
    expect(codes({ permission: block, intent: badshop, merchant: { ref: 'badshop', name: 'Bad Shop', category: 'shopping' } })).toEqual(['DENY', 'MERCHANT_BLOCKED']);
    expect(codes({ permission: block, intent: badshop, merchant: null })).toEqual(['DENY', 'MERCHANT_BLOCKED']);
  });

  it('asks about an unverified merchant under a block list, or denies it when strict', () => {
    const unknown = intent({ merchant: { ref: 'newshop', name: 'New Shop' } });
    expect(codes({ permission: block, intent: unknown, merchant: null })).toEqual(['APPROVAL_REQUIRED', 'MERCHANT_UNKNOWN']);
    expect(codes({ permission: { ...block, strictMetadata: true }, intent: unknown, merchant: null })).toEqual(['DENY', 'MERCHANT_UNKNOWN']);
    expect(codes({ permission: block })).toEqual(['ALLOW', 'WITHIN_POLICY']);
  });

  it('records the trusted name and category, not the agent’s', () => {
    const lying = intent({ merchant: { ref: 'freshmart', name: 'Totally Not FreshMart' }, category: 'health' });
    expect(evaluate(input({ intent: lying })).merchant).toEqual({ ref: 'freshmart', name: 'FreshMart', category: 'groceries', verified: true });
    expect(evaluate(input({ intent: lying, merchant: null })).merchant).toEqual({ ref: 'freshmart', name: 'Totally Not FreshMart', category: 'health', verified: false });
  });
});

describe('category rules (FR-006)', () => {
  const allowGroceries = terms({ categoryMode: 'allow', categories: ['groceries'] });
  const blockTravel = terms({ categoryMode: 'block', categories: ['travel'] });

  it('uses the trusted category, so an agent cannot relabel a blocked one', () => {
    const skyair = { ref: 'skyair', name: 'SkyAir', category: 'travel' };
    const relabelled = intent({ merchant: { ref: 'skyair', name: 'SkyAir' }, category: 'groceries' });
    expect(codes({ permission: blockTravel, intent: relabelled, merchant: skyair })).toEqual(['DENY', 'CATEGORY_BLOCKED']);
    expect(codes({ permission: allowGroceries, intent: relabelled, merchant: skyair })).toEqual(['DENY', 'CATEGORY_BLOCKED']);
    expect(codes({ permission: allowGroceries })).toEqual(['ALLOW', 'WITHIN_POLICY']);
  });

  it('asks when the category is only claimed or missing, and denies when strict', () => {
    const unverified = intent({ merchant: { ref: 'cornershop', name: 'Corner Shop' } });
    expect(codes({ permission: allowGroceries, intent: unverified, merchant: null })).toEqual(['APPROVAL_REQUIRED', 'CATEGORY_UNKNOWN']);
    const withoutCategory: PaymentIntent = { merchant: { ref: 'cornershop', name: 'Corner Shop' }, amount: { value: 4_000, currency: 'INR' }, purpose: 'x' };
    expect(codes({ permission: blockTravel, intent: withoutCategory, merchant: null })).toEqual(['APPROVAL_REQUIRED', 'CATEGORY_UNKNOWN']);
    expect(codes({ permission: { ...blockTravel, strictMetadata: true }, intent: withoutCategory, merchant: null })).toEqual(['DENY', 'CATEGORY_UNKNOWN']);
  });

  it('denies an unverified merchant claiming a blocked category', () => {
    const claimed = intent({ merchant: { ref: 'cheapflights', name: 'Cheap Flights' }, category: 'travel' });
    expect(codes({ permission: blockTravel, intent: claimed, merchant: null })).toEqual(['DENY', 'CATEGORY_BLOCKED']);
  });
});

describe('amounts and budget (FR-003, FR-014)', () => {
  it('denies another currency and anything above the per-payment limit', () => {
    expect(codes({ intent: intent({ amount: { value: 4_000, currency: 'USD' } }) })).toEqual(['DENY', 'CURRENCY_MISMATCH']);
    expect(codes({ intent: intent({ amount: { value: 5_000_001, currency: 'INR' } }) })).toEqual(['DENY', 'OVER_PAYMENT_LIMIT']);
    expect(codes({ intent: intent({ amount: { value: 5_000_000, currency: 'INR' } }) })[0]).toBe('APPROVAL_REQUIRED');
  });

  it('denies above the remaining budget, allows exactly up to it, and skips it without a period limit', () => {
    expect(codes({ remaining: 3_999 })).toEqual(['DENY', 'OVER_BUDGET']);
    expect(codes({ remaining: 4_000 })).toEqual(['ALLOW', 'WITHIN_POLICY']);
    expect(codes({ remaining: null, permission: terms({ periodLimit: null }) })).toEqual(['ALLOW', 'WITHIN_POLICY']);
  });

  it('records every denial, in rule order', () => {
    const result = evaluate(
      input({
        permission: terms({ merchantMode: 'block', merchants: ['freshmart'], categoryMode: 'block', categories: ['groceries'] }),
        intent: intent({ amount: { value: 6_000_000, currency: 'INR' } }),
        remaining: 100,
      }),
    );
    expect(result.reasons.map((r) => r.code)).toEqual(['MERCHANT_BLOCKED', 'CATEGORY_BLOCKED', 'OVER_PAYMENT_LIMIT', 'OVER_BUDGET']);
  });
});

describe('approval rules (FR-016)', () => {
  it('asks for every payment when the threshold is 0, and changes with the rule', () => {
    expect(codes({ permission: terms({ approvalThreshold: 0 }) })).toEqual(['APPROVAL_REQUIRED', 'OVER_APPROVAL_THRESHOLD']);
    expect(codes({ permission: terms({ approvalThreshold: 3_999 }) })[0]).toBe('APPROVAL_REQUIRED');
    expect(codes({ permission: terms({ approvalThreshold: 4_000 }) })[0]).toBe('ALLOW');
  });

  it('lists every reason to ask', () => {
    const result = evaluate(
      input({
        intent: intent({ merchant: { ref: 'newshop', name: 'New' }, amount: { value: 60_000, currency: 'INR' } }),
        merchant: null,
        firstTimeMerchant: true,
        recurring: true,
        providerRequiresApproval: true,
        unusual: true,
      }),
    );
    expect(result.reasons.map((r) => r.code)).toEqual([
      'OVER_APPROVAL_THRESHOLD',
      'FIRST_TIME_MERCHANT',
      'RECURRING_SETUP',
      'PROVIDER_REQUIRES_APPROVAL',
      'UNUSUAL_PURCHASE',
    ]);
  });

  it('never lets a memory hint weaken a denial', () => {
    expect(codes({ unusual: true, remaining: 0 })).toEqual(['DENY', 'OVER_BUDGET']);
    expect(codes({ unusual: false, remaining: 0 })).toEqual(['DENY', 'OVER_BUDGET']);
  });
});

describe('choosing between permissions', () => {
  const base = { intent: intent(), now: NOW, stopped: { person: false, agent: false }, merchant: FRESHMART, firstTimeMerchant: false };

  it('uses the permission that lets the request go furthest, newest first on a tie', () => {
    const tight = { permission: terms({ versionId: 'tight', perPaymentMax: 100 }), remaining: null };
    const ask = { permission: terms({ versionId: 'ask', approvalThreshold: 0 }), remaining: null };
    const ok = { permission: terms({ versionId: 'ok' }), remaining: null };
    const ok2 = { permission: terms({ versionId: 'ok2' }), remaining: null };
    expect(decide(base, [tight, ask, ok, ok2]).permissionVersionId).toBe('ok');
    expect(decide(base, [tight, ask]).decision).toBe('APPROVAL_REQUIRED');
    expect(decide(base, [tight]).reasons[0]?.code).toBe('OVER_PAYMENT_LIMIT');
    expect(decide(base, []).reasons[0]?.code).toBe('NO_PERMISSION');
  });
});

describe('safety properties', () => {
  it('is deterministic and does not change its input', () => {
    const frozen = Object.freeze(input());
    expect(evaluate(frozen)).toEqual(evaluate(frozen));
  });

  it('never allows a request that breaks a hard rule, over 3,000 random requests', () => {
    let seed = 42;
    const random = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
    const refs = ['freshmart', 'skyair', 'badshop', 'newshop'];
    const categories = ['groceries', 'travel', 'fuel', undefined];

    for (let n = 0; n < 3_000; n += 1) {
      const ref = pick(refs);
      const category = pick(categories);
      const amount = Math.floor(random() * 200_000) + 1;
      const trusted = random() < 0.5 ? { ref, name: ref, category: pick(['groceries', 'travel']) } : null;
      const permission = random() < 0.1 ? null : terms({
        status: random() < 0.1 ? 'revoked' : 'active',
        currency: random() < 0.1 ? 'USD' : 'INR',
        perPaymentMax: Math.floor(random() * 150_000) + 1,
        validTo: random() < 0.1 ? NOW : new Date('2027-01-01T00:00:00Z'),
        merchantMode: pick(['allow', 'block', 'any'] as const),
        merchants: [pick(refs)],
        categoryMode: pick(['allow', 'block', 'any'] as const),
        categories: [pick(['groceries', 'travel'])],
        approvalThreshold: Math.floor(random() * 150_000),
        strictMetadata: random() < 0.5,
      });
      const request: PolicyInput = {
        intent: { merchant: { ref, name: ref }, ...(category && { category }), amount: { value: amount, currency: 'INR' }, purpose: 'x' },
        now: NOW,
        stopped: { person: random() < 0.1, agent: random() < 0.1 },
        permission,
        remaining: random() < 0.3 ? null : Math.floor(random() * 200_000),
        merchant: trusted,
        firstTimeMerchant: random() < 0.5,
        unusual: random() < 0.2,
      };
      const result = evaluate(request);
      if (result.decision !== 'ALLOW') continue;

      expect(request.stopped.person || request.stopped.agent).toBe(false);
      expect(permission?.status).toBe('active');
      if (!permission) throw new Error('allowed without permission');
      expect(permission.currency).toBe('INR');
      expect(amount).toBeLessThanOrEqual(permission.perPaymentMax);
      expect(amount).toBeLessThanOrEqual(permission.approvalThreshold);
      if (request.remaining !== null) expect(amount).toBeLessThanOrEqual(request.remaining);
      if (permission.merchantMode === 'allow') expect(trusted !== null && permission.merchants.includes(ref)).toBe(true);
      if (permission.merchantMode === 'block') expect(permission.merchants.includes(ref)).toBe(false);
      if (permission.categoryMode !== 'any') expect(trusted).not.toBeNull();
      expect(request.unusual).toBe(false);
    }
  });
});
