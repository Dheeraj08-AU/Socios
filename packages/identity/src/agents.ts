import { randomBytes } from 'node:crypto';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { agents, agentTokens, persons, type Db, type Tx } from '#db';
import { sha256 } from '#crypto';
import { audit } from '#audit';
import { HiabError, safeText, type AgentView } from '#shared';
import { parseInput } from './persons.ts';

export const agentNameSchema = safeText(100);

/** Agent token lifetime. PLACEHOLDER (PLACEHOLDERS.md P-14). */
export const AGENT_TOKEN_TTL_DAYS = 30;
export const AGENT_TOKEN_MAX_TTL_DAYS = 90;

/** Agent tokens start with this, so they are easy to recognise in a leaked file or log. */
export const AGENT_TOKEN_PREFIX = 'hiab_at_';
const AGENT_TOKEN = /^hiab_at_[A-Za-z0-9_-]{43}$/;

export type AgentAuth = { personId: string; agentId: string; tokenId: string };

// Table names are written out: inside raw SQL the query builder leaves columns unqualified.
const hasActiveToken = sql<boolean>`EXISTS (
  SELECT 1 FROM agent_tokens t WHERE t.agent_id = agents.id AND t.revoked_at IS NULL AND t.expires_at > now()
)`;

const viewColumns = {
  id: agents.id,
  name: agents.name,
  status: agents.status,
  createdAt: agents.createdAt,
  hasActiveToken,
};

function toView(row: { id: string; name: string; status: 'active' | 'disabled'; createdAt: Date; hasActiveToken: boolean }): AgentView {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

export async function registerAgent(tx: Tx, personId: string, name: string): Promise<AgentView> {
  const [row] = await tx
    .insert(agents)
    .values({ personId, name: parseInput(agentNameSchema, name, 'Agent name') })
    .returning({ id: agents.id, name: agents.name, status: agents.status, createdAt: agents.createdAt });
  if (!row) throw new Error('agent insert returned no row');
  await audit(tx, { personId, actor: `person:${personId}`, action: 'agent.registered', subject: `agent:${row.id}` });
  return toView({ ...row, hasActiveToken: false });
}

export async function listAgents(db: Db | Tx, personId: string): Promise<AgentView[]> {
  const rows = await db.select(viewColumns).from(agents).where(eq(agents.personId, personId)).orderBy(asc(agents.createdAt));
  return rows.map(toView);
}

/** One of the person's agents. Another person's agent is reported as not found. */
export async function getAgent(db: Db | Tx, personId: string, agentId: string): Promise<AgentView> {
  const [row] = await db
    .select(viewColumns)
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.personId, personId)));
  if (!row) throw new HiabError('NOT_FOUND', 'Agent not found');
  return toView(row);
}

async function lockAgent(tx: Tx, personId: string, agentId: string) {
  const [row] = await tx
    .select({ status: agents.status })
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.personId, personId)))
    .for('update');
  if (!row) throw new HiabError('NOT_FOUND', 'Agent not found');
  return row;
}

async function revokeTokens(tx: Tx, agentId: string): Promise<number> {
  const revoked = await tx
    .update(agentTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(agentTokens.agentId, agentId), isNull(agentTokens.revokedAt)))
    .returning({ id: agentTokens.id });
  return revoked.length;
}

/**
 * Issues a token for the agent and returns it. This is the only time the token is visible: only
 * its hash is stored. Any earlier token of the agent stops working (one token per agent).
 */
export async function issueAgentToken(
  tx: Tx,
  personId: string,
  agentId: string,
  options: { ttlDays?: number } = {},
): Promise<{ token: string; tokenId: string; expiresAt: Date }> {
  const ttlDays = options.ttlDays ?? AGENT_TOKEN_TTL_DAYS;
  if (!Number.isInteger(ttlDays) || ttlDays < 1 || ttlDays > AGENT_TOKEN_MAX_TTL_DAYS) {
    throw new HiabError('INVALID_INPUT', `Token lifetime must be 1 to ${AGENT_TOKEN_MAX_TTL_DAYS} days`);
  }
  const agent = await lockAgent(tx, personId, agentId);
  if (agent.status !== 'active') throw new HiabError('STATE_CONFLICT', 'The agent is disabled');

  const replaced = await revokeTokens(tx, agentId);
  const token = AGENT_TOKEN_PREFIX + randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
  const [row] = await tx
    .insert(agentTokens)
    .values({ agentId, tokenHash: sha256(token), expiresAt })
    .returning({ id: agentTokens.id });
  if (!row) throw new Error('token insert returned no row');
  await audit(tx, {
    personId,
    actor: `person:${personId}`,
    action: 'agent.token_issued',
    subject: `agent:${agentId}`,
    data: { tokenId: row.id, expiresAt: expiresAt.toISOString(), replaced },
  });
  return { token, tokenId: row.id, expiresAt };
}

/** Revokes the agent's tokens. The agent can no longer call HIAB until a new token is issued. */
export async function revokeAgentTokens(tx: Tx, personId: string, agentId: string): Promise<void> {
  await lockAgent(tx, personId, agentId);
  const revoked = await revokeTokens(tx, agentId);
  if (revoked > 0) {
    await audit(tx, { personId, actor: `person:${personId}`, action: 'agent.token_revoked', subject: `agent:${agentId}` });
  }
}

/** Disables the agent and revokes its tokens. It cannot be re-enabled: register a new agent instead. */
export async function disableAgent(tx: Tx, personId: string, agentId: string): Promise<void> {
  const agent = await lockAgent(tx, personId, agentId);
  if (agent.status === 'disabled') return;
  await tx.update(agents).set({ status: 'disabled' }).where(eq(agents.id, agentId));
  await revokeTokens(tx, agentId);
  await audit(tx, { personId, actor: `person:${personId}`, action: 'agent.disabled', subject: `agent:${agentId}` });
}

/**
 * The agent a bearer token belongs to, or null if the token is unknown, revoked or expired, or its
 * agent is disabled or account closed. Callers must not say which.
 */
export async function authenticateAgent(db: Db | Tx, token: string): Promise<AgentAuth | null> {
  if (!AGENT_TOKEN.test(token)) return null;
  const [row] = await db
    .select({ personId: agents.personId, agentId: agents.id, tokenId: agentTokens.id })
    .from(agentTokens)
    .innerJoin(agents, eq(agents.id, agentTokens.agentId))
    .innerJoin(persons, eq(persons.id, agents.personId))
    .where(
      and(
        eq(agentTokens.tokenHash, sha256(token)),
        isNull(agentTokens.revokedAt),
        gt(agentTokens.expiresAt, sql`now()`),
        eq(agents.status, 'active'),
        eq(persons.status, 'active'),
      ),
    );
  return row ?? null;
}
