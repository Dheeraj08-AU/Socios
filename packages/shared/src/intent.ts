import { z } from 'zod';
import { positiveMoneySchema } from './money.ts';

// Agents and merchants are untrusted: control characters and invisible
// direction overrides could disguise what a person is asked to approve.
// U+200C and U+200D are allowed: several Indian scripts need them to spell words.
const UNSAFE_CHARS = /(?![‌‍])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

export const safeText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((text) => !UNSAFE_CHARS.test(text), 'contains control or invisible characters');

/** Stable merchant identifier used by allow and block lists. */
export const merchantRefSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._:-]{0,127}$/, 'lowercase letters, digits and . _ : - only');

export const categorySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'lowercase letters, digits, _ and - only');

export const paymentIntentSchema = z.strictObject({
  merchant: z.strictObject({ ref: merchantRefSchema, name: safeText(200) }),
  category: categorySchema.optional(),
  amount: positiveMoneySchema,
  purpose: safeText(500),
});

export type PaymentIntent = z.infer<typeof paymentIntentSchema>;

export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,128}$/, '8 to 128 letters, digits, _ or -');
