import { z } from 'zod';
import { safeText } from './intent.ts';

/** PLACEHOLDER list (PLACEHOLDERS.md P-08). Served by GET /categories. */
export const CATEGORIES = [
  'groceries',
  'food_delivery',
  'travel',
  'fuel',
  'utilities',
  'subscriptions',
  'shopping',
  'health',
  'education',
  'entertainment',
  'other',
] as const;

export type Category = (typeof CATEGORIES)[number];

export const PERMISSION_STATUSES = ['active', 'expired', 'revoked'] as const;
export type PermissionStatus = (typeof PERMISSION_STATUSES)[number];

/** Query of GET /permissions. */
export const permissionListQuerySchema = z.strictObject({
  status: z.enum(PERMISSION_STATUSES).optional(),
  cursor: z.string().max(200).optional(),
});

/** Query of GET /merchants. */
export const merchantSearchQuerySchema = z.strictObject({
  q: safeText(100),
  cursor: z.string().max(200).optional(),
});
