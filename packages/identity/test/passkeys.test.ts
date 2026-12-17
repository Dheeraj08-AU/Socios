import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTx, type Tx } from '#db';
import { createTestDb, type TestDatabase } from '#db/testing';
import { configureCryptoFromEnv, generateKey, hashCanonical } from '#crypto';
import { listAudit } from '#audit';
import { HiabError } from '#shared';
import {
  beginConfirmation,
  beginLogin,
  beginRegistration,
  closeAccount,
  finishLogin,
  finishRegistration,
  getPerson,
  relyingPartyFromEnv,
  verifyConfirmation,
  type RelyingParty,
} from '../src/index.ts';
import { SoftAuthenticator } from './authenticator.ts';

const rp: RelyingParty = { id: 'localhost', name: 'HIAB', origins: ['http://localhost:3000'] };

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

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'succeeded';
  } catch (error) {
    if (error instanceof HiabError) return error.code;
    throw error;
  }
}

/** Creates an account with a new software passkey. */
async function signUp() {
  const key = new SoftAuthenticator({ rpId: 'localhost', origin: 'http://localhost:3000' });
  const details = { email: `user${++counter}@example.com`, displayName: 'Ravi' };
  const options = await tx((t) => beginRegistration(t, rp, details));
  const { personId } = await tx((t) => finishRegistration(t, rp, { ...details, response: key.register(options) }));
  return { key, personId, details };
}

async function login(key: SoftAuthenticator, overrides?: Parameters<SoftAuthenticator['assert']>[1]) {
  const options = await tx((t) => beginLogin(t, rp));
  const response = key.assert(options, overrides);
  return { response, result: tx((t) => finishLogin(t, rp, response)) };
}

describe('registration', () => {
  it('creates the account with its passkey', async () => {
    const { personId, details } = await signUp();
    expect(await getPerson(database.db, personId)).toMatchObject({ email: details.email, displayName: 'Ravi' });
    expect((await listAudit(database.db, personId)).map((e) => e.action)).toEqual(['account.created', 'account.passkey_added']);
  });

  it('asks for a resident key with user verification', async () => {
    const options = await tx((t) => beginRegistration(t, rp, { email: 'opts@example.com', displayName: 'X' }));
    expect(options.rp).toEqual({ id: 'localhost', name: 'HIAB' });
    expect(options.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' });
    expect(options.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('refuses an answer sent with different details than were started', async () => {
    const key = new SoftAuthenticator({ rpId: 'localhost', origin: 'http://localhost:3000' });
    const options = await tx((t) => beginRegistration(t, rp, { email: 'a1@example.com', displayName: 'A' }));
    const response = key.register(options);
    expect(await codeOf(tx((t) => finishRegistration(t, rp, { email: 'b1@example.com', displayName: 'A', response })))).toBe('UNAUTHENTICATED');
  });

  it.each([
    ['another site', { origin: 'https://evil.example' }],
    ['another relying party', { rpId: 'evil.example' }],
    ['no user verification', { flags: 0x41 }],
  ])('refuses a passkey made for %s', async (_case, overrides) => {
    const key = new SoftAuthenticator({ rpId: 'localhost', origin: 'http://localhost:3000' });
    const details = { email: `bad${++counter}@example.com`, displayName: 'X' };
    const options = await tx((t) => beginRegistration(t, rp, details));
    const response = key.register(options, overrides);
    expect(await codeOf(tx((t) => finishRegistration(t, rp, { ...details, response })))).toBe('UNAUTHENTICATED');
  });
});

describe('sign-in', () => {
  it('signs in with the passkey and records it', async () => {
    const { key, personId } = await signUp();
    const { result } = await login(key);
    await expect(result).resolves.toEqual({ personId });
    expect((await listAudit(database.db, personId)).at(-1)?.action).toBe('account.signed_in');
  });

  it('refuses a replayed answer', async () => {
    const { key } = await signUp();
    const { response, result } = await login(key);
    await result;
    expect(await codeOf(tx((t) => finishLogin(t, rp, response)))).toBe('UNAUTHENTICATED');
  });

  it.each([
    ['from another site', { origin: 'https://evil.example' }],
    ['for another relying party', { rpId: 'evil.example' }],
    ['without user verification', { flags: 0x01 }],
  ])('refuses an answer %s', async (_case, overrides) => {
    const { key } = await signUp();
    expect(await codeOf((await login(key, overrides)).result)).toBe('UNAUTHENTICATED');
  });

  it('refuses a forged signature, an unknown passkey and a challenge it did not issue', async () => {
    const { key } = await signUp();
    const options = await tx((t) => beginLogin(t, rp));
    const response = key.assert(options);
    const forged = { ...response, response: { ...response.response, signature: Buffer.alloc(70, 1).toString('base64url') } };
    expect(await codeOf(tx((t) => finishLogin(t, rp, forged)))).toBe('UNAUTHENTICATED');

    const stranger = new SoftAuthenticator({ rpId: 'localhost', origin: 'http://localhost:3000' });
    expect(await codeOf((await login(stranger)).result)).toBe('UNAUTHENTICATED');

    const invented = key.assert({ challenge: Buffer.alloc(32, 9).toString('base64url') });
    expect(await codeOf(tx((t) => finishLogin(t, rp, invented)))).toBe('UNAUTHENTICATED');
    expect(await codeOf(tx((t) => finishLogin(t, rp, {} as never)))).toBe('UNAUTHENTICATED');
  });

  it('refuses an expired challenge', async () => {
    const { key } = await signUp();
    const options = await tx((t) => beginLogin(t, rp));
    await database.pool.query(
      "UPDATE passkey_challenges SET created_at = now() - interval '1 hour', expires_at = now() - interval '1 minute' WHERE challenge = $1",
      [options.challenge],
    );
    expect(await codeOf(tx((t) => finishLogin(t, rp, key.assert(options))))).toBe('UNAUTHENTICATED');
  });

  it('refuses a closed account', async () => {
    const { key, personId } = await signUp();
    await tx((t) => closeAccount(t, personId));
    expect(await codeOf((await login(key)).result)).toBe('UNAUTHENTICATED');
  });
});

describe('confirming an action', () => {
  it('accepts a fresh answer for the same person, purpose and content, once', async () => {
    const { key, personId } = await signUp();
    const binding = hashCanonical({ amount: 4000000 });
    const options = await tx((t) => beginConfirmation(t, rp, { personId, purpose: 'approval', binding }));
    expect(options.allowCredentials?.map((c) => c.id)).toEqual([key.id]);
    const response = key.assert(options);
    await tx((t) => verifyConfirmation(t, rp, { personId, purpose: 'approval', binding, response }));
    expect(await codeOf(tx((t) => verifyConfirmation(t, rp, { personId, purpose: 'approval', binding, response })))).toBe('UNAUTHENTICATED');
  });

  it('refuses an answer used for another purpose, other content or another person', async () => {
    const { key, personId } = await signUp();
    const other = await signUp();
    const binding = hashCanonical({ amount: 1 });

    const forPurpose = key.assert(await tx((t) => beginConfirmation(t, rp, { personId, purpose: 'stop.release' })));
    expect(await codeOf(tx((t) => verifyConfirmation(t, rp, { personId, purpose: 'account.close', response: forPurpose })))).toBe('UNAUTHENTICATED');

    const forContent = key.assert(await tx((t) => beginConfirmation(t, rp, { personId, purpose: 'approval', binding })));
    const changed = hashCanonical({ amount: 2 });
    expect(await codeOf(tx((t) => verifyConfirmation(t, rp, { personId, purpose: 'approval', binding: changed, response: forContent })))).toBe('UNAUTHENTICATED');

    const mine = await tx((t) => beginConfirmation(t, rp, { personId, purpose: 'agent.token' }));
    const theirs = other.key.assert(mine);
    expect(await codeOf(tx((t) => verifyConfirmation(t, rp, { personId, purpose: 'agent.token', response: theirs })))).toBe('UNAUTHENTICATED');
    expect(await codeOf(tx((t) => verifyConfirmation(t, rp, { personId: other.personId, purpose: 'agent.token', response: theirs })))).toBe('UNAUTHENTICATED');
  });

  it('does not accept a sign-in answer as a confirmation', async () => {
    const { key, personId } = await signUp();
    const response = key.assert(await tx((t) => beginLogin(t, rp)));
    expect(await codeOf(tx((t) => verifyConfirmation(t, rp, { personId, purpose: 'stop.release', response })))).toBe('UNAUTHENTICATED');
  });
});

describe('relying party settings', () => {
  it('reads them from the environment and refuses unsafe ones', () => {
    expect(relyingPartyFromEnv({ HIAB_RP_ID: 'localhost', HIAB_RP_ORIGINS: 'http://localhost:3000' })).toEqual(rp);
    expect(() => relyingPartyFromEnv({ HIAB_RP_ORIGINS: 'https://a.example' })).toThrow('HIAB_RP_ID');
    expect(() => relyingPartyFromEnv({ HIAB_RP_ID: 'a.example' })).toThrow('HIAB_RP_ORIGINS');
    expect(() => relyingPartyFromEnv({ HIAB_RP_ID: 'a.example', HIAB_RP_ORIGINS: 'http://a.example' })).toThrow('https');
    expect(() => relyingPartyFromEnv({ HIAB_RP_ID: 'a.example', HIAB_RP_ORIGINS: 'https://a.example/app' })).toThrow('bare origins');
  });
});
