import { z } from 'zod';

const ISO_CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

/** ISO 4217 code. Which currencies a deployment accepts is a policy setting, not a schema rule. */
export const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, 'must be a three-letter ISO 4217 code')
  .refine((code) => ISO_CURRENCIES.has(code), 'unknown currency code');

/** Integer minor units (paise, cents). Never a floating-point amount. */
export const minorUnitsSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const moneySchema = z.strictObject({ value: minorUnitsSchema, currency: currencySchema });

export const positiveMoneySchema = z.strictObject({
  value: minorUnitsSchema.min(1, 'amount must be greater than zero'),
  currency: currencySchema,
});

export type Money = z.infer<typeof moneySchema>;
