import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { CryptoConfigError, DecryptError } from './errors.ts';
import { KEY_BYTES, type KeyWrapper } from './keys.ts';

/*
 * Stored format, version 1 (all lengths in bytes):
 *
 *   1  version (0x01)
 *   1  master key ID length n
 *   n  master key ID (ASCII)
 *   2  wrapped data key length m (big-endian)
 *   m  wrapped data key
 *  12  IV
 *   *  ciphertext
 *  16  GCM tag
 *
 * The tag covers the version and the caller's context, so a value copied to another column, or
 * another row when the context names one, fails to decrypt. Rotating the master key rewrites only
 * the header (see `rewrap`), never the ciphertext.
 */
const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PAYLOAD_AAD = 'hiab/field/v1\0';
const MAX_CONTEXT = 200;
const MAX_PLAINTEXT_BYTES = 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

export interface FieldCipher {
  /** `context` names where the value is stored, such as `persons.email`. Decrypt with the same context. */
  encrypt(plain: string, context: string): Promise<Buffer>;
  decrypt(data: Uint8Array, context: string): Promise<string>;
  /** The master key a stored value depends on. */
  keyIdOf(data: Uint8Array): string;
  /** True when the value was written under a master key other than the active one. */
  needsRewrap(data: Uint8Array): boolean;
  /** Re-wraps the value's data key under the active master key. The ciphertext is unchanged. */
  rewrap(data: Uint8Array): Promise<Buffer>;
}

export type FieldCipherOptions = {
  wrapper: KeyWrapper;
  /** A data key is reused for at most this many values (default 10,000) ... */
  dataKeyMaxUses?: number;
  /** ... or this long (default one hour), whichever comes first. */
  dataKeyMaxAgeMs?: number;
  /** Unwrapped data keys kept in memory for reading (default 1,000). */
  cacheSize?: number;
  now?: () => number;
};

type Parsed = { keyId: string; wrapped: Buffer; iv: Buffer; body: Buffer; tag: Buffer };
type DataKey = { keyId: string; wrapped: Buffer; key: Buffer; uses: number; createdAt: number };

function parse(data: Uint8Array): Parsed {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const malformed = () => new DecryptError('encrypted value is malformed');
  if (bytes.length < 2 || bytes[0] !== VERSION) throw malformed();
  const idLength = bytes[1] ?? 0;
  let at = 2 + idLength;
  if (idLength === 0 || bytes.length < at + 2) throw malformed();
  const keyId = bytes.subarray(2, at).toString('latin1');
  const wrappedLength = bytes.readUInt16BE(at);
  at += 2;
  if (wrappedLength === 0 || bytes.length < at + wrappedLength + IV_BYTES + TAG_BYTES) throw malformed();
  const wrapped = bytes.subarray(at, at + wrappedLength);
  at += wrappedLength;
  return {
    keyId,
    wrapped,
    iv: bytes.subarray(at, at + IV_BYTES),
    body: bytes.subarray(at + IV_BYTES, bytes.length - TAG_BYTES),
    tag: bytes.subarray(bytes.length - TAG_BYTES),
  };
}

function header(keyId: string, wrapped: Buffer): Buffer {
  const id = Buffer.from(keyId, 'latin1');
  if (id.length === 0 || id.length > 255 || wrapped.length === 0 || wrapped.length > 0xffff) {
    throw new CryptoConfigError('key wrapper returned an unusable key ID or wrapped key');
  }
  const length = Buffer.alloc(2);
  length.writeUInt16BE(wrapped.length);
  return Buffer.concat([Buffer.from([VERSION, id.length]), id, length, wrapped]);
}

function payloadAad(context: string): Buffer {
  return Buffer.from(`${PAYLOAD_AAD}${context}`);
}

function assertContext(context: string): void {
  if (context.length === 0 || context.length > MAX_CONTEXT) {
    throw new TypeError(`context must be 1 to ${String(MAX_CONTEXT)} characters`);
  }
}

function positive(value: number | undefined, fallback: number, name: string): number {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result < 1) throw new CryptoConfigError(`${name} must be a positive integer`);
  return result;
}

export function createFieldCipher(options: FieldCipherOptions): FieldCipher {
  const { wrapper } = options;
  const maxUses = positive(options.dataKeyMaxUses, 10_000, 'dataKeyMaxUses');
  const maxAgeMs = positive(options.dataKeyMaxAgeMs, 60 * 60 * 1000, 'dataKeyMaxAgeMs');
  const cacheSize = positive(options.cacheSize, 1_000, 'cacheSize');
  const now = options.now ?? Date.now;

  // Unwrapped data keys by master key ID and wrapped bytes, least recently used first.
  const cache = new Map<string, Buffer>();
  const cacheKey = (keyId: string, wrapped: Buffer) => `${keyId}:${wrapped.toString('base64')}`;
  const remember = (name: string, key: Buffer) => {
    cache.delete(name);
    cache.set(name, key);
    if (cache.size > cacheSize) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
  };

  let current: DataKey | undefined;
  let creating: Promise<DataKey> | undefined;

  const usable = (key: DataKey | undefined): key is DataKey =>
    key !== undefined && key.uses < maxUses && now() - key.createdAt < maxAgeMs && key.keyId === wrapper.activeKeyId();

  async function newDataKey(): Promise<DataKey> {
    const key = randomBytes(KEY_BYTES);
    const { keyId, wrapped } = await wrapper.wrap(key);
    remember(cacheKey(keyId, wrapped), key);
    return { keyId, wrapped, key, uses: 0, createdAt: now() };
  }

  async function dataKeyForWriting(): Promise<DataKey> {
    while (!usable(current)) {
      // Concurrent writers share one new data key rather than each wrapping their own.
      creating ??= newDataKey().finally(() => {
        creating = undefined;
      });
      current = await creating;
    }
    current.uses += 1;
    return current;
  }

  async function dataKeyForReading(keyId: string, wrapped: Buffer): Promise<Buffer> {
    const name = cacheKey(keyId, wrapped);
    const cached = cache.get(name);
    if (cached) {
      remember(name, cached);
      return cached;
    }
    // Errors pass through unchanged: a key service outage must not look like tampering.
    const key = await wrapper.unwrap(keyId, wrapped);
    remember(name, key);
    return key;
  }

  // Values that shared a data key keep sharing it after a rewrap, with one unwrap and wrap per data key.
  // Cleared whenever the active master key changes.
  const rewrapped = new Map<string, Promise<{ keyId: string; wrapped: Buffer }>>();
  let rewrappedFor = wrapper.activeKeyId();

  async function rewrap(data: Uint8Array): Promise<Buffer> {
    const parsed = parse(data);
    const active = wrapper.activeKeyId();
    if (parsed.keyId === active) return Buffer.from(data);
    if (rewrappedFor !== active || rewrapped.size >= cacheSize) {
      rewrapped.clear();
      rewrappedFor = active;
    }
    const name = cacheKey(parsed.keyId, parsed.wrapped);
    let pending = rewrapped.get(name);
    if (!pending) {
      pending = dataKeyForReading(parsed.keyId, parsed.wrapped).then((key) => wrapper.wrap(key));
      rewrapped.set(name, pending);
      void pending.catch(() => rewrapped.delete(name));
    }
    const { keyId, wrapped } = await pending;
    return Buffer.concat([header(keyId, wrapped), parsed.iv, parsed.body, parsed.tag]);
  }

  return {
    async encrypt(plain, context) {
      assertContext(context);
      if (!plain.isWellFormed()) throw new TypeError('value is not valid Unicode text');
      const text = Buffer.from(plain, 'utf8');
      if (text.length > MAX_PLAINTEXT_BYTES) throw new RangeError('value is too large to encrypt');
      const dataKey = await dataKeyForWriting();
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', dataKey.key, iv);
      cipher.setAAD(payloadAad(context));
      const body = Buffer.concat([cipher.update(text), cipher.final()]);
      return Buffer.concat([header(dataKey.keyId, dataKey.wrapped), iv, body, cipher.getAuthTag()]);
    },

    async decrypt(data, context) {
      assertContext(context);
      const parsed = parse(data);
      const key = await dataKeyForReading(parsed.keyId, parsed.wrapped);
      let text: Buffer;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, parsed.iv);
        decipher.setAAD(payloadAad(context));
        decipher.setAuthTag(parsed.tag);
        text = Buffer.concat([decipher.update(parsed.body), decipher.final()]);
      } catch {
        throw new DecryptError('encrypted value was tampered with or belongs to another field');
      }
      return utf8.decode(text);
    },

    keyIdOf(data) {
      return parse(data).keyId;
    },

    needsRewrap(data) {
      return parse(data).keyId !== wrapper.activeKeyId();
    },

    rewrap,
  };
}
