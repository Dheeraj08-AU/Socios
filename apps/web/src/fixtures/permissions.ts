import type { Page, PermissionStatus, PermissionView } from '#shared';
import { groceryBot, oldShoppingAgent, travelAssistant } from './agents.ts';

const inr = (rupees: number) => ({ value: rupees * 100, currency: 'INR' });

/** Active, with a weekly budget partly used and a merchant allow list. */
export const activeWithPeriodLimit = {
  id: '0193f5a0-0000-7000-8000-00000000b001',
  agentId: groceryBot.id,
  status: 'active',
  version: 1,
  timezone: 'Asia/Kolkata',
  strictMetadata: false,
  perPaymentMax: inr(500),
  periodLimit: inr(2000),
  remaining: inr(1450),
  period: 'week',
  validFrom: '2026-12-01T00:00:00.000+05:30',
  validTo: '2027-01-31T23:59:59.000+05:30',
  approvalThreshold: inr(300),
  merchants: { mode: 'allow', list: ['freshmart', 'bigbasket'] },
  categories: { mode: 'allow', list: ['groceries'] },
} satisfies PermissionView;

/** Active, no period limit, so there is no remaining allowance to show. Strict mode on. */
export const activeNoPeriodLimit = {
  id: '0193f5a0-0000-7000-8000-00000000b002',
  agentId: travelAssistant.id,
  status: 'active',
  version: 2,
  timezone: 'Asia/Kolkata',
  strictMetadata: true,
  perPaymentMax: inr(50000),
  approvalThreshold: inr(10000),
  validFrom: '2026-12-05T00:00:00.000+05:30',
  validTo: '2027-03-31T23:59:59.000+05:30',
  merchants: { mode: 'any', list: [] },
  categories: { mode: 'allow', list: ['travel'] },
} satisfies PermissionView;

export const expired = {
  id: '0193f5a0-0000-7000-8000-00000000b003',
  agentId: travelAssistant.id,
  status: 'expired',
  version: 1,
  timezone: 'Asia/Kolkata',
  strictMetadata: false,
  perPaymentMax: inr(20000),
  periodLimit: inr(40000),
  remaining: inr(0),
  period: 'month',
  validFrom: '2026-11-01T00:00:00.000+05:30',
  validTo: '2026-11-30T23:59:59.000+05:30',
  approvalThreshold: inr(5000),
  merchants: { mode: 'any', list: [] },
  categories: { mode: 'any', list: [] },
} satisfies PermissionView;

/** Revoked after one change, with a merchant block list. */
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
  validFrom: '2026-10-10T00:00:00.000+05:30',
  validTo: '2027-10-10T23:59:59.000+05:30',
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
