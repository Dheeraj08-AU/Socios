// Kill switch (FR-021, FR-023, FR-026; systemdesign.md section 6). It needs nothing from the agent,
// Hindsight or the job queue: one database transaction stops everything HIAB still controls.
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { agents, outbox, payments, stopStates, type Db, type Tx } from '#db';
import { audit } from '#audit';
import { closeAccount, disableAgent } from '#identity';
import { HiabError, type RecurringView, type StopView } from '#shared';
import { cancelUnsentPayments, IN_FLIGHT_STATES } from './cancel.ts';
import { shareStopState } from './intake.ts';
import { paymentViews } from './views.ts';

/** Stop everything of the person (no `agentId`) or one agent. */
export type StopScope = { agentId?: string };

async function assertOwnAgent(db: Db | Tx, personId: string, agentId: string | undefined): Promise<void> {
  if (agentId === undefined) return;
  const [row] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.id, agentId), eq(agents.personId, personId)));
  if (!row) throw new HiabError('NOT_FOUND', 'Agent not found');
}

const scopeRow = (personId: string, agentId: string | undefined) =>
  and(eq(stopStates.personId, personId), agentId === undefined ? isNull(stopStates.agentId) : eq(stopStates.agentId, agentId));

/** Creates the scope's stop row if needed and locks it exclusively: first in the global lock order. */
async function lockStopRow(tx: Tx, personId: string, agentId: string | undefined) {
  await tx.insert(stopStates).values({ personId, agentId: agentId ?? null }).onConflictDoNothing();
  const [row] = await tx.select().from(stopStates).where(scopeRow(personId, agentId)).for('update');
  if (!row) throw new Error('stop row missing after insert');
  return row;
}

/** Payments of the scope: all the person's, or one agent's. Conditions on the payments table or alias `p`. */
const paymentScope = (personId: string, agentId: string | undefined) =>
  and(eq(payments.personId, personId), agentId === undefined ? undefined : eq(payments.agentId, agentId)) as SQL;
const rawScope = (personId: string, agentId: string | undefined) =>
  agentId === undefined ? sql`p.person_id = ${personId}` : sql`p.person_id = ${personId} AND p.agent_id = ${agentId}`;

async function recurringViews(db: Db | Tx, personId: string, agentId: string | undefined): Promise<RecurringView[]> {
  const { rows } = await db.execute<{
    id: string; name: string; amount: string | null; currency: string | null; frequency: string | null;
    next_charge_at: string | null; status: string; cancellation_status: RecurringView['cancellationStatus'];
  }>(sql`
    SELECT r.id, coalesce(m.name, r.merchant_ref) AS name, r.amount, r.currency, r.frequency, r.next_charge_at,
           r.status, r.cancellation_status
    FROM recurring r LEFT JOIN merchants m ON m.ref = r.merchant_ref
    WHERE r.person_id = ${personId} ${agentId === undefined ? sql`` : sql`AND r.agent_id = ${agentId}`}
    ORDER BY r.id`);
  return rows.map((row) => ({
    id: row.id,
    merchantName: row.name,
    ...(row.amount !== null && row.currency !== null && { amount: { value: Number(row.amount), currency: row.currency } }),
    ...(row.frequency !== null && { frequency: row.frequency }),
    ...(row.next_charge_at !== null && { nextChargeAt: new Date(row.next_charge_at).toISOString() }),
    status: row.status,
    cancellationStatus: row.cancellation_status,
  }));
}

/**
 * The scope's stop state, payments already with the provider (in flight) and recurring
 * arrangements, which are never shown as cancelled without the provider's confirmation (FR-023, FR-025).
 */
export async function getStopView(db: Db | Tx, personId: string, scope: StopScope = {}): Promise<StopView> {
  await assertOwnAgent(db, personId, scope.agentId);
  const [row] = await db.select({ stopped: stopStates.stopped }).from(stopStates).where(scopeRow(personId, scope.agentId));
  const inFlightStates = sql.join(IN_FLIGHT_STATES.map((state) => sql`${state}`), sql`, `);
  return {
    stopped: row?.stopped ?? false,
    ...(scope.agentId !== undefined && { agentId: scope.agentId }),
    inFlight: await paymentViews(db, sql`${rawScope(personId, scope.agentId)} AND p.state IN (${inFlightStates})`),
    recurring: await recurringViews(db, personId, scope.agentId),
  };
}

/**
 * Activates the kill switch (FR-021). When this commits, no new payment in the scope can be
 * authorized or submitted: requests share-lock the same row and see it, and so does C's worker
 * (`assertNotStopped`). In the same transaction, unsent payments are cancelled, their money released,
 * pending approvals cancelled and unused evidence revoked. C is told (`stop.activated`) so it can ask
 * the provider to cancel in-flight and recurring payments where supported. Safe to repeat.
 */
export async function activateStop(tx: Tx, personId: string, scope: StopScope = {}, actor = `person:${personId}`): Promise<StopView> {
  await assertOwnAgent(tx, personId, scope.agentId);
  const row = await lockStopRow(tx, personId, scope.agentId);
  const version = row.stopped ? row.version : row.version + 1;
  if (!row.stopped) await tx.update(stopStates).set({ stopped: true, version }).where(eq(stopStates.id, row.id));

  const cancelled = await cancelUnsentPayments(tx, paymentScope(personId, scope.agentId), { reasonCode: 'STOPPED', actor, source: 'stop' });
  await outbox.add(tx, {
    kind: 'stop.activated',
    personId,
    dedupeKey: `stop.activated:${row.id}:${version}`,
    data: scope.agentId === undefined ? {} : { agentId: scope.agentId },
  });
  if (!row.stopped || cancelled.length > 0) {
    await audit(tx, {
      personId,
      actor,
      action: 'stop.activated',
      subject: scope.agentId === undefined ? `person:${personId}` : `agent:${scope.agentId}`,
      data: { version, cancelled },
    });
  }
  return getStopView(tx, personId, scope);
}

/**
 * Lifts a stop (FR-026). The API requires a fresh passkey for this. Nothing resumes by itself:
 * cancelled payments stay cancelled, revoked permissions stay revoked, and each new request is
 * evaluated again. Lifting the person-wide stop does not lift a stop on a single agent.
 */
export async function releaseStop(tx: Tx, personId: string, scope: StopScope = {}): Promise<StopView> {
  await assertOwnAgent(tx, personId, scope.agentId);
  const row = await lockStopRow(tx, personId, scope.agentId);
  if (row.stopped) {
    await tx.update(stopStates).set({ stopped: false, version: row.version + 1 }).where(eq(stopStates.id, row.id));
    await audit(tx, {
      personId,
      actor: `person:${personId}`,
      action: 'stop.released',
      subject: scope.agentId === undefined ? `person:${personId}` : `agent:${scope.agentId}`,
      data: { version: row.version + 1 },
    });
  }
  return getStopView(tx, personId, scope);
}

/**
 * For C's worker, in the transaction that moves a payment to SUBMITTING: takes the share lock on the
 * person's and agent's stop rows and throws if either is stopped. Returns the combined stop version,
 * which evidence records. After a stop commits, no further payment can start.
 */
export async function assertNotStopped(tx: Tx, personId: string, agentId: string): Promise<{ version: number }> {
  const state = await shareStopState(tx, personId, agentId);
  if (state.person || state.agent) throw new HiabError('STATE_CONFLICT', 'Agent spending is stopped');
  return { version: state.version };
}

/**
 * Disables an agent and cancels its unsent payments, so nothing it asked for is sent later.
 * Use this, not `disableAgent` alone, from the API.
 */
export async function disableAgentAndCancel(tx: Tx, personId: string, agentId: string): Promise<void> {
  await disableAgent(tx, personId, agentId);
  await cancelUnsentPayments(tx, and(eq(payments.personId, personId), eq(payments.agentId, agentId)) as SQL, {
    reasonCode: 'NO_PERMISSION',
    actor: `person:${personId}`,
    source: 'identity',
  });
}

/** Closes an account after stopping all its spending. Use this, not `closeAccount` alone, from the API. */
export async function closeAccountWithStop(tx: Tx, personId: string): Promise<void> {
  await activateStop(tx, personId, {}, `person:${personId}`);
  await closeAccount(tx, personId);
}
