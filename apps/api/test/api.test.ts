import { createLocalJWKSet, jwtVerify } from 'jose';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { merchants } from '#db';
import { createTestDb, type TestDatabase } from '#db/testing';
import { configureCryptoFromEnv, generateKey } from '#crypto';
import { configureEvidenceFromEnv, evidenceForPayment, generateSigningKey } from '#evidence';
import type { RelyingParty } from '#identity';
import { SoftAuthenticator } from '#identity/testing';
import type { AgentView, ApprovalView, MeView, Page, PaymentDecisionView, PaymentView, PermissionView, StopView } from '#shared';
import { buildApi, RateLimiter, type HiabPlugin } from '../src/index.ts';

const ORIGIN = 'http://localhost:3000';
const rp: RelyingParty = { id: 'localhost', name: 'HIAB', origins: [ORIGIN] };
let database: TestDatabase;
let app: FastifyInstance;

const plugin: HiabPlugin = (scope, context) => {
  scope.get('/upcoming', async (request) => ({ personId: (await context.session(request)).personId }));
  scope.post('/webhooks/test', { config: { browser: false } }, () => Promise.resolve({ received: true }));
  return Promise.resolve();
};

beforeAll(async () => {
  configureCryptoFromEnv({ HIAB_KEKS: `k1:${generateKey()}`, HIAB_KEK_ACTIVE: 'k1', HIAB_HASH_KEY: generateKey() });
  configureEvidenceFromEnv({ HIAB_SIGNING_KEYS: `s1:${generateSigningKey()}`, HIAB_SIGNING_KEY_ACTIVE: 's1' });
  database = await createTestDb();
  await database.db.insert(merchants).values([
    { ref: 'freshmart', name: 'FreshMart', category: 'groceries', provider: 'simulator', payeeRef: 'p1' },
    { ref: 'skyair', name: 'SkyAir', category: 'travel', provider: 'simulator', payeeRef: 'p2' },
  ]);
  // One address sends every test request, so the per-address limits are raised here and tested separately.
  ({ app } = await buildApi({ db: database.db, rp, plugins: [plugin], limits: { signIn: [10_000, 60_000], perIp: [100_000, 60_000] } }));
});
afterAll(async () => {
  await app.close();
  await database.drop();
});

type Json = Record<string, unknown>;
// The type argument only names what the test expects the body to be.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
const json = <T = Json>(response: LightMyRequestResponse): T => response.json();

/** A person in a browser: a passkey, a session cookie, and requests from the web app's origin. */
class Browser {
  readonly key = new SoftAuthenticator({ rpId: 'localhost', origin: ORIGIN });
  cookie = '';

  async send(method: InjectOptions['method'], url: string, payload?: unknown, headers: Record<string, string> = {}) {
    const response = await app.inject({
      method,
      url: `/v1${url}`,
      headers: { origin: ORIGIN, ...(this.cookie && { cookie: this.cookie }), ...headers },
      ...(payload !== undefined && { payload: payload as Json }),
    });
    const set = response.cookies.find((c) => c.name === 'hiab_session');
    if (set) this.cookie = set.value ? `hiab_session=${set.value}` : '';
    return response;
  }

  async signUp(email: string): Promise<MeView> {
    const options = json(await this.send('POST', '/auth/register/options', { email, displayName: 'Meera' }));
    const response = await this.send('POST', '/auth/register', { email, displayName: 'Meera', response: this.key.register(options as never) });
    expect(response.statusCode).toBe(201);
    return json<MeView>(response);
  }

  /** Asks for a confirmation and answers it with this browser's passkey. */
  async confirmed(purpose: string, target: string | null, body: Json = {}) {
    const options = json<{ challenge: string }>(await this.send('POST', '/auth/confirm/options', { purpose, target, body }));
    return { ...body, assertion: this.key.assert({ challenge: options.challenge }) };
  }
}

let emails = 0;
const nextEmail = () => `person${++emails}@example.com`;

function grant(agentId: string): Json {
  return {
    agentId,
    timezone: 'Asia/Kolkata',
    strictMetadata: false,
    perPaymentMax: { value: 5_000_000, currency: 'INR' },
    periodLimit: { value: 10_000_000, currency: 'INR' },
    period: 'month',
    validFrom: new Date(Date.now() - 60_000).toISOString(),
    validTo: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    approvalThreshold: { value: 1_000_000, currency: 'INR' },
    merchants: { mode: 'any', list: [] },
    categories: { mode: 'any', list: [] },
  };
}

/** A signed-up person with an agent, its token and an active permission. */
async function ready() {
  const browser = new Browser();
  await browser.signUp(nextEmail());
  const agent = json<AgentView>(await browser.send('POST', '/agents', { name: 'Shopping bot' }));
  const tokenResponse = await browser.send('POST', `/agents/${agent.id}/token`, await browser.confirmed('agent.token', agent.id));
  expect(tokenResponse.statusCode).toBe(200);
  const { token } = json<{ token: string }>(tokenResponse);
  const permissionResponse = await browser.send('POST', '/permissions', await browser.confirmed('permission.grant', null, grant(agent.id)));
  expect(permissionResponse.statusCode).toBe(201);
  const agentCall = (method: InjectOptions['method'], url: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: `/v1${url}`, headers: { authorization: `Bearer ${token}`, ...headers }, ...(payload !== undefined && { payload: payload as Json }) });
  return { browser, agent, token, permission: json<PermissionView>(permissionResponse), agentCall };
}

let keys = 0;
const intent = (value: number, merchant = 'freshmart') => ({
  merchant: { ref: merchant, name: merchant === 'freshmart' ? 'FreshMart' : 'SkyAir' },
  category: merchant === 'freshmart' ? 'groceries' : 'travel',
  amount: { value, currency: 'INR' },
  purpose: 'Weekly order',
});
const idempotency = () => ({ 'idempotency-key': `api-test-${String(++keys).padStart(6, '0')}` });

describe('sign-in (B: sign-in-form.tsx)', () => {
  it('registers, signs in again with the passkey, and signs out', async () => {
    const browser = new Browser();
    const email = nextEmail();
    const me = await browser.signUp(email);
    expect(me).toEqual({ id: me.id, email, displayName: 'Meera', memoryEnabled: false });
    expect(json(await browser.send('GET', '/me'))).toEqual(me);

    const signedUp = await app.inject({ method: 'POST', url: '/v1/auth/logout', headers: { origin: ORIGIN, cookie: browser.cookie } });
    expect(signedUp.statusCode).toBe(204);
    const old = browser.cookie;
    browser.cookie = '';
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: { cookie: old } })).statusCode).toBe(401);

    const options = json<{ challenge: string }>(await browser.send('POST', '/auth/login/options'));
    const login = await browser.send('POST', '/auth/login', { response: browser.key.assert({ challenge: options.challenge }) });
    expect(login.statusCode).toBe(200);
    expect(json(login)).toEqual(me);
    const cookie = login.cookies.find((c) => c.name === 'hiab_session');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });
  });

  it('uses a __Host- Secure cookie when the site is https', async () => {
    const secure = await buildApi({ db: database.db, rp: { ...rp, origins: ['https://hiab.example'] } });
    const browser = new SoftAuthenticator({ rpId: 'localhost', origin: 'https://hiab.example' });
    const headers = { origin: 'https://hiab.example' };
    const email = nextEmail();
    const options = (await secure.app.inject({ method: 'POST', url: '/v1/auth/register/options', headers, payload: { email, displayName: 'A' } })).json<Json>();
    const response = await secure.app.inject({ method: 'POST', url: '/v1/auth/register', headers, payload: { email, displayName: 'A', response: browser.register(options as never) } });
    expect(response.cookies[0]).toMatchObject({ name: '__Host-hiab_session', secure: true, httpOnly: true, sameSite: 'Strict' });
    await secure.app.close();
  });

  it('turns memory on and off', async () => {
    const browser = new Browser();
    await browser.signUp(nextEmail());
    expect(json(await browser.send('PATCH', '/me', { memoryEnabled: true }))).toMatchObject({ memoryEnabled: true });
    expect((await browser.send('PATCH', '/me', { memoryEnabled: 'yes' })).statusCode).toBe(400);
  });
});

describe('browser protections', () => {
  it('refuses state changes from another origin or without one', async () => {
    const browser = new Browser();
    await browser.signUp(nextEmail());
    expect((await browser.send('POST', '/stop', undefined, { origin: 'https://evil.example' })).statusCode).toBe(403);
    const noOrigin = await app.inject({ method: 'POST', url: '/v1/stop', headers: { cookie: browser.cookie } });
    expect(json(noOrigin)).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(json<StopView>(await browser.send('GET', '/stop')).stopped).toBe(false);
  });

  it('answers every error in one format with a request ID, and sets safe headers', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/permissions' });
    expect(response.statusCode).toBe(401);
    const body = json<{ error: { code: string; message: string; requestId: string } }>(response);
    expect(body.error).toMatchObject({ code: 'UNAUTHENTICATED', message: 'Sign in again' });
    expect(body.error.requestId).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(response.headers['x-request-id']).toBe(body.error.requestId);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(json(await app.inject({ method: 'GET', url: '/v1/nothing-here' }))).toMatchObject({ error: { code: 'NOT_FOUND' } });
    const bad = await app.inject({ method: 'POST', url: '/v1/verify', headers: { 'content-type': 'application/json' }, payload: '{not json' });
    expect(json(bad)).toMatchObject({ error: { code: 'INVALID_INPUT' } });
    const huge = await app.inject({ method: 'POST', url: '/v1/verify', payload: { token: 'x'.repeat(70_000) } });
    expect(huge.statusCode).toBe(400);
  });

  it('limits repeated sign-in attempts', async () => {
    const limited = await buildApi({ db: database.db, rp, limiter: new RateLimiter() });
    const statuses = [];
    for (let i = 0; i < 32; i++) {
      statuses.push((await limited.app.inject({ method: 'POST', url: '/v1/auth/login/options', headers: { origin: ORIGIN } })).statusCode);
    }
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(30)).toEqual([429, 429]);
    await limited.app.close();
  });
});

describe('fresh passkey for risky actions', () => {
  it('needs an answer bound to exactly this action and content', async () => {
    const browser = new Browser();
    await browser.signUp(nextEmail());
    const agent = json<AgentView>(await browser.send('POST', '/agents', { name: 'Bot' }));
    const body = grant(agent.id);

    expect(json(await browser.send('POST', '/permissions', body))).toMatchObject({ error: { code: 'UNAUTHENTICATED', message: 'Confirm this with your passkey' } });
    // An answer for different content (a bigger limit) does not count.
    const confirmed = await browser.confirmed('permission.grant', null, body);
    const bigger = { ...confirmed, perPaymentMax: { value: 9_000_000, currency: 'INR' } };
    expect((await browser.send('POST', '/permissions', bigger)).statusCode).toBe(401);
    // Nor an answer for another action.
    const forToken = await browser.confirmed('agent.token', agent.id);
    expect((await browser.send('POST', '/permissions', { ...body, assertion: forToken.assertion })).statusCode).toBe(401);
    // A fresh, matching answer works once.
    const fresh = await browser.confirmed('permission.grant', null, body);
    expect((await browser.send('POST', '/permissions', fresh)).statusCode).toBe(201);
    expect((await browser.send('POST', '/permissions', fresh)).statusCode).toBe(401);
  });

  it("will not confirm with another person's session", async () => {
    const owner = new Browser();
    await owner.signUp(nextEmail());
    const other = new Browser();
    await other.signUp(nextEmail());
    const agent = json<AgentView>(await owner.send('POST', '/agents', { name: 'Bot' }));
    const confirmed = await owner.confirmed('agent.token', agent.id);
    expect((await other.send('POST', `/agents/${agent.id}/token`, confirmed)).statusCode).toBe(401);
  });
});

describe('end to end: agent request, approval, evidence, stop', () => {
  it('lets the agent spend within its permission and shows the person the history', async () => {
    const { browser, agentCall, permission, agent } = await ready();
    const scope = (await agentCall('GET', '/agent/scope')).json<Json>();
    expect(scope).toMatchObject({ agentId: agent.id, name: 'Shopping bot', stopped: false, permissions: [{ id: permission.id }] });

    const headers = idempotency();
    const first = await agentCall('POST', '/agent/payments', intent(400_000), headers);
    expect(first.json<PaymentDecisionView>()).toMatchObject({ state: 'AUTHORIZED', reasons: [{ code: 'WITHIN_POLICY' }] });
    const again = await agentCall('POST', '/agent/payments', intent(400_000), headers);
    expect(again.json<PaymentDecisionView>().paymentId).toBe(first.json<PaymentDecisionView>().paymentId);
    expect((await agentCall('POST', '/agent/payments', intent(500_000), headers)).json()).toMatchObject({ error: { code: 'IDEMPOTENCY_CONFLICT' } });
    expect((await agentCall('POST', '/agent/payments', intent(400_000))).statusCode).toBe(400);

    const { paymentId } = first.json<PaymentDecisionView>();
    expect((await agentCall('GET', `/agent/payments/${paymentId}`)).json()).toMatchObject({ paymentId, state: 'AUTHORIZED' });
    const history = json<Page<PaymentView>>(await browser.send('GET', '/payments'));
    expect(history.items.map((p) => p.id)).toEqual([paymentId]);
    expect(json(await browser.send('GET', `/payments/${paymentId}`))).toMatchObject({ id: paymentId, agentName: 'Shopping bot', approval: 'auto' });
    expect(json<PermissionView>(await browser.send('GET', `/permissions/${permission.id}`)).remaining).toEqual({ value: 9_600_000, currency: 'INR' });

    // The evidence checks out with the public keys and with /verify, once.
    const evidence = await evidenceForPayment(database.db, paymentId);
    const jwks = (await app.inject({ method: 'GET', url: '/.well-known/jwks.json' })).json<{ keys: never[] }>();
    await expect(jwtVerify(evidence?.jws ?? '', createLocalJWKSet(jwks))).resolves.toBeTruthy();
    const verify = (consume: boolean) => app.inject({ method: 'POST', url: '/v1/verify', payload: { token: evidence?.jws, consume, expected: { paymentId, amount: { value: 400_000, currency: 'INR' } } } });
    expect((await verify(true)).json()).toMatchObject({ valid: true });
    expect((await verify(true)).json()).toEqual({ valid: false, reason: 'replayed' });
  });

  it('lets the agent cancel its own unsent request, and nobody else’s', async () => {
    const { agentCall } = await ready();
    const other = await ready();
    const { paymentId } = (await agentCall('POST', '/agent/payments', intent(100_000), idempotency())).json<PaymentDecisionView>();
    expect((await other.agentCall('POST', `/agent/payments/${paymentId}/cancel`)).statusCode).toBe(404);
    expect((await other.agentCall('GET', `/agent/payments/${paymentId}`)).statusCode).toBe(404);
    expect((await agentCall('POST', `/agent/payments/${paymentId}/cancel`)).json()).toMatchObject({ state: 'CANCELLED', reasons: [{ code: 'CANCELLED_BY_AGENT' }] });
    expect((await agentCall('POST', `/agent/payments/${paymentId}/cancel`)).json()).toMatchObject({ state: 'CANCELLED' });
  });

  it('refuses agents without a valid token, and agents cannot use person routes', async () => {
    const { token } = await ready();
    expect((await app.inject({ method: 'GET', url: '/v1/agent/scope' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/agent/scope', headers: { authorization: 'Bearer hiab_at_wrong' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/permissions', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/stop/release', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(403);
  });

  it('asks the person, who approves with the passkey; reject cancels', async () => {
    const { browser, agentCall } = await ready();
    const pending = (await agentCall('POST', '/agent/payments', intent(4_000_000, 'skyair'), idempotency())).json<PaymentDecisionView>();
    expect(pending).toMatchObject({ state: 'PENDING_APPROVAL', reasons: [{ code: 'OVER_APPROVAL_THRESHOLD' }] });
    expect(pending.approvalExpiresAt).toMatch(/Z$/);

    const [approval] = json<Page<ApprovalView>>(await browser.send('GET', '/approvals')).items;
    if (!approval) throw new Error('no approval');
    const options = json<{ challenge: string }>(await browser.send('POST', `/approvals/${approval.id}/options`));
    expect(options.challenge).toBe(approval.challenge);
    expect((await browser.send('POST', `/approvals/${approval.id}`, { decision: 'approve' })).statusCode).toBe(400);
    const approved = await browser.send('POST', `/approvals/${approval.id}`, { decision: 'approve', assertion: browser.key.assert({ challenge: approval.challenge }) });
    expect(json(approved)).toMatchObject({ id: pending.paymentId, state: 'AUTHORIZED', approval: 'approved' });
    expect((await agentCall('GET', `/agent/payments/${pending.paymentId}`)).json()).toMatchObject({ state: 'AUTHORIZED' });

    const second = (await agentCall('POST', '/agent/payments', intent(3_000_000, 'skyair'), idempotency())).json<PaymentDecisionView>();
    const next = json<Page<ApprovalView>>(await browser.send('GET', '/approvals')).items[0];
    expect(json(await browser.send('POST', `/approvals/${next?.id ?? ''}`, { decision: 'reject' }))).toMatchObject({ id: second.paymentId, state: 'CANCELLED', approval: 'rejected' });
  });

  it('stops with one tap, and lifting the stop needs the passkey', async () => {
    const { browser, agentCall, agent } = await ready();
    const before = (await agentCall('POST', '/agent/payments', intent(100_000), idempotency())).json<PaymentDecisionView>();
    const stopped = await app.inject({ method: 'POST', url: '/v1/stop', headers: { origin: ORIGIN, cookie: browser.cookie } });
    expect(stopped.statusCode).toBe(200);
    expect(json<StopView>(stopped)).toMatchObject({ stopped: true, inFlight: [], recurring: [] });
    expect((await agentCall('GET', `/agent/payments/${before.paymentId}`)).json()).toMatchObject({ state: 'CANCELLED', reasons: [{ code: 'STOPPED' }] });
    expect((await agentCall('POST', '/agent/payments', intent(100_000), idempotency())).json()).toMatchObject({ state: 'DENIED', reasons: [{ code: 'STOPPED' }] });
    expect((await agentCall('GET', '/agent/scope')).json()).toMatchObject({ stopped: true });

    expect((await browser.send('POST', '/stop/release')).statusCode).toBe(401);
    const released = await browser.send('POST', '/stop/release', await browser.confirmed('stop.release', null));
    expect(json(released)).toMatchObject({ stopped: false });
    expect((await agentCall('POST', '/agent/payments', intent(100_000), idempotency())).json()).toMatchObject({ state: 'AUTHORIZED' });

    // One agent only.
    expect(json(await browser.send('POST', '/stop', { agentId: agent.id }))).toMatchObject({ stopped: true, agentId: agent.id });
    expect(json(await browser.send('GET', '/stop'))).toMatchObject({ stopped: false });
    expect(json(await browser.send('GET', `/stop?agentId=${agent.id}`))).toMatchObject({ stopped: true });
  });

  it('changes and revokes permissions', async () => {
    const { browser, permission, agent, agentCall } = await ready();
    const change = { ...grant(agent.id), perPaymentMax: { value: 200_000, currency: 'INR' } };
    const changed = await browser.send('POST', `/permissions/${permission.id}/versions`, await browser.confirmed('permission.change', permission.id, change));
    expect(json(changed)).toMatchObject({ id: permission.id, version: 2, perPaymentMax: { value: 200_000 } });
    expect((await agentCall('POST', '/agent/payments', intent(300_000), idempotency())).json()).toMatchObject({ state: 'DENIED', reasons: [{ code: 'OVER_PAYMENT_LIMIT' }] });

    const revoked = await browser.send('POST', `/permissions/${permission.id}/revoke`);
    expect(json(revoked)).toMatchObject({ permission: { id: permission.id, status: 'revoked' }, agent: { id: agent.id }, outstanding: [] });
    expect(json<Page<PermissionView>>(await browser.send('GET', '/permissions?status=revoked')).items.map((p) => p.id)).toEqual([permission.id]);
    expect((await browser.send('GET', '/permissions?status=bogus')).statusCode).toBe(400);
  });

  it('keeps each person to their own records', async () => {
    const a = await ready();
    const b = await ready();
    const { paymentId } = (await a.agentCall('POST', '/agent/payments', intent(100_000), idempotency())).json<PaymentDecisionView>();
    expect((await b.browser.send('GET', `/payments/${paymentId}`)).statusCode).toBe(404);
    expect((await b.browser.send('GET', `/permissions/${a.permission.id}`)).statusCode).toBe(404);
    expect((await b.browser.send('POST', `/permissions/${a.permission.id}/revoke`)).statusCode).toBe(404);
    expect((await b.browser.send('POST', '/stop', { agentId: a.agent.id })).statusCode).toBe(404);
    expect(json<Page<AgentView>>(await b.browser.send('GET', '/agents')).items.map((x) => x.id)).toEqual([b.agent.id]);
  });

  it('disables an agent and closes an account', async () => {
    const { browser, agent, agentCall } = await ready();
    const disabled = await browser.send('POST', `/agents/${agent.id}/disable`);
    expect(json(disabled)).toMatchObject({ id: agent.id, status: 'disabled', hasActiveToken: false });
    expect((await agentCall('GET', '/agent/scope')).statusCode).toBe(401);

    expect((await browser.send('DELETE', '/me', {})).statusCode).toBe(401);
    const closed = await browser.send('DELETE', '/me', await browser.confirmed('account.close', null));
    expect(closed.statusCode).toBe(204);
    expect((await browser.send('GET', '/me')).statusCode).toBe(401);
  });
});

describe('catalogue, public routes and plugins', () => {
  it('searches merchants and lists categories', async () => {
    const browser = new Browser();
    await browser.signUp(nextEmail());
    expect(json(await browser.send('GET', '/merchants?q=fresh'))).toEqual({ items: [{ ref: 'freshmart', name: 'FreshMart', category: 'groceries', verified: true }], nextCursor: null });
    expect(json<{ items: string[] }>(await browser.send('GET', '/categories')).items).toContain('groceries');
  });

  it('accepts CSP reports and serves health', async () => {
    const report = await app.inject({ method: 'POST', url: '/v1/csp-reports', headers: { 'content-type': 'application/reports+json' }, payload: '[{"type":"csp-violation"}]' });
    expect(report.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/v1/health' })).json()).toEqual({ ok: true });
    const jwks = await app.inject({ method: 'GET', url: '/.well-known/jwks.json' });
    expect(jwks.headers['cache-control']).toBe('public, max-age=300');
  });

  it("registers C's plugins with the same sign-in and protections", async () => {
    const browser = new Browser();
    const me = await browser.signUp(nextEmail());
    expect(json(await browser.send('GET', '/upcoming'))).toEqual({ personId: me.id });
    expect((await app.inject({ method: 'GET', url: '/v1/upcoming' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/webhooks/test', payload: {} })).json()).toEqual({ received: true });
  });
});
