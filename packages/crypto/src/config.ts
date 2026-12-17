import { randomBytes } from 'node:crypto';
import { CryptoConfigError } from './errors.ts';
import { createFieldCipher, type FieldCipher } from './field.ts';
import { createKeyedHasher, type KeyedHasher } from './hash.ts';
import { KEY_BYTES, LocalKeyWrapper, assertKeyId, type KeyWrapper } from './keys.ts';

/*
 * Environment, for development and tests (PLACEHOLDERS.md P-09: production uses a key management
 * service through its own KeyWrapper):
 *
 *   HIAB_KEKS        Master keys: comma-separated `keyId:base64`, each 32 bytes. Keep retired keys
 *                    listed until every value has been rewrapped; remove a key to revoke it.
 *   HIAB_KEK_ACTIVE  The master key ID new values are written under.
 *   HIAB_HASH_KEY    Base64, at least 32 bytes, different from every master key.
 */

type Env = Readonly<Record<string, string | undefined>>;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function decodeKey(name: string, value: string): Buffer {
  const trimmed = value.trim();
  if (!BASE64.test(trimmed) || trimmed.length % 4 !== 0) throw new CryptoConfigError(`${name} is not valid base64`);
  return Buffer.from(trimmed, 'base64');
}

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new CryptoConfigError(`${name} is not set; see .env.example`);
  return value;
}

/** Reads keys from the environment. Error messages name the setting, never its value. */
export function keysFromEnv(env: Env): { wrapper: LocalKeyWrapper; hashKey: Buffer } {
  const keys = new Map<string, Buffer>();
  for (const entry of required(env, 'HIAB_KEKS').split(',')) {
    const separator = entry.indexOf(':');
    if (separator < 1) throw new CryptoConfigError('each HIAB_KEKS entry must be keyId:base64');
    const keyId = entry.slice(0, separator).trim();
    assertKeyId(keyId);
    if (keys.has(keyId)) throw new CryptoConfigError(`HIAB_KEKS lists ${keyId} twice`);
    const key = decodeKey(`HIAB_KEKS entry ${keyId}`, entry.slice(separator + 1));
    if (key.length !== KEY_BYTES) throw new CryptoConfigError(`HIAB_KEKS entry ${keyId} must be ${String(KEY_BYTES)} bytes`);
    keys.set(keyId, key);
  }

  const hashKey = decodeKey('HIAB_HASH_KEY', required(env, 'HIAB_HASH_KEY'));
  if (hashKey.length < KEY_BYTES) throw new CryptoConfigError(`HIAB_HASH_KEY must be at least ${String(KEY_BYTES)} bytes`);
  for (const [keyId, key] of keys) {
    if (key.equals(hashKey)) throw new CryptoConfigError(`HIAB_HASH_KEY must differ from master key ${keyId}`);
  }

  return { wrapper: new LocalKeyWrapper({ keys, activeKeyId: required(env, 'HIAB_KEK_ACTIVE') }), hashKey };
}

/** A new random 32-byte key in base64, for `.env` files. */
export function generateKey(): string {
  return randomBytes(KEY_BYTES).toString('base64');
}

type Configured = { cipher: FieldCipher; hasher: KeyedHasher };
let configured: Configured | undefined;

/** Sets the keys the functions below use. Call once at startup, for example with a KMS-backed wrapper. */
export function configureCrypto(keys: { wrapper: KeyWrapper; hashKey: Uint8Array }): void {
  configured = { cipher: createFieldCipher({ wrapper: keys.wrapper }), hasher: createKeyedHasher(keys.hashKey) };
}

/** Same, reading keys from the environment (see the top of this file). */
export function configureCryptoFromEnv(env: Env = process.env): void {
  configureCrypto(keysFromEnv(env));
}

/** Without an explicit configuration, the first use reads `process.env`. */
function active(): Configured {
  if (!configured) configureCryptoFromEnv();
  if (!configured) throw new CryptoConfigError('crypto is not configured');
  return configured;
}

/** Encrypts a value for a 🔒 column. `context` is the column, such as `persons.email`. */
export async function encryptField(plain: string, context: string): Promise<Buffer> {
  return await active().cipher.encrypt(plain, context);
}

export async function decryptField(data: Uint8Array, context: string): Promise<string> {
  return await active().cipher.decrypt(data, context);
}

/** Re-wraps a stored value under the active master key, for key rotation. */
export async function rewrapField(data: Uint8Array): Promise<Buffer> {
  return await active().cipher.rewrap(data);
}

export function fieldNeedsRewrap(data: Uint8Array): boolean {
  return active().cipher.needsRewrap(data);
}

/** Keyed hash for lookups on encrypted data. See `KeyedHasher`. */
export function keyedHash(purpose: string, value: string | Uint8Array): Buffer {
  return active().hasher.hash(purpose, value);
}
