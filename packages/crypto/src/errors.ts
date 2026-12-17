// Error messages never contain plaintext, key material or ciphertext.

/** Keys or settings are missing or invalid. Raised at startup, never per request. */
export class CryptoConfigError extends Error {
  override name = 'CryptoConfigError';
}

/** The value could not be decrypted: malformed, tampered with, or read with the wrong context. */
export class DecryptError extends Error {
  override name = 'DecryptError';
}

/** The key that protects a value is not in the keyring (revoked, or never loaded here). */
export class KeyUnavailableError extends Error {
  override name = 'KeyUnavailableError';
  readonly keyId: string;

  constructor(keyId: string) {
    super(`key ${keyId} is not available`);
    this.keyId = keyId;
  }
}
