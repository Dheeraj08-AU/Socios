import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { inspect } from 'node:util';
import { CryptoConfigError } from './errors.ts';
import { KEY_BYTES } from './keys.ts';

const PURPOSE = /^[a-z][a-z0-9._-]{0,63}$/;
const HASH_PREFIX = 'hiab/hash/v1\0';

/** SHA-256 of UTF-8 text or bytes. For values that are not secret, such as request and audit hashes. */
export function sha256(data: string | Uint8Array): Buffer {
  return createHash('sha256').update(data).digest();
}

/** Compares two byte strings without leaking where they differ. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface KeyedHasher {
  /**
   * HMAC-SHA256 of `value` for lookups on encrypted data, such as `persons.email_hash`.
   * `purpose` keeps hashes for different uses apart: the same value gives different hashes.
   * The bytes are hashed exactly as given, so normalise first (for an email: trim, lowercase, NFC),
   * or two spellings of one address will not match.
   */
  hash(purpose: string, value: string | Uint8Array): Buffer;
}

/**
 * The hash key cannot be rotated in place: every stored hash would have to be recomputed from
 * its decrypted source value. Keep it as long-lived as the data it indexes.
 */
export function createKeyedHasher(key: Uint8Array): KeyedHasher {
  if (key.length < KEY_BYTES) throw new CryptoConfigError(`the hash key must be at least ${String(KEY_BYTES)} bytes`);
  const secret = Buffer.from(key);
  const hasher: KeyedHasher & { toJSON(): string; [inspect.custom](): string } = {
    hash(purpose, value) {
      if (!PURPOSE.test(purpose)) {
        throw new TypeError('purpose must be lowercase letters, digits, dots, dashes or underscores');
      }
      return createHmac('sha256', secret).update(`${HASH_PREFIX}${purpose}\0`).update(value).digest();
    },
    toJSON: () => 'KeyedHasher',
    [inspect.custom]: () => 'KeyedHasher',
  };
  return hasher;
}
