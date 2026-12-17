// Payment intake (FR-008, FR-014): validate, deduplicate, lock, decide, reserve, record.
// Lock order everywhere: stop state, permission, budget period, payment (systemdesign.md section 3).
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  approvals,
  createPayment,
  outbox,
  payments,
  permissions,
  persons,
  pgErrorCode,
  stopStates,
  withTx,
  type Db,
  type Tx,
} from '#db';
import { hashCanonical, constantTimeEqual } from '#crypto';
import { audit } from '#audit';
import { issueEvidence } from '#evidence';
import {
  HiabError,
  idempotencyKeySchema,
  paymentIntentSchema,
  reason,
  type Memory,
  type PaymentDecisionView,
  type PaymentIntent,
  type PaymentState,
  type Reason,
} from '#shared';
import { openApproval } from './approvals.ts';
import { lockCurrentPeriod, reserve } from './budget.ts';
import { decide, evaluate, type PolicyTerms } from './evaluate.ts';
import { findTrustedMerchant, isFirstTimeMerchant } from './merchants.ts';
import { permissionStatus } from './views.ts';

/** How long to wait for a memory hint before deciding without it (systemdesign.md section 11). */
export const MEMORY_TIMEOUT_MS = 2_000;

export type AgentIdentity = { personId: string; agentId: string };

export type IntakeOptions = {
  /** Asked for an "unusual" hint only when given; it can only add an approval step. */
  memory?: Memory;
};

function invalid(what: string, cause: unknown): HiabError {
  return new HiabError('INVALID_INPUT', `${what} is not valid`, { cause });
}

/**
 * Shares the person's and agent's stop rows, creating them if needed, so a stop that is committing
 * finishes first and one that commits later sees this payment. Returns whether either is stopped.
 */
export async function shareStopState(tx: Tx, personId: string, agentId: string): Promise<{ person: boolean; agent: boolean; version: number }> {
  await tx
    .insert(stopStates)
    .values([{ personId, agentId: null }, { personId, agentId }])
    .onConflictDoNothing();
  const rows = await tx
    .select({ agentId: stopStates.agentId, stopped: stopStates.stopped, version: stopStates.version })
    .from(stopStates)
    .where(and(eq(stopStates.personId, personId), sql`(${stopStates.agentId} IS NULL OR ${stopStates.agentId} = ${agentId})`))
    .orderBy(asc(stopStates.id))
    .for('share');
  const person = rows.find((row) => row.agentId === null);
  const agent = rows.find((row) => row.agentId === agentId);
  return { person: person?.stopped ?? false, agent: agent?.stopped ?? false, version: (person?.version ?? 0) + (agent?.version ?? 0) };
}

type Candidate = { permissionId: string; permission: PolicyTerms; remaining: number | null; periodId: string };

/** Locks the agent's permissions (shared) and their current budget periods (exclusive), in order. */
async function lockCandidates(tx: Tx, personId: string, agentId: string, now: Date, only?: string): Promise<Candidate[]> {
  const owned = await tx
    .select({ id: permissions.id })
    .from(permissions)
    .where(and(eq(permissions.personId, personId), eq(permissions.agentId, agentId), only === undefined ? undefined : eq(permissions.id, only)))
    .orderBy(asc(permissions.id))
    .for('share');
  if (owned.length === 0) return [];

  const { rows } = await tx.execute<{
    permission_id: string; status: 'active' | 'revoked'; version_id: string; currency: string; per_payment_max: string;
    period: 'day' | 'week' | 'month' | null; period_limit: string | null; timezone: string; valid_from: string; valid_to: string;
    merchant_mode: 'allow' | 'block' | 'any'; merchants: string[]; category_mode: 'allow' | 'block' | 'any'; categories: string[];
    approval_threshold: string; strict_metadata: boolean;
  }>(sql`
    SELECT p.id AS permission_id, p.status, v.id AS version_id, v.currency, v.per_payment_max, v.period, v.period_limit,
           v.timezone, v.valid_from, v.valid_to, v.merchant_mode, v.merchants, v.category_mode, v.categories,
           v.approval_threshold, v.strict_metadata
    FROM permissions p
    JOIN LATERAL (SELECT * FROM permission_versions pv WHERE pv.permission_id = p.id ORDER BY pv.version DESC LIMIT 1) v ON true
    WHERE p.id IN (${sql.join(owned.map((row) => sql`${row.id}`), sql`, `)})
    ORDER BY p.id`);

  const candidates: Candidate[] = [];
  for (const row of rows) {
    const terms: PolicyTerms = {
      versionId: row.version_id,
      status: row.status,
      currency: row.currency,
      perPaymentMax: Number(row.per_payment_max),
      periodLimit: row.period_limit === null ? null : Number(row.period_limit),
      validFrom: new Date(row.valid_from),
      validTo: new Date(row.valid_to),
      merchantMode: row.merchant_mode,
      merchants: row.merchants,
      categoryMode: row.category_mode,
      categories: row.categories,
      approvalThreshold: Number(row.approval_threshold),
      strictMetadata: row.strict_metadata,
    };
    // Only usable permissions get a budget period; the rest are still evaluated, for their reasons.
    const usable = permissionStatus(terms.status, terms.validTo, now) === 'active' && now >= terms.validFrom;
    const period = usable
      ? await lockCurrentPeriod(tx, row.permission_id, { period: row.period, periodLimit: terms.periodLimit, timezone: row.timezone, validFrom: terms.validFrom, validTo: terms.validTo }, now)
      : { id: '', remaining: terms.periodLimit };
    candidates.push({ permissionId: row.permission_id, permission: terms, remaining: period.remaining, periodId: period.id });
  }
  // Newest first, so ties go to the newest permission.
  return candidates.reverse();
}

async function askMemory(memory: Memory | undefined, personId: string, intent: PaymentIntent): Promise<boolean> {
  if (!memory) return false;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      memory.unusualHint(personId, intent).then((hint) => hint),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => { resolve(false); }, MEMORY_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** What the agent is told about one of its payments. */
export async function paymentDecision(db: Db | Tx, agentId: string, paymentId: string): Promise<PaymentDecisionView> {
  const [row] = await db
    .select({ id: payments.id, state: payments.state, reasons: payments.reasons })
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.agentId, agentId)));
  if (!row) throw new HiabError('NOT_FOUND', 'Payment not found');
  return withApprovalExpiry(db, { paymentId: row.id, state: row.state, reasons: row.reasons });
}

async function withApprovalExpiry(db: Db | Tx, view: PaymentDecisionView): Promise<PaymentDecisionView> {
  if (view.state !== 'PENDING_APPROVAL') return view;
  const [pending] = await db
    .select({ expiresAt: approvals.expiresAt })
    .from(approvals)
    .where(and(eq(approvals.paymentId, view.paymentId), eq(approvals.state, 'PENDING')));
  return pending ? { ...view, approvalExpiresAt: pending.expiresAt.toISOString() } : view;
}

/** A repeat of an earlier request: the same answer, or a conflict if the content differs. */
async function existingDecision(db: Db | Tx, agentId: string, idempotencyKey: string, requestHash: Buffer): Promise<PaymentDecisionView | null> {
  const [row] = await db
    .select({ id: payments.id, requestHash: payments.requestHash })
    .from(payments)
    .where(and(eq(payments.agentId, agentId), eq(payments.idempotencyKey, idempotencyKey)));
  if (!row) return null;
  if (!constantTimeEqual(row.requestHash, requestHash)) {
    throw new HiabError('IDEMPOTENCY_CONFLICT', 'This idempotency key was used for a different request');
  }
  return paymentDecision(db, agentId, row.id);
}

/**
 * Decides an agent's payment request (POST /agent/payments). Input that is invalid changes nothing
 * (FR-035). A retry with the same key returns the original result; the same key with different
 * content is refused (FR-014). Denials are recorded as DENIED payments so they appear in history.
 */
export async function requestPayment(
  db: Db,
  agent: AgentIdentity,
  body: unknown,
  idempotencyKey: unknown,
  options: IntakeOptions = {},
): Promise<PaymentDecisionView> {
  const key = idempotencyKeySchema.safeParse(idempotencyKey);
  if (!key.success) throw invalid('Idempotency-Key', key.error);
  const parsed = paymentIntentSchema.safeParse(body);
  if (!parsed.success) throw invalid('Payment request', parsed.error);
  const intent = parsed.data;
  const requestHash = hashCanonical(intent);

  const earlier = await existingDecision(db, agent.agentId, key.data, requestHash);
  if (earlier) return earlier;

  // Memory is asked outside the transaction, with a short timeout (specs/integration.md section 3).
  const [person] = await db.select({ memoryEnabled: persons.memoryEnabled }).from(persons).where(eq(persons.id, agent.personId));
  const unusual = person?.memoryEnabled === true ? await askMemory(options.memory, agent.personId, intent) : false;

  try {
    return await withTx(db, async (tx) => {
      const now = new Date();
      const stopped = await shareStopState(tx, agent.personId, agent.agentId);
      const candidates = await lockCandidates(tx, agent.personId, agent.agentId, now);
      const merchant = await findTrustedMerchant(tx, intent.merchant.ref);
      const firstTimeMerchant = await isFirstTimeMerchant(tx, agent.personId, intent.merchant.ref);
      const result = decide({ intent, now, stopped, merchant, firstTimeMerchant, unusual }, candidates);
      const chosen = candidates.find((candidate) => candidate.permission.versionId === result.permissionVersionId);
      const state: PaymentState = result.decision === 'ALLOW' ? 'AUTHORIZED' : result.decision === 'DENY' ? 'DENIED' : 'PENDING_APPROVAL';

      const paymentId = await createPayment(
        tx,
        {
          personId: agent.personId,
          agentId: agent.agentId,
          permissionVersionId: result.permissionVersionId,
          idempotencyKey: key.data,
          requestHash,
          merchantRef: result.merchant.ref,
          merchantName: result.merchant.name,
          merchantVerified: result.merchant.verified,
          category: result.merchant.category ?? null,
          amount: intent.amount.value,
          currency: intent.amount.currency,
          purpose: intent.purpose,
          reasons: result.reasons,
          state,
        },
        'policy',
      );

      let approvalExpiresAt: string | undefined;
      if (state !== 'DENIED') {
        if (!chosen) throw new Error('decision without a permission');
        await reserve(tx, chosen.periodId, paymentId, intent.amount.value);
      }
      if (state === 'PENDING_APPROVAL') {
        const opened = await openApproval(tx, agent.personId, {
          paymentId,
          merchantRef: result.merchant.ref,
          merchantName: result.merchant.name,
          merchantVerified: result.merchant.verified,
          category: result.merchant.category ?? null,
          amount: intent.amount.value,
          currency: intent.amount.currency,
          purpose: intent.purpose,
        });
        approvalExpiresAt = opened.expiresAt.toISOString();
      }
      if (state === 'AUTHORIZED') {
        await outbox.add(tx, { kind: 'payment.authorized', personId: agent.personId, dedupeKey: `payment.authorized:${paymentId}`, data: { paymentId } });
      }
      await outbox.add(tx, {
        kind: 'payment.decided',
        personId: agent.personId,
        dedupeKey: `payment.decided:${paymentId}:${state}`,
        data: { paymentId, state, reasons: result.reasons },
      });
      await audit(tx, {
        personId: agent.personId,
        actor: `agent:${agent.agentId}`,
        action: 'payment.decided',
        subject: `payment:${paymentId}`,
        data: {
          state,
          reasons: result.reasons.map((r) => r.code),
          permissionVersionId: result.permissionVersionId,
          merchantRef: result.merchant.ref,
          merchantVerified: result.merchant.verified,
          amount: intent.amount,
          unusualHint: unusual,
        },
      });
      // Signed in the same transaction, so an authorized payment always has its evidence (FR-011).
      if (state === 'AUTHORIZED') await issueEvidence(tx, paymentId);
      return { paymentId, state, reasons: result.reasons, ...(approvalExpiresAt && { approvalExpiresAt }) };
    });
  } catch (error) {
    // Two copies of the same request raced; the loser returns the winner's result.
    if (pgErrorCode(error) === '23505') {
      const winner = await existingDecision(db, agent.agentId, key.data, requestHash);
      if (winner) return winner;
    }
    throw error;
  }
}

/**
 * Runs the policy again for a payment HIAB already let through (C calls it before submitting; the
 * approvals module when the person approves). It uses the permission's current version and counts
 * the payment's own reservation as available. A payment the person approved passes unless the policy
 * now denies it; one that went through automatically must still go through automatically, so a rule
 * changed since then is applied (fail closed). Locks in the global order.
 */
export async function recheck(tx: Tx, paymentId: string, options: { approved?: boolean } = {}): Promise<{ ok: boolean; reasons: Reason[] }> {
  const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId));
  if (!payment) throw new HiabError('NOT_FOUND', 'Payment not found');
  if (!payment.permissionVersionId) return { ok: false, reasons: [reason('NO_PERMISSION')] };
  // A disabled agent or closed account sends nothing more.
  const { rows: owners } = await tx.execute<{ usable: boolean }>(sql`
    SELECT a.status = 'active' AND pe.status = 'active' AS usable
    FROM agents a JOIN persons pe ON pe.id = a.person_id WHERE a.id = ${payment.agentId}`);
  if (owners[0]?.usable !== true) return { ok: false, reasons: [reason('NO_PERMISSION')] };
  const { rows } = await tx.execute<{ permission_id: string }>(sql`SELECT permission_id FROM permission_versions WHERE id = ${payment.permissionVersionId}`);
  const permissionId = rows[0]?.permission_id;
  if (permissionId === undefined) return { ok: false, reasons: [reason('NO_PERMISSION')] };

  const now = new Date();
  const stopped = await shareStopState(tx, payment.personId, payment.agentId);
  const [candidate] = await lockCandidates(tx, payment.personId, payment.agentId, now, permissionId);
  const { rows: held } = await tx.execute<{ amount: string; budget_period_id: string }>(
    sql`SELECT amount, budget_period_id FROM reservations WHERE payment_id = ${paymentId} AND state = 'RESERVED'`,
  );
  const own = held[0];
  const remaining =
    candidate === undefined || candidate.remaining === null
      ? null
      : candidate.remaining + (own !== undefined && own.budget_period_id === candidate.periodId ? Number(own.amount) : 0);

  const merchant = await findTrustedMerchant(tx, payment.merchantRef);
  // A merchant trusted at decision time must still be trusted.
  if (payment.merchantVerified && merchant === null) return { ok: false, reasons: [reason('MERCHANT_UNKNOWN')] };

  const result = evaluate({
    intent: {
      merchant: { ref: payment.merchantRef, name: payment.merchantName },
      ...(payment.category !== null && { category: payment.category }),
      amount: { value: payment.amount, currency: payment.currency },
      purpose: payment.purpose,
    },
    now,
    stopped,
    permission: candidate?.permission ?? null,
    remaining,
    merchant,
    firstTimeMerchant: await isFirstTimeMerchant(tx, payment.personId, payment.merchantRef),
  });
  if (result.decision === 'DENY') return { ok: false, reasons: result.reasons };
  if (result.decision === 'APPROVAL_REQUIRED') {
    const approved = options.approved ?? (await wasApproved(tx, paymentId));
    if (!approved) return { ok: false, reasons: result.reasons };
  }
  return { ok: true, reasons: [] };
}

async function wasApproved(tx: Tx, paymentId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: approvals.id })
    .from(approvals)
    .where(and(eq(approvals.paymentId, paymentId), eq(approvals.state, 'APPROVED')));
  return row !== undefined;
}
