import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { persons } from '#db';
import { createTestDb, type TestDatabase } from '#db/testing';
import {
  CryptoConfigError,
  configureCryptoFromEnv,
  decryptField,
  encryptField,
  fieldNeedsRewrap,
  generateKey,
  keyedHash,
  keysFromEnv,
  rewrapField,
} from '../src/index.ts';

const k1 = generateKey();
const k2 = generateKey();
const hashKey = generateKey();
const env = (overrides: Record<string, string | undefined> = {}) => ({
  HIAB_KEKS: `local-1:${k1}`,
  HIAB_KEK_ACTIVE: 'local-1',
  HIAB_HASH_KEY: hashKey,
  ...overrides,
});

describe('keys from the environment', () => {
  it('loads master keys and the hash key', () => {
    const { wrapper } = keysFromEnv(env({ HIAB_KEKS: `local-1:${k1}, local-2:${k2}`, HIAB_KEK_ACTIVE: 'local-2' }));
    expect(wrapper.activeKeyId()).toBe('local-2');
    expect(wrapper.keyIds()).toEqual(['local-1', 'local-2']);
  });

  it('generates 32-byte base64 keys', () => {
    expect(Buffer.from(generateKey(), 'base64')).toHaveLength(32);
    expect(generateKey()).not.toBe(generateKey());
  });

  it.each([
    ['a missing setting', { HIAB_KEKS: undefined }],
    ['an empty setting', { HIAB_HASH_KEY: '  ' }],
    ['an entry without an ID', { HIAB_KEKS: k1 }],
    ['bad base64', { HIAB_KEKS: 'local-1:not*base64' }],
    ['a short master key', { HIAB_KEKS: `local-1:${randomBytes(16).toString('base64')}` }],
    ['a repeated key ID', { HIAB_KEKS: `local-1:${k1},local-1:${k2}` }],
    ['an active key that is not listed', { HIAB_KEK_ACTIVE: 'local-9' }],
    ['a short hash key', { HIAB_HASH_KEY: randomBytes(16).toString('base64') }],
    ['a hash key equal to a master key', { HIAB_HASH_KEY: k1 }],
  ])('refuses %s', (_case, overrides) => {
    expect(() => keysFromEnv(env(overrides))).toThrow(CryptoConfigError);
  });

  it('names the setting in errors, never the key', () => {
    try {
      keysFromEnv(env({ HIAB_KEKS: `local-1:${randomBytes(16).toString('base64')}` }));
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toContain('HIAB_KEKS');
      expect(String(error)).not.toContain(k1);
    }
  });
});

describe('encrypted columns in PostgreSQL', () => {
  let database: TestDatabase;
  beforeAll(async () => {
    database = await createTestDb();
  });
  afterAll(async () => {
    await database.drop();
  });

  it('stores a person with no readable email or name, finds them by keyed hash, and survives rotation', async () => {
    configureCryptoFromEnv(env());
    const email = 'priya.nair@example.test';
    const [row] = await database.db
      .insert(persons)
      .values({
        emailEnc: await encryptField(email, 'persons.email'),
        emailHash: keyedHash('email', email),
        displayNameEnc: await encryptField('Priya Nair', 'persons.display_name'),
      })
      .returning({ id: persons.id });
    if (!row) throw new Error('insert returned no row');

    // What PostgreSQL holds contains neither the email nor the name.
    const raw = await database.pool.query<{ dump: string }>(
      'SELECT encode(email_enc, $2) || encode(display_name_enc, $2) AS dump FROM persons WHERE id = $1',
      [row.id, 'escape'],
    );
    expect(raw.rows[0]?.dump).not.toContain('priya');
    expect(raw.rows[0]?.dump.toLowerCase()).not.toContain('nair');

    const [found] = await database.db.select().from(persons).where(eq(persons.emailHash, keyedHash('email', email)));
    if (!found) throw new Error('lookup by keyed hash failed');
    expect(await decryptField(found.emailEnc, 'persons.email')).toBe(email);
    expect(await decryptField(found.displayNameEnc, 'persons.display_name')).toBe('Priya Nair');

    // Rotate to local-2, rewrap the row, then revoke local-1.
    configureCryptoFromEnv(env({ HIAB_KEKS: `local-1:${k1},local-2:${k2}`, HIAB_KEK_ACTIVE: 'local-2' }));
    expect(fieldNeedsRewrap(found.emailEnc)).toBe(true);
    await database.db
      .update(persons)
      .set({ emailEnc: await rewrapField(found.emailEnc), displayNameEnc: await rewrapField(found.displayNameEnc) })
      .where(eq(persons.id, row.id));

    configureCryptoFromEnv(env({ HIAB_KEKS: `local-2:${k2}`, HIAB_KEK_ACTIVE: 'local-2' }));
    const [after] = await database.db.select().from(persons).where(eq(persons.id, row.id));
    if (!after) throw new Error('row disappeared');
    expect(fieldNeedsRewrap(after.emailEnc)).toBe(false);
    expect(await decryptField(after.emailEnc, 'persons.email')).toBe(email);
    expect(await decryptField(after.displayNameEnc, 'persons.display_name')).toBe('Priya Nair');
  });
});
