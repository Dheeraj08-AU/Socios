import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { merchants, withTx } from '#db';
import { createTestDb, seedAgent, type TestDatabase } from '#db/testing';
import { configureCryptoFromEnv, generateKey } from '#crypto';
import { configureEvidenceFromEnv, generateSigningKey } from '#evidence';
import { issueAgentToken } from '#identity';
import { activateStop, grantPermission } from '#policy';
import { buildApi, type HiabPlugin } from '#api';
import { createMcpServer } from '../src/index.ts';

let database: TestDatabase;
let api: FastifyInstance;
let apiUrl = '';

/** Stands in for C's /agent/context route. */
const context: HiabPlugin = (scope, ctx) => {
  scope.get('/agent/context', { config: { browser: false } }, async (request) => {
    await ctx.agent(request);
    return { available: true, items: ['Usually orders groceries on Sundays'] };
  });
  return Promise.resolve();
};

beforeAll(async () => {
  configureCryptoFromEnv({ HIAB_KEKS: `k1:${generateKey()}`, HIAB_KEK_ACTIVE: 'k1', HIAB_HASH_KEY: generateKey() });
  configureEvidenceFromEnv({ HIAB_SIGNING_KEYS: `s1:${generateSigningKey()}`, HIAB_SIGNING_KEY_ACTIVE: 's1' });
  database = await createTestDb();
  await database.db.insert(merchants).values({ ref: 'freshmart', name: 'FreshMart', category: 'groceries', provider: 'simulator', payeeRef: 'p1' });
  ({ app: api } = await buildApi({ db: database.db, rp: { id: 'localhost', name: 'HIAB', origins: ['http://localhost:3000'] } }));
  await api.listen({ port: 0, host: '127.0.0.1' });
  apiUrl = `http://127.0.0.1:${String((api.server.address() as AddressInfo).port)}`;
});
afterAll(async () => {
  await api.close();
  await database.drop();
});

/** An agent with a token and an active permission. */
async function agentWithToken() {
  const owner = await seedAgent(database);
  const { token } = await withTx(database.db, async (tx) => {
    await grantPermission(tx, owner.personId, {
      agentId: owner.agentId,
      timezone: 'Asia/Kolkata',
      strictMetadata: false,
      perPaymentMax: { value: 500_000, currency: 'INR' },
      periodLimit: { value: 1_000_000, currency: 'INR' },
      period: 'week',
      validFrom: new Date(Date.now() - 60_000).toISOString(),
      validTo: new Date(Date.now() + 86_400_000).toISOString(),
      approvalThreshold: { value: 200_000, currency: 'INR' },
      merchants: { mode: 'any', list: [] },
      categories: { mode: 'any', list: [] },
    });
    return issueAgentToken(tx, owner.personId, owner.agentId);
  });
  return { owner, token };
}

async function connect(token: string, url = apiUrl) {
  const server = createMcpServer({ apiUrl: url, token });
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as CallToolResult;
const data = (result: CallToolResult) => result.structuredContent as Record<string, unknown>;
const refill = { merchant: { ref: 'freshmart', name: 'FreshMart' }, category: 'groceries', amount: { value: 40_000, currency: 'INR' }, purpose: 'Weekly refill' };

describe('MCP tools (specs/api.md, Agent interface)', () => {
  it('offers exactly the five agent tools, and nothing that approves or changes rules', async () => {
    const { token } = await agentWithToken();
    const client = await connect(token);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['cancel_request', 'get_payment_status', 'get_spending_scope', 'recall_context', 'request_payment']);
    expect(tools.find((t) => t.name === 'request_payment')?.inputSchema.required).toEqual(['merchant', 'amount', 'purpose']);
  });

  it('shows the scope, requests, checks and cancels a payment', async () => {
    const { owner, token } = await agentWithToken();
    const client = await connect(token);
    expect(data(await call(client, 'get_spending_scope'))).toMatchObject({ agentId: owner.agentId, stopped: false, permissions: [{ remaining: { value: 1_000_000 } }] });

    const requested = await call(client, 'request_payment', { ...refill, idempotencyKey: 'mcp-test-0001' });
    expect(requested.isError).toBeUndefined();
    expect(data(requested)).toMatchObject({ state: 'AUTHORIZED', idempotencyKey: 'mcp-test-0001' });
    const paymentId = String(data(requested)['paymentId']);
    // A retry with the same key is the same payment.
    expect(data(await call(client, 'request_payment', { ...refill, idempotencyKey: 'mcp-test-0001' }))['paymentId']).toBe(paymentId);

    expect(data(await call(client, 'get_payment_status', { paymentId }))).toMatchObject({ paymentId, state: 'AUTHORIZED' });
    expect(data(await call(client, 'cancel_request', { paymentId }))).toMatchObject({ state: 'CANCELLED', reasons: [{ code: 'CANCELLED_BY_AGENT' }] });
  });

  it('makes a retry key when none is given, and reports approval and denial as answers', async () => {
    const { token } = await agentWithToken();
    const client = await connect(token);
    const pending = data(await call(client, 'request_payment', { ...refill, amount: { value: 300_000, currency: 'INR' } }));
    expect(pending).toMatchObject({ state: 'PENDING_APPROVAL', reasons: [{ code: 'OVER_APPROVAL_THRESHOLD' }] });
    expect(String(pending['idempotencyKey'])).toMatch(/^mcp-[0-9a-f-]{36}$/);
    expect(data(await call(client, 'request_payment', { ...refill, amount: { value: 600_000, currency: 'INR' } }))).toMatchObject({ state: 'DENIED', reasons: [{ code: 'OVER_PAYMENT_LIMIT' }] });
  });

  it('reports errors as tool errors, without crashing', async () => {
    const { owner, token } = await agentWithToken();
    const client = await connect(token);
    const unknown = await call(client, 'get_payment_status', { paymentId: '01900000-0000-7000-8000-000000000000' });
    expect(unknown).toMatchObject({ isError: true, content: [{ type: 'text', text: 'NOT_FOUND: Payment not found' }] });
    const invalid = await call(client, 'get_payment_status', { paymentId: 'nope' });
    expect(invalid.isError).toBe(true);

    await withTx(database.db, (tx) => activateStop(tx, owner.personId));
    expect(data(await call(client, 'request_payment', refill))).toMatchObject({ state: 'DENIED', reasons: [{ code: 'STOPPED' }] });
  });

  it('says the outcome is unknown, with the key to retry, when HIAB cannot be reached', async () => {
    const { token } = await agentWithToken();
    const client = await connect(token, 'http://127.0.0.1:9');
    const failed = await call(client, 'request_payment', { ...refill, idempotencyKey: 'mcp-test-offline' });
    expect(failed.isError).toBe(true);
    expect(JSON.stringify(failed.content)).toContain('retry with idempotencyKey \\"mcp-test-offline\\"');
  });

  it('recalls context through HIAB, and says when memory is not there', async () => {
    const { token } = await agentWithToken();
    const withMemory = await buildApi({ db: database.db, rp: { id: 'localhost', name: 'HIAB', origins: [] }, plugins: [context] });
    await withMemory.app.listen({ port: 0, host: '127.0.0.1' });
    const url = `http://127.0.0.1:${String((withMemory.app.server.address() as AddressInfo).port)}`;
    expect(data(await call(await connect(token, url), 'recall_context', { query: 'groceries' }))).toEqual({ available: true, items: ['Usually orders groceries on Sundays'] });
    expect(data(await call(await connect(token), 'recall_context', { query: 'groceries' }))).toEqual({ available: false, items: [] });
    await withMemory.app.close();
  });

  it('refuses a bad token or an http address that is not local', async () => {
    const client = await connect(`hiab_at_${'x'.repeat(43)}`);
    expect(await call(client, 'get_spending_scope')).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('UNAUTHENTICATED') as unknown }] });
    expect(() => createMcpServer({ apiUrl: 'http://hiab.example', token: `hiab_at_${'x'.repeat(43)}` })).toThrow('https');
    expect(() => createMcpServer({ apiUrl: apiUrl, token: 'secret' })).toThrow('agent token');
  });
});

describe('the stdio entry point (npm run mcp:start)', () => {
  it('serves the tools to a real MCP client', async () => {
    const { token } = await agentWithToken();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['apps/mcp/src/main.ts'],
      env: { ...(process.env as Record<string, string>), HIAB_API_URL: apiUrl, HIAB_AGENT_TOKEN: token },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'stdio-agent', version: '1.0.0' });
    await client.connect(transport);
    try {
      expect(data(await call(client, 'get_spending_scope'))).toMatchObject({ stopped: false });
    } finally {
      await client.close();
    }
  });
});
