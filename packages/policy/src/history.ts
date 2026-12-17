// Payment history for the person (GET /payments) and agent-side scope and cancellation.
import { and, eq, sql } from 'drizzle-orm';
import { agents, payments, stopStates, type Db, type Tx } from '#db';
import { HiabError, type AgentScopeView, type Page, type PaymentDecisionView, type PaymentView } from '#shared';
import { cancelUnsentPayments } from './cancel.ts';
import { paymentDecision } from './intake.ts';
import { listPermissions } from './permissions.ts';
import { paymentViews } from './views.ts';

const PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The person's payments, newest first (FR-030). `cursor` is the last ID seen. */
export async function listPayments(db: Db | Tx, personId: string, options: { cursor?: string } = {}): Promise<Page<PaymentView>> {
  if (options.cursor !== undefined && !UUID.test(options.cursor)) throw new HiabError('INVALID_INPUT', 'Invalid cursor');
  const where = options.cursor === undefined ? sql`p.person_id = ${personId}` : sql`p.person_id = ${personId} AND p.id < ${options.cursor}`;
  const found = await paymentViews(db, where, PAGE_SIZE + 1);
  const items = found.slice(0, PAGE_SIZE);
  return { items, nextCursor: found.length > PAGE_SIZE ? (items.at(-1)?.id ?? null) : null };
}

export async function getPayment(db: Db | Tx, personId: string, paymentId: string): Promise<PaymentView> {
  if (!UUID.test(paymentId)) throw new HiabError('NOT_FOUND', 'Payment not found');
  const [payment] = await paymentViews(db, sql`p.person_id = ${personId} AND p.id = ${paymentId}`, 1);
  if (!payment) throw new HiabError('NOT_FOUND', 'Payment not found');
  return payment;
}

/** What an agent may spend now (GET /agent/scope): its own active permissions and whether it is stopped. */
export async function agentScope(db: Db | Tx, agent: { personId: string; agentId: string }): Promise<AgentScopeView> {
  const [row] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, agent.agentId));
  if (!row) throw new HiabError('NOT_FOUND', 'Agent not found');
  const stops = await db
    .select({ stopped: stopStates.stopped })
    .from(stopStates)
    .where(and(eq(stopStates.personId, agent.personId), sql`(${stopStates.agentId} IS NULL OR ${stopStates.agentId} = ${agent.agentId})`));
  const permissions = [];
  let cursor: string | undefined;
  do {
    const page = await listPermissions(db, agent.personId, { status: 'active', agentId: agent.agentId, ...(cursor !== undefined && { cursor }) });
    permissions.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return { agentId: agent.agentId, name: row.name, stopped: stops.some((s) => s.stopped), permissions };
}

/** The agent withdraws its own request before it is sent (POST /agent/payments/{id}/cancel). */
export async function cancelByAgent(tx: Tx, agent: { personId: string; agentId: string }, paymentId: string): Promise<PaymentDecisionView> {
  if (!UUID.test(paymentId)) throw new HiabError('NOT_FOUND', 'Payment not found');
  const where = and(eq(payments.id, paymentId), eq(payments.agentId, agent.agentId));
  const cancelled = await cancelUnsentPayments(tx, where ?? sql`false`, {
    reasonCode: 'CANCELLED_BY_AGENT',
    actor: `agent:${agent.agentId}`,
    source: 'agent',
  });
  const view = await paymentDecision(tx, agent.agentId, paymentId);
  if (cancelled.length === 0 && view.state !== 'CANCELLED') throw new HiabError('STATE_CONFLICT', `This payment is already ${view.state}`);
  return view;
}
