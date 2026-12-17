import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { CryptoConfigError, DecryptError, KeyUnavailableError } from './errors.ts';

/** Length of every symmetric key HIAB uses: AES-256. */
export const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;
const WRAP_AAD = 'hiab/dek/v1\0';

/**
 * Wraps and unwraps data keys with a master key that never leaves it.
 * Production uses a cloud key management service; `LocalKeyWrapper` is for development and tests.
 */
export interface KeyWrapper {
  /** The master key new data keys are wrapped with. */
  activeKeyId(): string;
  wrap(dataKey: Uint8Array): Promise<{ keyId: string; wrapped: Buffer }>;
  /**
   * Rejects with `KeyUnavailableError` if `keyId` is not in this keyring, and with `DecryptError` if
   * `wrapped` is malformed or was not wrapped by that key. Any other error (such as a key service
   * outage) is passed to the caller unchanged, so it is not mistaken for tampering.
   */
  unwrap(keyId: string, wrapped: Uint8Array): Promise<Buffer>;
}

/** Runs synchronous work and reports a throw as a rejected promise. */
function settle<T>(work: () => T): Promise<T> {
  try {
    return Promise.resolve(work());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error('key operation failed'));
  }
}

export function assertKeyId(keyId: string): void {
  if (!KEY_ID.test(keyId)) {
    throw new CryptoConfigError('key IDs must be 1 to 64 letters, digits, dots, dashes or underscores');
  }
}

/**
 * Master keys held in process memory, loaded from the environment.
 * Keys other than the active one can still unwrap, so values written before a rotation stay readable.
 * Revoke a key by leaving it out.
 */
export class LocalKeyWrapper implements KeyWrapper {
  readonly #keys: ReadonlyMap<string, Buffer>;
  readonly #activeKeyId: string;

  constructor(options: { keys: ReadonlyMap<string, Uint8Array>; activeKeyId: string }) {
    const keys = new Map<string, Buffer>();
    for (const [keyId, key] of options.keys) {
      assertKeyId(keyId);
      if (key.length !== KEY_BYTES) {
        throw new CryptoConfigError(`master key ${keyId} must be ${String(KEY_BYTES)} bytes`);
      }
      keys.set(keyId, Buffer.from(key));
    }
    if (!keys.has(options.activeKeyId)) {
      throw new CryptoConfigError(`active master key ${options.activeKeyId} is not in the keyring`);
    }
    this.#keys = keys;
    this.#activeKeyId = options.activeKeyId;
  }

  activeKeyId(): string {
    return this.#activeKeyId;
  }

  keyIds(): string[] {
    return [...this.#keys.keys()];
  }

  wrap(dataKey: Uint8Array): Promise<{ keyId: string; wrapped: Buffer }> {
    return settle(() => {
      if (dataKey.length !== KEY_BYTES) throw new Error('data keys must be 32 bytes');
      const keyId = this.#activeKeyId;
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', this.#key(keyId), iv);
      cipher.setAAD(Buffer.from(WRAP_AAD + keyId));
      const body = Buffer.concat([cipher.update(dataKey), cipher.final()]);
      return { keyId, wrapped: Buffer.concat([iv, body, cipher.getAuthTag()]) };
    });
  }

  unwrap(keyId: string, wrapped: Uint8Array): Promise<Buffer> {
    return settle(() => {
      const key = this.#key(keyId);
      if (wrapped.length !== IV_BYTES + KEY_BYTES + TAG_BYTES) throw new DecryptError('wrapped data key is malformed');
      const data = Buffer.from(wrapped);
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, IV_BYTES));
        decipher.setAAD(Buffer.from(WRAP_AAD + keyId));
        decipher.setAuthTag(data.subarray(IV_BYTES + KEY_BYTES));
        return Buffer.concat([decipher.update(data.subarray(IV_BYTES, IV_BYTES + KEY_BYTES)), decipher.final()]);
      } catch {
        throw new DecryptError('wrapped data key was tampered with or belongs to another key');
      }
    });
  }

  #key(keyId: string): Buffer {
    const key = this.#keys.get(keyId);
    if (!key) throw new KeyUnavailableError(keyId);
    return key;
  }

  // Logging or serialising the wrapper shows key IDs only.
  toJSON(): { activeKeyId: string; keyIds: string[] } {
    return { activeKeyId: this.#activeKeyId, keyIds: this.keyIds() };
  }

  [inspect.custom](): string {
    return `LocalKeyWrapper ${JSON.stringify(this.toJSON())}`;
  }
}
