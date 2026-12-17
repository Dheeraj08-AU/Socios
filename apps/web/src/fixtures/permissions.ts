import type { Page, PermissionStatus, PermissionView } from '#shared';
import { groceryBot, oldShoppingAgent, travelAssistant } from './agents.ts';

const inr = (rupees: number) => ({ value: rupees * 100, currency: 'INR' });

/** Terms of the grocery permission without status or `remaining`, which depend on its state. */
export const groceryTerms = {
  id: '0193f5a0-0000-7000-8000-00000000b001',
  agentId: groceryBot.id,
  version: 1,
  timezone: 'Asia/Kolkata',
  strictMetadata: false,
  perPaymentMax: inr(500),
  periodLimit: inr(2000),
  period: 'week',
  validFrom: '2026-11-30T18:30:00.000Z',
  validTo: '2027-01-31T18:29:59.000Z',
  approvalThreshold: inr(300),
  merchants: { mode: 'allow', list: ['freshmart', 'bigbasket'] },
  categories: { mode: 'allow', list: ['groceries'] },
} satisfies Omit<PermissionView, 'status' | 'remaining'>;

/** Active, with a weekly budget partly used and a merchant allow list. */
export const activeWithPeriodLimit = {
  ...groceryTerms,
  status: 'active',
  remaining: inr(1450),
} satisfies PermissionView;

/**
 * Active, no period limit, so no `remaining`. Merchant block list with strict mode off:
 * an unverified merchant asks the person instead of being denied.
 */
export const activeNoPeriodLimit = {
  id: '0193f5a0-0000-7000-8000-00000000b002',
  agentId: travelAssistant.id,
  status: 'active',
  version: 2,
  timezone: 'Asia/Kolkata',
  strictMetadata: false,
  perPaymentMax: inr(50000),
  approvalThreshold: inr(10000),
  validFrom: '2026-12-04T18:30:00.000Z',
  validTo: '2027-03-31T18:29:59.000Z',
  merchants: { mode: 'block', list: ['quickloans'] },
  categories: { mode: 'any', list: [] },
} satisfies PermissionView;

/** Expired, so no `remaining` even though it had a period limit. Strict mode on. */
export const expired = {
  id: '0193f5a0-0000-7000-8000-00000000b003',
  agentId: travelAssistant.id,
  status: 'expired',
  version: 1,
  timezone: 'Asia/Kolkata',
  strictMetadata: true,
  perPaymentMax: inr(20000),
  periodLimit: inr(40000),
  period: 'month',
  validFrom: '2026-10-31T18:30:00.000Z',
  validTo: '2026-11-30T18:29:59.000Z',
  approvalThreshold: inr(5000),
  merchants: { mode: 'any', list: [] },
  categories: { mode: 'any', list: [] },
} satisfies PermissionView;

/** Revoked after one change, with merchant and category block lists. */
export const revoked = {
  id: '0193f5a0-0000-7000-8000-00000000b004',
  agentId: oldShoppingAgent.id,
  status: 'revoked',
  version: 2,
  timezone: 'Asia/Kolkata',
  strictMetadata: false,
  perPaymentMax: inr(1000),
  periodLimit: inr(5000),
  period: 'day',
  validFrom: '2026-10-09T18:30:00.000Z',
  validTo: '2027-10-10T18:29:59.000Z',
  approvalThreshold: inr(800),
  merchants: { mode: 'block', list: ['quickloans', 'freshmart-deals'] },
  categories: { mode: 'block', list: ['entertainment'] },
} satisfies PermissionView;

export const allPermissions = [activeWithPeriodLimit, activeNoPeriodLimit, expired, revoked] satisfies PermissionView[];

/** Mimics `GET /permissions?status=`. */
export function permissionsPage(status?: PermissionStatus): Page<PermissionView> {
  return {
    items: status ? allPermissions.filter((p) => p.status === status) : allPermissions,
    nextCursor: null,
  };
}

export const permissionsEmptyPage = { items: [], nextCursor: null } satisfies Page<PermissionView>;
