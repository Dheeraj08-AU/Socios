import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  CryptoConfigError,
  DecryptError,
  KeyUnavailableError,
  LocalKeyWrapper,
  createFieldCipher,
  type KeyWrapper,
} from '../src/index.ts';

const oldKey = randomBytes(32);
const newKey = randomBytes(32);

function keyring(activeKeyId: string, keys: Record<string, Buffer>) {
  return new LocalKeyWrapper({ keys: new Map(Object.entries(keys)), activeKeyId });
}

/** Counts calls so tests can see when data keys are made and unwrapped. */
function counting(inner: KeyWrapper) {
  const calls = { wrap: 0, unwrap: 0 };
  const wrapper: KeyWrapper = {
    activeKeyId: () => inner.activeKeyId(),
    wrap: (key) => {
      calls.wrap += 1;
      return inner.wrap(key);
    },
    unwrap: (keyId, wrapped) => {
      calls.unwrap += 1;
      return inner.unwrap(keyId, wrapped);
    },
  };
  return { wrapper, calls };
}

const EMAIL = 'asha.verma@example.test';
const CONTEXT = 'persons.email';

describe('field encryption', () => {
  const cipher = createFieldCipher({ wrapper: keyring('k1', { k1: oldKey }) });

  it('decrypts what it encrypted', async () => {
    expect(await cipher.decrypt(await cipher.encrypt(EMAIL, CONTEXT), CONTEXT)).toBe(EMAIL);
  });

  it('keeps Indian scripts, joiners and empty text intact', async () => {
    for (const text of ['क्‍ष किराना', 'ப்ரியா', '']) {
      expect(await cipher.decrypt(await cipher.encrypt(text, CONTEXT), CONTEXT)).toBe(text);
    }
  });

  it('stores no readable trace of the value', async () => {
    const stored = await cipher.encrypt(EMAIL, CONTEXT);
    expect(stored.includes(Buffer.from(EMAIL))).toBe(false);
    expect(stored.includes(Buffer.from('asha'))).toBe(false);
    expect(stored.includes(oldKey)).toBe(false);
  });

  it('gives different bytes each time for the same value', async () => {
    const a = await cipher.encrypt(EMAIL, CONTEXT);
    const b = await cipher.encrypt(EMAIL, CONTEXT);
    expect(a.equals(b)).toBe(false);
  });

  it('refuses a value moved to another field', async () => {
    const stored = await cipher.encrypt(EMAIL, 'persons.email:person-1');
    await expect(cipher.decrypt(stored, 'persons.email:person-2')).rejects.toBeInstanceOf(DecryptError);
    await expect(cipher.decrypt(stored, 'persons.display_name:person-1')).rejects.toBeInstanceOf(DecryptError);
  });

  it('detects tampering anywhere in the stored value', async () => {
    const stored = await cipher.encrypt(EMAIL, CONTEXT);
    for (let at = 0; at < stored.length; at += 1) {
      const changed = Buffer.from(stored);
      changed[at] = (changed[at] ?? 0) ^ 0x01;
      await expect(cipher.decrypt(changed, CONTEXT), `byte ${String(at)}`).rejects.toThrow();
    }
  });

  it('rejects truncated and empty values as malformed', async () => {
    const stored = await cipher.encrypt(EMAIL, CONTEXT);
    for (const bad of [Buffer.alloc(0), stored.subarray(0, 5), stored.subarray(0, stored.length - 17)]) {
      await expect(cipher.decrypt(bad, CONTEXT)).rejects.toBeInstanceOf(DecryptError);
    }
  });

  it('never puts the value in an error message', async () => {
    const stored = await cipher.encrypt(EMAIL, CONTEXT);
    const error: unknown = await cipher.decrypt(stored, 'persons.other').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DecryptError);
    expect(String(error)).not.toContain('asha');
  });

  it('checks its inputs', async () => {
    await expect(cipher.encrypt(EMAIL, '')).rejects.toBeInstanceOf(TypeError);
    await expect(cipher.encrypt(EMAIL, 'x'.repeat(201))).rejects.toBeInstanceOf(TypeError);
    await expect(cipher.encrypt('\uD800', CONTEXT)).rejects.toBeInstanceOf(TypeError);
    await expect(cipher.encrypt('x'.repeat(1024 * 1024 + 1), CONTEXT)).rejects.toBeInstanceOf(RangeError);
    expect(() => createFieldCipher({ wrapper: keyring('k1', { k1: oldKey }), dataKeyMaxUses: 0 })).toThrow(
      CryptoConfigError,
    );
  });
});

describe('data keys', () => {
  it('reuses a data key up to its limit, then makes a new one', async () => {
    const { wrapper, calls } = counting(keyring('k1', { k1: oldKey }));
    const cipher = createFieldCipher({ wrapper, dataKeyMaxUses: 3 });
    for (let i = 0; i < 7; i += 1) await cipher.encrypt(EMAIL, CONTEXT);
    expect(calls.wrap).toBe(3);
  });

  it('makes a new data key once the current one is too old', async () => {
    let clock = 0;
    const { wrapper, calls } = counting(keyring('k1', { k1: oldKey }));
    const cipher = createFieldCipher({ wrapper, dataKeyMaxAgeMs: 1_000, now: () => clock });
    await cipher.encrypt(EMAIL, CONTEXT);
    clock = 999;
    await cipher.encrypt(EMAIL, CONTEXT);
    clock = 1_000;
    await cipher.encrypt(EMAIL, CONTEXT);
    expect(calls.wrap).toBe(2);
  });

  it('shares one new data key between writers that arrive together', async () => {
    const { wrapper, calls } = counting(keyring('k1', { k1: oldKey }));
    const cipher = createFieldCipher({ wrapper });
    await Promise.all(Array.from({ length: 20 }, () => cipher.encrypt(EMAIL, CONTEXT)));
    expect(calls.wrap).toBe(1);
  });

  it('unwraps a data key once, then reads from memory', async () => {
    const writer = createFieldCipher({ wrapper: keyring('k1', { k1: oldKey }) });
    const stored = await Promise.all([writer.encrypt('a', CONTEXT), writer.encrypt('b', CONTEXT)]);
    const { wrapper, calls } = counting(keyring('k1', { k1: oldKey }));
    const reader = createFieldCipher({ wrapper });
    for (const value of [...stored, ...stored]) await reader.decrypt(value, CONTEXT);
    expect(calls.unwrap).toBe(1);
  });

  it('forgets the least recently used data keys beyond the cache size', async () => {
    const writer = createFieldCipher({ wrapper: keyring('k1', { k1: oldKey }), dataKeyMaxUses: 1 });
    const [a, b, c] = await Promise.all(['a', 'b', 'c'].map((text) => writer.encrypt(text, CONTEXT)));
    if (!a || !b || !c) throw new Error('missing value');
    const { wrapper, calls } = counting(keyring('k1', { k1: oldKey }));
    const reader = createFieldCipher({ wrapper, cacheSize: 2 });
    for (const value of [a, b, a, c, a, b]) await reader.decrypt(value, CONTEXT);
    // a and b load (2); a is cached; c loads and pushes out b (3); a is cached; b loads again (4).
    expect(calls.unwrap).toBe(4);
  });
});

describe('master key rotation and revocation', () => {
  it('keeps values readable after rotation, then moves them to the new key', async () => {
    const before = createFieldCipher({ wrapper: keyring('k1', { k1: oldKey }) });
    const stored = await before.encrypt(EMAIL, CONTEXT);

    // Rotation: k2 becomes active, k1 stays for reading.
    const during = createFieldCipher({ wrapper: keyring('k2', { k1: oldKey, k2: newKey }) });
    expect(during.keyIdOf(stored)).toBe('k1');
    expect(during.needsRewrap(stored)).toBe(true);
    expect(await during.decrypt(stored, CONTEXT)).toBe(EMAIL);
    expect(during.keyIdOf(await during.encrypt(EMAIL, CONTEXT))).toBe('k2');

    const moved = await during.rewrap(stored);
    expect(during.keyIdOf(moved)).toBe('k2');
    expect(during.needsRewrap(moved)).toBe(false);
    // Only the wrapped data key changes; the encrypted value itself is untouched.
    expect(moved.subarray(-40).equals(stored.subarray(-40))).toBe(true);
    expect(await during.rewrap(moved)).toEqual(moved);

    // Revocation: k1 is removed. Rewrapped values still read; old ones cannot.
    const after = createFieldCipher({ wrapper: keyring('k2', { k2: newKey }) });
    expect(await after.decrypt(moved, CONTEXT)).toBe(EMAIL);
    const error: unknown = await after.decrypt(stored, CONTEXT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(KeyUnavailableError);
    expect((error as KeyUnavailableError).keyId).toBe('k1');
  });

  it('rewraps values that shared a data key with one wrap', async () => {
    const before = createFieldCipher({ wrapper: keyring('k1', { k1: oldKey }) });
    const stored = await Promise.all(['a', 'b', 'c', 'd'].map((text) => before.encrypt(text, CONTEXT)));
    const { wrapper, calls } = counting(keyring('k2', { k1: oldKey, k2: newKey }));
    const during = createFieldCipher({ wrapper });
    const moved = await Promise.all(stored.map((value) => during.rewrap(value)));
    expect(calls.wrap).toBe(1);
    expect(await Promise.all(moved.map((value) => during.decrypt(value, CONTEXT)))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('reports a key service outage as itself, not as tampering', async () => {
    const stored = await createFieldCipher({ wrapper: keyring('k1', { k1: oldKey }) }).encrypt(EMAIL, CONTEXT);
    class ServiceUnavailable extends Error {}
    const down: KeyWrapper = {
      activeKeyId: () => 'k1',
      wrap: () => Promise.reject(new ServiceUnavailable('key service timed out')),
      unwrap: () => Promise.reject(new ServiceUnavailable('key service timed out')),
    };
    const cipher = createFieldCipher({ wrapper: down });
    await expect(cipher.decrypt(stored, CONTEXT)).rejects.toBeInstanceOf(ServiceUnavailable);
    await expect(cipher.encrypt(EMAIL, CONTEXT)).rejects.toBeInstanceOf(ServiceUnavailable);
  });

  it('keeps its rewrap memory bounded during a long rotation', async () => {
    const before = createFieldCipher({ wrapper: keyring('k1', { k1: oldKey }), dataKeyMaxUses: 1 });
    const stored = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((text) => before.encrypt(text, CONTEXT)));
    const { wrapper, calls } = counting(keyring('k2', { k1: oldKey, k2: newKey }));
    const during = createFieldCipher({ wrapper, cacheSize: 2 });
    const moved = [];
    for (const value of stored) moved.push(await during.rewrap(value));
    expect(calls.wrap).toBe(5);
    expect(await Promise.all(moved.map((value) => during.decrypt(value, CONTEXT)))).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('cannot read a value wrapped under a key with the same ID but different bytes', async () => {
    const stored = await createFieldCipher({ wrapper: keyring('k1', { k1: oldKey }) }).encrypt(EMAIL, CONTEXT);
    const impostor = createFieldCipher({ wrapper: keyring('k1', { k1: newKey }) });
    await expect(impostor.decrypt(stored, CONTEXT)).rejects.toBeInstanceOf(DecryptError);
  });
});

describe('local master keys', () => {
  it('refuses short keys, bad IDs and a missing active key', () => {
    expect(() => keyring('k1', { k1: randomBytes(16) })).toThrow(CryptoConfigError);
    expect(() => keyring('bad id', { 'bad id': oldKey })).toThrow(CryptoConfigError);
    expect(() => keyring('k9', { k1: oldKey })).toThrow(CryptoConfigError);
  });

  it('shows key IDs, never key bytes, when logged', () => {
    const wrapper = keyring('k2', { k1: oldKey, k2: newKey });
    const shown = `${JSON.stringify(wrapper)} ${inspect(wrapper)} ${inspect(wrapper, { showHidden: true, depth: 5 })}`;
    expect(shown).toContain('k2');
    for (const key of [oldKey, newKey]) {
      expect(shown).not.toContain(key.toString('base64'));
      expect(shown).not.toContain(key.toString('hex'));
    }
  });

  it('keeps its own copy of the key bytes', async () => {
    const key = Buffer.from(oldKey);
    const wrapper = keyring('k1', { k1: key });
    const stored = await createFieldCipher({ wrapper }).encrypt(EMAIL, CONTEXT);
    key.fill(0);
    expect(await createFieldCipher({ wrapper }).decrypt(stored, CONTEXT)).toBe(EMAIL);
  });
});
