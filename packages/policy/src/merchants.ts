import { and, eq, inArray, sql } from 'drizzle-orm';
import { merchants, payments, type Db, type Tx } from '#db';
import { HiabError, merchantSearchQuerySchema, type MerchantView } from '#shared';
import type { TrustedMerchant } from './evaluate.ts';

/** The trusted list entry for a ref, if the merchant is on the list and active. */
export async function findTrustedMerchant(db: Db | Tx, ref: string): Promise<TrustedMerchant | null> {
  const [row] = await db
    .select({ ref: merchants.ref, name: merchants.name, category: merchants.category })
    .from(merchants)
    .where(and(eq(merchants.ref, ref), eq(merchants.status, 'active')));
  return row ?? null;
}

/** Payment states that mean money actually went to the merchant. */
const PAID_STATES = ['SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'] as const;

/** Whether the person has never completed a payment to this merchant ref (HIAB's own records only). */
export async function isFirstTimeMerchant(db: Db | Tx, personId: string, ref: string): Promise<boolean> {
  const [row] = await db
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.personId, personId), eq(payments.merchantRef, ref), inArray(payments.state, [...PAID_STATES])))
    .limit(1);
  return row === undefined;
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (match) => `\\${match}`);

/**
 * GET /merchants?q=: trusted merchants first (`verified: true`), then refs from this person's own
 * payment requests that are not trusted (`verified: false`), at most 20 in all.
 */
export async function searchMerchants(db: Db | Tx, personId: string, query: unknown): Promise<MerchantView[]> {
  const parsed = merchantSearchQuerySchema.safeParse(query);
  if (!parsed.success) throw new HiabError('INVALID_INPUT', 'Search text is not valid', { cause: parsed.error });
  const pattern = `%${escapeLike(parsed.data.q.toLowerCase())}%`;

  const trusted = await db
    .select({ ref: merchants.ref, name: merchants.name, category: merchants.category })
    .from(merchants)
    .where(and(eq(merchants.status, 'active'), sql`(lower(${merchants.name}) LIKE ${pattern} OR ${merchants.ref} LIKE ${pattern})`))
    .orderBy(merchants.name)
    .limit(20);

  const { rows } = await db.execute<{ ref: string; name: string }>(sql`
    SELECT DISTINCT ON (p.merchant_ref) p.merchant_ref AS ref, p.merchant_name AS name
    FROM payments p
    WHERE p.person_id = ${personId}
      AND (lower(p.merchant_name) LIKE ${pattern} OR p.merchant_ref LIKE ${pattern})
      AND NOT EXISTS (SELECT 1 FROM merchants m WHERE m.ref = p.merchant_ref AND m.status = 'active')
    ORDER BY p.merchant_ref, p.created_at DESC
    LIMIT 20`);

  return [
    ...trusted.map((row) => ({ ...row, verified: true })),
    ...rows.map((row) => ({ ref: row.ref, name: row.name, verified: false })),
  ].slice(0, 20);
}
