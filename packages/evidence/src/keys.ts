// Ed25519 signing keys for evidence (PLACEHOLDERS.md D-08, P-09). Separate from the encryption keys.
import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';

type Env = Readonly<Record<string, string | undefined>>;

export class EvidenceConfigError extends Error {
  override readonly name = 'EvidenceConfigError';
}

const KID = /^[A-Za-z0-9._-]{1,64}$/;

export type SigningKeys = {
  active: string;
  /** Every key that may still have signed live evidence, by key ID. Retired keys only verify. */
  privateKeys: ReadonlyMap<string, KeyObject>;
  publicKeys: ReadonlyMap<string, KeyObject>;
};

/** A new Ed25519 private key as base64 PKCS#8, for `.env`. */
export function generateSigningKey(): string {
  return generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
}

function parseKey(kid: string, value: string): KeyObject {
  let key: KeyObject;
  try {
    key = createPrivateKey({ key: Buffer.from(value.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  } catch {
    throw new EvidenceConfigError(`HIAB_SIGNING_KEYS entry ${kid} is not a base64 PKCS#8 private key`);
  }
  if (key.asymmetricKeyType !== 'ed25519') throw new EvidenceConfigError(`HIAB_SIGNING_KEYS entry ${kid} is not an Ed25519 key`);
  return key;
}

/**
 * HIAB_SIGNING_KEYS: comma-separated `kid:base64-pkcs8` Ed25519 private keys.
 * HIAB_SIGNING_KEY_ACTIVE: the kid new evidence is signed with.
 * Error messages name settings, never key material.
 */
export function signingKeysFromEnv(env: Env): SigningKeys {
  const list = env['HIAB_SIGNING_KEYS']?.trim();
  const active = env['HIAB_SIGNING_KEY_ACTIVE']?.trim();
  if (!list) throw new EvidenceConfigError('HIAB_SIGNING_KEYS is not set; see .env.example');
  if (!active) throw new EvidenceConfigError('HIAB_SIGNING_KEY_ACTIVE is not set; see .env.example');
  const privateKeys = new Map<string, KeyObject>();
  for (const entry of list.split(',')) {
    const separator = entry.indexOf(':');
    const kid = entry.slice(0, separator).trim();
    if (separator < 1 || !KID.test(kid)) throw new EvidenceConfigError('each HIAB_SIGNING_KEYS entry must be kid:base64');
    if (privateKeys.has(kid)) throw new EvidenceConfigError(`HIAB_SIGNING_KEYS lists ${kid} twice`);
    privateKeys.set(kid, parseKey(kid, entry.slice(separator + 1)));
  }
  if (!privateKeys.has(active)) throw new EvidenceConfigError('HIAB_SIGNING_KEY_ACTIVE is not one of HIAB_SIGNING_KEYS');
  return keysFrom(active, privateKeys);
}

function keysFrom(active: string, privateKeys: Map<string, KeyObject>): SigningKeys {
  const publicKeys = new Map([...privateKeys].map(([kid, key]) => [kid, createPublicKey(key)] as const));
  return { active, privateKeys, publicKeys };
}

let configured: SigningKeys | undefined;

/** Sets the keys explicitly (tests, or a deployment that loads them from a secret manager). */
export function configureEvidence(keys: { active: string; privateKeys: Map<string, KeyObject> }): void {
  if (!keys.privateKeys.has(keys.active)) throw new EvidenceConfigError('the active signing key is not in the list');
  for (const kid of keys.privateKeys.keys()) if (!KID.test(kid)) throw new EvidenceConfigError('invalid signing key ID');
  configured = keysFrom(keys.active, keys.privateKeys);
}

export function configureEvidenceFromEnv(env: Env = process.env): void {
  configured = signingKeysFromEnv(env);
}

/** The configured keys, read from the environment on first use. */
export function signingKeys(): SigningKeys {
  configured ??= signingKeysFromEnv(process.env);
  return configured;
}

/** The public keys as a JSON Web Key Set, for GET /.well-known/jwks.json. */
export function publicJwks(): { keys: { kty: 'OKP'; crv: 'Ed25519'; x: string; kid: string; alg: 'EdDSA'; use: 'sig' }[] } {
  return {
    keys: [...signingKeys().publicKeys].map(([kid, key]) => {
      const jwk = key.export({ format: 'jwk' });
      return { kty: 'OKP', crv: 'Ed25519', x: jwk.x ?? '', kid, alg: 'EdDSA', use: 'sig' };
    }),
  };
}
