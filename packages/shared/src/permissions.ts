import { z } from 'zod';
import { CATEGORIES } from './catalog.ts';
import { merchantRefSchema } from './intent.ts';
import { moneySchema, positiveMoneySchema } from './money.ts';

/** Currencies a permission may use. The first version accepts INR only (specs/api.md). */
export const ACCEPTED_CURRENCIES = ['INR'] as const;

/** Longest a permission may last. PLACEHOLDER (PLACEHOLDERS.md P-15). */
export const PERMISSION_MAX_DAYS = 366;

export const LIST_MODES = ['allow', 'block', 'any'] as const;
export const PERIODS = ['day', 'week', 'month'] as const;
export type Period = (typeof PERIODS)[number];

/** An IANA time zone name, such as `Asia/Kolkata`. Offsets like `+05:30` are refused. */
export function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const utcInstant = z.iso.datetime({ error: 'must be UTC ISO 8601 with a Z suffix' });

function listSchema<T extends string>(item: z.ZodType<T>) {
  return z
    .strictObject({ mode: z.enum(LIST_MODES), list: z.array(item).max(100) })
    .superRefine((value, ctx) => {
      if (value.mode === 'any' && value.list.length > 0) ctx.addIssue({ code: 'custom', message: 'list must be empty when mode is any' });
      if (value.mode !== 'any' && value.list.length === 0) ctx.addIssue({ code: 'custom', message: `list must not be empty when mode is ${value.mode}` });
      if (new Set(value.list).size !== value.list.length) ctx.addIssue({ code: 'custom', message: 'list has duplicates' });
    });
}

/**
 * Body of POST /permissions and POST /permissions/{id}/versions (B's `GrantRequest`).
 * Checks that need the database, such as the trusted merchant list, are done by the server.
 */
export const permissionRequestSchema = z
  .strictObject({
    agentId: z.uuid(),
    timezone: z.string().max(64).refine(isTimeZone, 'unknown time zone'),
    strictMetadata: z.boolean(),
    perPaymentMax: positiveMoneySchema,
    periodLimit: positiveMoneySchema.optional(),
    period: z.enum(PERIODS).optional(),
    validFrom: utcInstant,
    validTo: utcInstant,
    approvalThreshold: moneySchema,
    merchants: listSchema(merchantRefSchema),
    categories: listSchema(z.enum(CATEGORIES)),
  })
  .superRefine((value, ctx) => {
    const amounts = [value.perPaymentMax, value.approvalThreshold, ...(value.periodLimit ? [value.periodLimit] : [])];
    if (!amounts.every((money) => (ACCEPTED_CURRENCIES as readonly string[]).includes(money.currency))) {
      ctx.addIssue({ code: 'custom', message: `currency must be ${ACCEPTED_CURRENCIES.join(' or ')}` });
    }
    if (new Set(amounts.map((money) => money.currency)).size > 1) ctx.addIssue({ code: 'custom', message: 'all amounts must use one currency' });
    if ((value.period === undefined) !== (value.periodLimit === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'set both period and periodLimit, or neither' });
    }
    if (value.periodLimit && value.periodLimit.value < value.perPaymentMax.value) {
      ctx.addIssue({ code: 'custom', message: 'perPaymentMax cannot be above periodLimit' });
    }
    const from = Date.parse(value.validFrom);
    const to = Date.parse(value.validTo);
    if (to <= from) ctx.addIssue({ code: 'custom', message: 'validTo must be after validFrom' });
    if (to - from > PERMISSION_MAX_DAYS * 24 * 60 * 60 * 1000) {
      ctx.addIssue({ code: 'custom', message: `a permission can last at most ${PERMISSION_MAX_DAYS} days` });
    }
  });

export type PermissionRequest = z.infer<typeof permissionRequestSchema>;
