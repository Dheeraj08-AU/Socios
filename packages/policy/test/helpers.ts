// Shared set-up for the policy package's tests.
import { randomBytes, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import {
  approvals,
  budgetPeriods,
  createPayment,
  evidence,
  merchants,
  reservations,
  withTx,
  type Tx,
} from '#db';
import { paymentFixture, seedAgent, type TestDatabase } from '#db/testing';
import { configureCryptoFromEnv, generateKey } from '#crypto';
import { configureEvidenceFromEnv, generateSigningKey } from '#evidence';
import { HiabError, type PaymentState, type PermissionRequest } from '#shared';

export function useTestKeys(): void {
  configureCryptoFromEnv({ HIAB_KEKS: `k1:${generateKey()}`, HIAB_KEK_ACTIVE: 'k1', HIAB_HASH_KEY: generateKey() });
  configureEvidenceFromEnv({ HIAB_SIGNING_KEYS: `s1:${generateSigningKey()}`, HIAB_SIGNING_KEY_ACTIVE: 's1' });
}

export const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

/** A valid grant body for B's form; override what the test cares about. */
export function grantBody(agentId: string, overrides: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    agentId,
    timezone: 'Asia/Kolkata',
    strictMetadata: false,
    perPaymentMax: { value: 100_000, currency: 'INR' },
    periodLimit: { value: 500_000, currency: 'INR' },
    period: 'month',
    validFrom: inDays(-1),
    validTo: inDays(30),
    approvalThreshold: { value: 50_000, currency: 'INR' },
    merchants: { mode: 'any', list: [] },
    categories: { mode: 'any', list: [] },
    ...overrides,
  };
}

export async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'succeeded';
  } catch (error) {
    if (error instanceof HiabError) return error.code;
    throw error;
  }
}

export function helpers(database: TestDatabase) {
  const tx = <T>(body: (tx: Tx) => Promise<T>) => withTx(database.db, body);

  return {
    tx,
    owner: () => seedAgent(database),
    async trustMerchant(ref: string, category = 'groceries', status: 'active' | 'disabled' = 'active') {
      await database.db
        .insert(merchants)
        .values({ ref, name: ref.toUpperCase(), category, provider: 'simulator', payeeRef: `payee_${ref}`, status })
        .onConflictDoNothing();
    },
    /** A payment in `state` under a permission version, with a reservation, approval and evidence as its state implies. */
    async payment(
      owner: { personId: string; agentId: string },
      permissionVersionId: string | null,
      state: PaymentState,
      options: { amount?: number; periodId?: string } = {},
    ) {
      const amount = options.amount ?? 4_000;
      return tx(async (t) => {
        const id = await createPayment(t, paymentFixture(owner, { permissionVersionId, amount, state: 'AUTHORIZED' }), 'test');
        if (state !== 'AUTHORIZED') await t.execute(sql`UPDATE payments SET state = ${state} WHERE id = ${id}`);
        if (options.periodId && ['PENDING_APPROVAL', 'AUTHORIZED', 'SUBMITTING', 'UNKNOWN', 'NEEDS_REVIEW'].includes(state)) {
          await t.insert(reservations).values({ budgetPeriodId: options.periodId, paymentId: id, amount });
          const [period] = await t.select().from(budgetPeriods).where(eq(budgetPeriods.id, options.periodId));
          await t.update(budgetPeriods).set({ reserved: (period?.reserved ?? 0) + amount }).where(eq(budgetPeriods.id, options.periodId));
        }
        if (state === 'PENDING_APPROVAL') {
          await t.insert(approvals).values({ paymentId: id, intentHash: randomBytes(32), expiresAt: new Date(Date.now() + 900_000) });
        }
        if (state === 'AUTHORIZED') {
          await t.insert(evidence).values({ paymentId: id, jti: randomUUID(), keyId: 'k', jwsEnc: randomBytes(8), expiresAt: new Date(Date.now() + 900_000) });
        }
        return id;
      });
    },
  };
}
