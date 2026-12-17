import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agentTokens, outboxEvents, persons, withTx, type Tx } from '#db';
import { createTestDb, type TestDatabase } from '#db/testing';
import { configureCryptoFromEnv, generateKey } from '#crypto';
import { listAudit } from '#audit';
import { HiabError } from '#shared';
import {
  authenticateAgent,
  authenticateSession,
  closeAccount,
  createPerson,
  disableAgent,
  endSession,
  findPersonByEmail,
  getAgent,
  getPerson,
  issueAgentToken,
  listAgents,
  registerAgent,
  revokeAgentTokens,
  setMemoryEnabled,
  startSession,
} from '../src/index.ts';

let database: TestDatabase;
beforeAll(async () => {
  configureCryptoFromEnv({ HIAB_KEKS: `k1:${generateKey()}`, HIAB_KEK_ACTIVE: 'k1', HIAB_HASH_KEY: generateKey() });
  database = await createTestDb();
});
afterAll(async () => {
  await database.drop();
});

const tx = <T>(body: (tx: Tx) => Promise<T>) => withTx(database.db, body);
let counter = 0;
const newPerson = (name = 'Priya Sharma') => tx((t) => createPerson(t, { email: `person${++counter}@example.com`, displayName: name }));

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'succeeded';
  } catch (error) {
    if (error instanceof HiabError) return error.code;
    throw error;
  }
}

describe('accounts', () => {
  it('stores email and name encrypted, and finds the account by email however it is typed', async () => {
    const id = await tx((t) => createPerson(t, { email: '  Asha.Rao@Example.COM ', displayName: 'आशा राव' }));
    const [row] = await database.db.select().from(persons).where(eq(persons.id, id));
    expect(row?.emailEnc.includes(Buffer.from('asha'))).toBe(false);
    expect(row?.displayNameEnc.includes(Buffer.from('आशा'))).toBe(false);

    expect(await getPerson(database.db, id)).toMatchObject({ email: 'asha.rao@example.com', displayName: 'आशा राव', status: 'active', memoryEnabled: false });
    expect(await findPersonByEmail(database.db, 'asha.rao@example.com')).toBe(id);
    expect(await findPersonByEmail(database.db, 'ASHA.RAO@example.com')).toBe(id);
    expect(await findPersonByEmail(database.db, 'someone@example.com')).toBeNull();
    expect((await listAudit(database.db, id)).map((e) => e.action)).toEqual(['account.created']);
  });

  it('refuses a second account with the same email', async () => {
    await tx((t) => createPerson(t, { email: 'dup@example.com', displayName: 'One' }));
    expect(await codeOf(tx((t) => createPerson(t, { email: 'DUP@example.com', displayName: 'Two' })))).toBe('STATE_CONFLICT');
  });

  it.each([
    ['a malformed email', { email: 'not-an-email', displayName: 'X' }],
    ['an empty name', { email: 'ok1@example.com', displayName: '   ' }],
    ['a name with a hidden direction override', { email: 'ok2@example.com', displayName: 'Bob‮gnp.exe' }],
  ])('refuses %s', async (_case, input) => {
    expect(await codeOf(tx((t) => createPerson(t, input)))).toBe('INVALID_INPUT');
  });

  it('turns memory on and off, and records it', async () => {
    const id = await newPerson();
    await tx((t) => setMemoryEnabled(t, id, true));
    expect((await getPerson(database.db, id)).memoryEnabled).toBe(true);
    await tx((t) => setMemoryEnabled(t, id, false));
    expect((await listAudit(database.db, id)).map((e) => e.action)).toEqual([
      'account.created',
      'account.memory_enabled',
      'account.memory_disabled',
    ]);
  });
});

describe('sessions', () => {
  it('signs in with the cookie value and out again', async () => {
    const id = await newPerson();
    const { token, expiresAt } = await tx((t) => startSession(t, id));
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(await authenticateSession(database.db, token)).toMatchObject({ personId: id });
    expect(await authenticateSession(database.db, token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'))).toBeNull();
    expect(await authenticateSession(database.db, 'x')).toBeNull();
    await endSession(database.db, token);
    expect(await authenticateSession(database.db, token)).toBeNull();
  });

  it('stores only a hash of the cookie value', async () => {
    const id = await newPerson();
    const { token } = await tx((t) => startSession(t, id));
    const { rows } = await database.pool.query<{ token_hash: Buffer }>('SELECT token_hash FROM sessions WHERE person_id = $1', [id]);
    expect(rows[0]?.token_hash.toString('base64url')).not.toBe(token);
    expect(rows[0]?.token_hash.includes(Buffer.from(token))).toBe(false);
  });

  it('ends at expiry', async () => {
    const id = await newPerson();
    const { token } = await tx((t) => startSession(t, id));
    await database.pool.query(
      "UPDATE sessions SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE person_id = $1",
      [id],
    );
    expect(await authenticateSession(database.db, token)).toBeNull();
  });
});

describe('agents and tokens', () => {
  it('registers an agent and issues it a working token', async () => {
    const id = await newPerson();
    const agent = await tx((t) => registerAgent(t, id, 'Grocery bot'));
    expect(agent).toMatchObject({ name: 'Grocery bot', status: 'active', hasActiveToken: false });
    expect(agent.createdAt).toMatch(/Z$/);

    const issued = await tx((t) => issueAgentToken(t, id, agent.id));
    expect(issued.token).toMatch(/^hiab_at_[A-Za-z0-9_-]{43}$/);
    expect(await authenticateAgent(database.db, issued.token)).toEqual({ personId: id, agentId: agent.id, tokenId: issued.tokenId });
    expect(await listAgents(database.db, id)).toEqual([{ ...agent, hasActiveToken: true }]);
  });

  it('never records the token itself', async () => {
    const id = await newPerson();
    const agent = await tx((t) => registerAgent(t, id, 'Bot'));
    const { token } = await tx((t) => issueAgentToken(t, id, agent.id));
    expect(JSON.stringify(await listAudit(database.db, id))).not.toContain(token.slice(8));
    const [row] = await database.db.select().from(agentTokens).where(eq(agentTokens.agentId, agent.id));
    expect(row?.tokenHash.includes(Buffer.from(token))).toBe(false);
  });

  it('keeps one token per agent: a new one replaces the old', async () => {
    const id = await newPerson();
    const agent = await tx((t) => registerAgent(t, id, 'Bot'));
    const first = await tx((t) => issueAgentToken(t, id, agent.id));
    const second = await tx((t) => issueAgentToken(t, id, agent.id));
    expect(await authenticateAgent(database.db, first.token)).toBeNull();
    expect(await authenticateAgent(database.db, second.token)).not.toBeNull();
  });

  it('stops a token working when revoked, expired, its agent disabled or its account closed', async () => {
    const id = await newPerson();
    const [a, b, c] = await Promise.all(['A', 'B', 'C'].map((name) => tx((t) => registerAgent(t, id, name))));
    if (!a || !b || !c) throw new Error('agents not created');
    const ta = await tx((t) => issueAgentToken(t, id, a.id));
    const tb = await tx((t) => issueAgentToken(t, id, b.id));
    const tc = await tx((t) => issueAgentToken(t, id, c.id));

    await tx((t) => revokeAgentTokens(t, id, a.id));
    expect(await authenticateAgent(database.db, ta.token)).toBeNull();

    await database.pool.query("UPDATE agent_tokens SET expires_at = now() - interval '1 second' WHERE id = $1", [tb.tokenId]);
    expect(await authenticateAgent(database.db, tb.token)).toBeNull();

    await tx((t) => disableAgent(t, id, c.id));
    expect(await authenticateAgent(database.db, tc.token)).toBeNull();
    expect(await codeOf(tx((t) => issueAgentToken(t, id, c.id)))).toBe('STATE_CONFLICT');
    expect((await getAgent(database.db, id, c.id)).status).toBe('disabled');
  });

  it("treats another person's agent as not found", async () => {
    const owner = await newPerson();
    const other = await newPerson();
    const agent = await tx((t) => registerAgent(t, owner, 'Bot'));
    expect(await codeOf(getAgent(database.db, other, agent.id))).toBe('NOT_FOUND');
    expect(await codeOf(tx((t) => issueAgentToken(t, other, agent.id)))).toBe('NOT_FOUND');
    expect(await codeOf(tx((t) => disableAgent(t, other, agent.id)))).toBe('NOT_FOUND');
    expect(await listAgents(database.db, other)).toEqual([]);
  });

  it('refuses a bad name or lifetime, and rejects tokens that are not HIAB tokens', async () => {
    const id = await newPerson();
    expect(await codeOf(tx((t) => registerAgent(t, id, '')))).toBe('INVALID_INPUT');
    const agent = await tx((t) => registerAgent(t, id, 'Bot'));
    expect(await codeOf(tx((t) => issueAgentToken(t, id, agent.id, { ttlDays: 0 })))).toBe('INVALID_INPUT');
    expect(await codeOf(tx((t) => issueAgentToken(t, id, agent.id, { ttlDays: 91 })))).toBe('INVALID_INPUT');
    expect(await authenticateAgent(database.db, 'Bearer something')).toBeNull();
    expect(await authenticateAgent(database.db, `hiab_at_${'A'.repeat(43)}`)).toBeNull();
  });
});

describe('closing an account', () => {
  it('signs out, cuts off every agent and asks for memory to be deleted, once', async () => {
    const id = await newPerson();
    const session = await tx((t) => startSession(t, id));
    const agent = await tx((t) => registerAgent(t, id, 'Bot'));
    const { token } = await tx((t) => issueAgentToken(t, id, agent.id));
    await tx((t) => setMemoryEnabled(t, id, true));

    await tx((t) => closeAccount(t, id));
    await tx((t) => closeAccount(t, id));

    expect(await authenticateSession(database.db, session.token)).toBeNull();
    expect(await authenticateAgent(database.db, token)).toBeNull();
    expect(await getPerson(database.db, id)).toMatchObject({ status: 'closed', memoryEnabled: false });
    expect((await getAgent(database.db, id, agent.id)).status).toBe('disabled');
    const events = await database.db.select().from(outboxEvents).where(eq(outboxEvents.personId, id));
    expect(events.map((e) => e.kind)).toEqual(['account.closed']);
    expect((await listAudit(database.db, id)).filter((e) => e.action === 'account.closed')).toHaveLength(1);
    expect(await codeOf(tx((t) => setMemoryEnabled(t, id, true)))).toBe('NOT_FOUND');
    expect((await database.db.execute(sql`SELECT 1 AS ok`)).rows).toEqual([{ ok: 1 }]);
  });
});
