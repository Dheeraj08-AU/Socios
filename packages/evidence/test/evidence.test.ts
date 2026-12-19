import { generateKeyPairSync } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createLocalJWKSet, jwtVerify, SignJWT, decodeJwt } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { evidence, merchants, stopStates, transition } from '#db';
import { createTestDb, seedAgent, type TestDatabase } from '#db/testing';
import { configureCryptoFromEnv, generateKey } from '#crypto';
import { listAudit } from '#audit';
import { activateStop, grantPermission, requestPayment } from '#policy';
import type { PaymentIntent } from '#shared';
import {
  configureEvidence,
  configureEvidenceFromEnv,
  evidenceForPayment,
  generateSigningKey,
  publicJwks,
  signingKeysFromEnv,
  verifyEvidence,
  type EvidenceClaims,
} from '../src/index.ts';

let database: TestDatabase;
const signingEnv = { HIAB_SIGNING_KEYS: `s1:${generateSigningKey()}`, HIAB_SIGNING_KEY_ACTIVE: 's1' };
beforeAll(async () => {
  configureCryptoFromEnv({ HIAB_KEKS: `k1:${generateKey()}`, HIAB_KEK_ACTIVE: 'k1', HIAB_HASH_KEY: generateKey() });
  database = await createTestDb();
  await database.db.insert(merchants).values({ ref: 'freshmart', name: 'FreshMart', category: 'groceries', provider: 'simulator', payeeRef: 'p1' });
});
beforeEach(() => {
  configureEvidenceFromEnv(signingEnv);
});
afterAll(async () => {
  await database.drop();
});

let n = 0;
const refill: PaymentIntent = { merchant: { ref: 'freshmart', name: 'FreshMart' }, category: 'groceries', amount: { value: 4_000, currency: 'INR' }, purpose: 'Refill' };

/** An authorized payment and its evidence. */
async function authorized() {
  const owner = await seedAgent(database);
  await database.db.transaction((tx) =>
    grantPermission(tx, owner.personId, {
      agentId: owner.agentId,
      timezone: 'Asia/Kolkata',
      strictMetadata: false,
      perPaymentMax: { value: 100_000, currency: 'INR' },
      validFrom: new Date(Date.now() - 60_000).toISOString(),
      validTo: new Date(Date.now() + 86_400_000).toISOString(),
      approvalThreshold: { value: 50_000, currency: 'INR' },
      merchants: { mode: 'any', list: [] },
      categories: { mode: 'any', list: [] },
    }),
  );
  const decision = await requestPayment(database.db, owner, refill, `evidence-${String(++n).padStart(6, '0')}`);
  expect(decision.state).toBe('AUTHORIZED');
  const issued = await evidenceForPayment(database.db, decision.paymentId);
  if (!issued) throw new Error('no evidence');
  return { owner, paymentId: decision.paymentId, ...issued };
}

describe('issuing (FR-011)', () => {
  it('binds the exact purchase, person, agent, permission version and stop state', async () => {
    const { owner, paymentId, jws, jti } = await authorized();
    const claims = decodeJwt(jws) as unknown as EvidenceClaims;
    expect(claims).toMatchObject({
      jti,
      iss: 'hiab',
      person: owner.personId,
      agent: owner.agentId,
      payment: paymentId,
      merchant: { ref: 'freshmart', name: 'FreshMart', verified: true },
      amount: { value: 4_000, currency: 'INR' },
      permission: { version: 1 },
      decision: 'AUTHORIZED',
      approval: null,
      stop: 0,
    });
    expect(claims.exp - claims.iat).toBe(3_600);
    expect((await listAudit(database.db, owner.personId, { subject: `payment:${paymentId}` })).map((e) => e.action)).toEqual(['payment.decided', 'evidence.issued']);
  });

  it('stores the token encrypted', async () => {
    const { paymentId, jws } = await authorized();
    const [row] = await database.db.select().from(evidence).where(eq(evidence.paymentId, paymentId));
    expect(row?.jwsEnc.includes(Buffer.from(jws.split('.')[1] ?? ''))).toBe(false);
  });

  it('can be checked by anyone with the public keys alone (FR-012)', async () => {
    const { jws, paymentId } = await authorized();
    const jwks = createLocalJWKSet(publicJwks());
    const { payload, protectedHeader } = await jwtVerify(jws, jwks, { algorithms: ['EdDSA'], issuer: 'hiab' });
    expect(protectedHeader).toMatchObject({ alg: 'EdDSA', kid: 's1', typ: 'hiab-evidence+jwt' });
    expect(payload['payment']).toBe(paymentId);
    expect(JSON.stringify(publicJwks())).not.toMatch(/"d":/);
  });
});

describe('verifying (FR-013)', () => {
  it('accepts it once, then refuses the replay', async () => {
    const { jws, paymentId } = await authorized();
    const first = await verifyEvidence(database.db, jws, { consume: true, expected: { paymentId, merchantRef: 'freshmart', amount: { value: 4_000, currency: 'INR' } } });
    expect(first).toMatchObject({ valid: true, claims: { payment: paymentId } });
    expect(await verifyEvidence(database.db, jws, { consume: true })).toEqual({ valid: false, reason: 'replayed' });
  });

  it('checks without using it up unless asked', async () => {
    const { jws } = await authorized();
    expect((await verifyEvidence(database.db, jws)).valid).toBe(true);
    expect((await verifyEvidence(database.db, jws)).valid).toBe(true);
  });

  it('refuses a payment that does not match', async () => {
    const { jws, paymentId } = await authorized();
    expect(await verifyEvidence(database.db, jws, { expected: { amount: { value: 4_001, currency: 'INR' } } })).toEqual({ valid: false, reason: 'mismatch' });
    expect(await verifyEvidence(database.db, jws, { expected: { merchantRef: 'othershop' } })).toEqual({ valid: false, reason: 'mismatch' });
    expect(await verifyEvidence(database.db, jws, { expected: { paymentId: '01900000-0000-7000-8000-000000000000' } })).toEqual({ valid: false, reason: 'mismatch' });
    expect((await verifyEvidence(database.db, jws, { expected: { paymentId } })).valid).toBe(true);
  });

  it('refuses altered, forged and unknown-key tokens', async () => {
    const { jws } = await authorized();
    const [header, body, signature] = jws.split('.');
    const claims = JSON.parse(Buffer.from(body ?? '', 'base64url').toString()) as Record<string, unknown>;
    const richer = Buffer.from(JSON.stringify({ ...claims, amount: { value: 400_000, currency: 'INR' } })).toString('base64url');
    expect(await verifyEvidence(database.db, `${header}.${richer}.${signature}`)).toEqual({ valid: false, reason: 'bad-signature' });

    const impostor = generateKeyPairSync('ed25519').privateKey;
    const forged = await new SignJWT(claims).setProtectedHeader({ alg: 'EdDSA', kid: 's1', typ: 'hiab-evidence+jwt' }).sign(impostor);
    expect(await verifyEvidence(database.db, forged)).toEqual({ valid: false, reason: 'bad-signature' });
    const unknown = await new SignJWT(claims).setProtectedHeader({ alg: 'EdDSA', kid: 'other', typ: 'hiab-evidence+jwt' }).sign(impostor);
    expect(await verifyEvidence(database.db, unknown)).toEqual({ valid: false, reason: 'unknown-key' });

    for (const junk of ['', 'a.b.c', 'not a token', 42, null, `${header}.${body}`]) {
      expect((await verifyEvidence(database.db, junk)).valid).toBe(false);
    }
  });

  it('refuses a validly signed token HIAB did not store', async () => {
    const { jws } = await authorized();
    const claims = decodeJwt(jws);
    const key = signingKeysFromEnv(signingEnv).privateKeys.get('s1');
    if (!key) throw new Error('no key');
    const copy = await new SignJWT({ ...claims, iat: (claims.iat ?? 0) + 1 }).setProtectedHeader({ alg: 'EdDSA', kid: 's1', typ: 'hiab-evidence+jwt' }).sign(key);
    expect(await verifyEvidence(database.db, copy)).toEqual({ valid: false, reason: 'not-issued' });
  });

  it('refuses it after a stop, even if the stop was lifted', async () => {
    const a = await authorized();
    await database.db.transaction((tx) => activateStop(tx, a.owner.personId));
    expect(await verifyEvidence(database.db, a.jws)).toEqual({ valid: false, reason: 'revoked' });

    const b = await authorized();
    // A stop and release that somehow left the evidence unrevoked is still caught by the version.
    await database.db.update(stopStates).set({ version: 9 }).where(eq(stopStates.agentId, b.owner.agentId));
    expect(await verifyEvidence(database.db, b.jws)).toEqual({ valid: false, reason: 'stopped' });
  });

  it('refuses it once expired, and once the payment is final', async () => {
    const expired = await authorized();
    await database.db.update(evidence).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(evidence.jti, expired.jti));
    expect(await verifyEvidence(database.db, expired.jws)).toEqual({ valid: false, reason: 'expired' });

    const done = await authorized();
    await database.db.transaction(async (tx) => {
      await transition(tx, done.paymentId, 'AUTHORIZED', 'SUBMITTING', { source: 'worker' });
      await transition(tx, done.paymentId, 'SUBMITTING', 'SUCCEEDED', { source: 'worker' });
    });
    expect(await verifyEvidence(database.db, done.jws)).toEqual({ valid: false, reason: 'mismatch' });
  });
});

describe('signing keys', () => {
  it('keeps verifying old evidence after rotation, until the old key is removed', async () => {
    const { jws } = await authorized();
    const s2 = generateSigningKey();
    configureEvidenceFromEnv({ HIAB_SIGNING_KEYS: `${signingEnv.HIAB_SIGNING_KEYS},s2:${s2}`, HIAB_SIGNING_KEY_ACTIVE: 's2' });
    expect((await verifyEvidence(database.db, jws)).valid).toBe(true);
    const fresh = await authorized();
    expect(decodeJwt(fresh.jws)).toBeTruthy();
    expect(publicJwks().keys.map((k) => k.kid)).toEqual(['s1', 's2']);

    configureEvidenceFromEnv({ HIAB_SIGNING_KEYS: `s2:${s2}`, HIAB_SIGNING_KEY_ACTIVE: 's2' });
    expect(await verifyEvidence(database.db, jws)).toEqual({ valid: false, reason: 'unknown-key' });
    expect((await verifyEvidence(database.db, fresh.jws)).valid).toBe(true);
  });

  it('refuses bad settings without printing key material', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    const cases: [Record<string, string>, string][] = [
      [{}, 'HIAB_SIGNING_KEYS is not set'],
      [{ HIAB_SIGNING_KEYS: 'a:abc' }, 'HIAB_SIGNING_KEY_ACTIVE is not set'],
      [{ HIAB_SIGNING_KEYS: 'a:notakey', HIAB_SIGNING_KEY_ACTIVE: 'a' }, 'not a base64 PKCS#8'],
      [{ HIAB_SIGNING_KEYS: `a:${rsa}`, HIAB_SIGNING_KEY_ACTIVE: 'a' }, 'not an Ed25519 key'],
      [{ HIAB_SIGNING_KEYS: `a:${generateSigningKey()}`, HIAB_SIGNING_KEY_ACTIVE: 'b' }, 'not one of'],
      [{ HIAB_SIGNING_KEYS: `a:${generateSigningKey()},a:${generateSigningKey()}`, HIAB_SIGNING_KEY_ACTIVE: 'a' }, 'twice'],
    ];
    for (const [env, message] of cases) {
      let thrown: unknown;
      try {
        signingKeysFromEnv(env);
      } catch (error) {
        thrown = error;
      }
      expect(String(thrown)).toContain(message);
      for (const value of Object.values(env)) {
        const secret = value.split(':')[1];
        if (secret && secret.length > 20) expect(String(thrown)).not.toContain(secret);
      }
    }
    expect(() => { configureEvidence({ active: 'x', privateKeys: new Map() }); }).toThrow('active signing key');
  });
});
