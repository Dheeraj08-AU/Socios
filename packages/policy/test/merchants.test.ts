import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { payments } from '#db';
import { createTestDb, type TestDatabase } from '#db/testing';
import { findTrustedMerchant, isFirstTimeMerchant, searchMerchants } from '../src/index.ts';
import { codeOf, helpers, useTestKeys } from './helpers.ts';

let database: TestDatabase;
let h: ReturnType<typeof helpers>;
beforeAll(async () => {
  useTestKeys();
  database = await createTestDb();
  h = helpers(database);
  await h.trustMerchant('freshmart');
  await h.trustMerchant('freshfuel', 'fuel');
  await h.trustMerchant('freshold', 'shopping', 'disabled');
});
afterAll(async () => {
  await database.drop();
});

describe('trusted merchants', () => {
  it('finds active ones only', async () => {
    expect(await findTrustedMerchant(database.db, 'freshmart')).toEqual({ ref: 'freshmart', name: 'FRESHMART', category: 'groceries' });
    expect(await findTrustedMerchant(database.db, 'freshold')).toBeNull();
    expect(await findTrustedMerchant(database.db, 'nowhere')).toBeNull();
  });
});

describe('first-time merchant', () => {
  it('counts only completed payments by the same person', async () => {
    const owner = await h.owner();
    const other = await h.owner();
    expect(await isFirstTimeMerchant(database.db, owner.personId, 'freshmart')).toBe(true);
    await h.payment(owner, null, 'FAILED');
    await h.payment(other, null, 'SUCCEEDED');
    expect(await isFirstTimeMerchant(database.db, owner.personId, 'freshmart')).toBe(true);
    await h.payment(owner, null, 'SUCCEEDED');
    expect(await isFirstTimeMerchant(database.db, owner.personId, 'freshmart')).toBe(false);
  });
});

describe('search', () => {
  it('lists trusted merchants first, then the person’s own unverified ones', async () => {
    const owner = await h.owner();
    const other = await h.owner();
    const mine = await h.payment(owner, null, 'DENIED');
    await database.db.update(payments).set({ merchantRef: 'freshcorner', merchantName: 'Fresh Corner' }).where(eq(payments.id, mine));
    const theirs = await h.payment(other, null, 'DENIED');
    await database.db.update(payments).set({ merchantRef: 'freshsecret', merchantName: 'Fresh Secret' }).where(eq(payments.id, theirs));

    expect(await searchMerchants(database.db, owner.personId, { q: 'FRESH' })).toEqual([
      { ref: 'freshfuel', name: 'FRESHFUEL', category: 'fuel', verified: true },
      { ref: 'freshmart', name: 'FRESHMART', category: 'groceries', verified: true },
      { ref: 'freshcorner', name: 'Fresh Corner', verified: false },
    ]);
  });

  it('treats wildcards as text and refuses bad queries', async () => {
    const owner = await h.owner();
    expect(await searchMerchants(database.db, owner.personId, { q: '%' })).toEqual([]);
    expect(await searchMerchants(database.db, owner.personId, { q: '_' })).toEqual([]);
    expect(await codeOf(searchMerchants(database.db, owner.personId, { q: '' }))).toBe('INVALID_INPUT');
    expect(await codeOf(searchMerchants(database.db, owner.personId, { q: 'a‮' }))).toBe('INVALID_INPUT');
    expect(await codeOf(searchMerchants(database.db, owner.personId, { q: 'x'.repeat(101) }))).toBe('INVALID_INPUT');
    expect((await database.db.execute(sql`SELECT count(*)::int AS n FROM merchants`)).rows[0]).toEqual({ n: 3 });
  });
});
