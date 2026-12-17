import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, pgErrorCode, withTx } from '#db';
import { createTestDb, seedAgent, type TestDatabase } from '#db/testing';
import { configureCryptoFromEnv, generateKey, rewrapField } from '#crypto';
import { audit, auditHead, listAudit, verifyAuditChain, type AuditInput } from '../src/index.ts';

const k1 = generateKey();
const k2 = generateKey();
const hashKey = generateKey();
const useKeys = (keks: string, active: string) => {
  configureCryptoFromEnv({ HIAB_KEKS: keks, HIAB_KEK_ACTIVE: active, HIAB_HASH_KEY: hashKey });
};

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDb();
});
afterAll(async () => {
  await database.drop();
});
beforeEach(() => {
  useKeys(`k1:${k1}`, 'k1');
});

const newPerson = async () => (await seedAgent(database)).personId;
const entry = (personId: string, n: number, extra: Partial<AuditInput> = {}): AuditInput => ({
  personId,
  actor: `person:${personId}`,
  action: 'permission.changed',
  subject: 'permission:p1',
  data: { version: n, perPaymentMax: { value: n * 100, currency: 'INR' } },
  ...extra,
});
const write = (input: AuditInput) => withTx(database.db, (tx) => audit(tx, input));
async function writeMany(personId: string, count: number) {
  for (let n = 1; n <= count; n += 1) await write(entry(personId, n));
}
async function codeOf(work: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await work;
    return 'succeeded';
  } catch (error) {
    return pgErrorCode(error);
  }
}
/** Simulates someone with direct database access who bypasses the append-only rule. */
async function tamper(statement: string, ...values: unknown[]) {
  const client = await database.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only');
    await client.query(statement, values);
    await client.query('ALTER TABLE audit_log ENABLE TRIGGER audit_log_append_only');
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}
const seqs = async (personId: string) => (await listAudit(database.db, personId, { limit: 500 })).map((e) => e.seq);

describe('writing and reading', () => {
  it('records entries in order and reads them back decrypted', async () => {
    const personId = await newPerson();
    await write(entry(personId, 1));
    await write({ ...entry(personId, 2), action: 'payment.decided', subject: 'payment:pay-1', actor: 'system:policy' });
    await write({ personId, actor: 'agent:a1', action: 'stop.activated', subject: 'agent:a1' });

    const all = await listAudit(database.db, personId);
    expect(all.map((e) => e.action)).toEqual(['permission.changed', 'payment.decided', 'stop.activated']);
    expect(all[0]?.data).toEqual({ version: 1, perPaymentMax: { value: 100, currency: 'INR' } });
    expect(all[2]?.data).toBeUndefined();
    expect(all[1]?.actor).toBe('system:policy');
    expect(all[0]?.at).toBeInstanceOf(Date);
  });

  it('lists everything about one subject, and pages by seq', async () => {
    const personId = await newPerson();
    await writeMany(personId, 3);
    await write({ ...entry(personId, 9), subject: 'payment:pay-9', action: 'payment.decided' });

    const about = await listAudit(database.db, personId, { subject: 'payment:pay-9' });
    expect(about.map((e) => e.subject)).toEqual(['payment:pay-9']);

    const first = await listAudit(database.db, personId, { limit: 2 });
    const rest = await listAudit(database.db, personId, { afterSeq: first.at(-1)?.seq ?? 0 });
    expect([...first, ...rest].map((e) => (e.data as { version: number }).version)).toEqual([1, 2, 3, 9]);
    await expect(listAudit(database.db, personId, { limit: 0 })).rejects.toBeInstanceOf(RangeError);
  });

  it("never shows one person's entries to a query for another", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await write(entry(a, 1));
    expect(await listAudit(database.db, b)).toEqual([]);
  });

  it('stores the details encrypted', async () => {
    const personId = await newPerson();
    await write({ ...entry(personId, 1), data: { merchant: 'FreshMart', purpose: 'milk and bread' } });
    const [row] = await database.db.select().from(auditLog).where(eq(auditLog.personId, personId));
    expect(row?.dataEnc?.includes(Buffer.from('FreshMart'))).toBe(false);
    expect(row?.dataEnc?.includes(Buffer.from('milk'))).toBe(false);
  });

  it('is recorded only if the change it describes commits', async () => {
    const personId = await newPerson();
    await expect(
      withTx(database.db, async (tx) => {
        await audit(tx, entry(personId, 1));
        throw new Error('the change failed');
      }),
    ).rejects.toThrow('the change failed');
    expect(await listAudit(database.db, personId)).toEqual([]);
  });

  it.each([
    ['an unknown action', { action: 'payment.approved_by_magic' }],
    ['a free-text actor', { actor: 'Priya' }],
    ['a subject without a kind', { subject: 'pay-1' }],
    ['data that JSON would change', { data: { when: new Date(0) } }],
    ['data that is too large', { data: { text: 'x'.repeat(70_000) } }],
  ])('refuses %s and writes nothing', async (_case, extra) => {
    const personId = await newPerson();
    await expect(write(entry(personId, 1, extra as Partial<AuditInput>))).rejects.toThrow();
    expect(await listAudit(database.db, personId)).toEqual([]);
  });
});

describe('hash chain', () => {
  it('verifies an intact chain and reports its head', async () => {
    const personId = await newPerson();
    expect(await verifyAuditChain(database.db, personId)).toEqual({ ok: true, entries: 0, head: null });
    await writeMany(personId, 5);
    const result = await verifyAuditChain(database.db, personId, { batchSize: 2 });
    expect(result).toMatchObject({ ok: true, entries: 5 });
    expect(result.ok && result.head).toEqual(await auditHead(database.db, personId));
  });

  it('stays one unbroken chain when many writers arrive together', async () => {
    const a = await newPerson();
    const b = await newPerson();
    await Promise.all(
      Array.from({ length: 24 }, (_, n) => write(entry(n % 2 === 0 ? a : b, n))),
    );
    expect(await verifyAuditChain(database.db, a)).toMatchObject({ ok: true, entries: 12 });
    expect(await verifyAuditChain(database.db, b)).toMatchObject({ ok: true, entries: 12 });
  });

  it('refuses a second entry that claims the same predecessor', async () => {
    const personId = await newPerson();
    await write(entry(personId, 1));
    const head = await auditHead(database.db, personId);
    const fork = database.db.insert(auditLog).values({
      personId,
      actor: 'system:test',
      action: 'permission.changed',
      subject: 'permission:p1',
      prevHash: head?.hash ?? null,
      hash: Buffer.alloc(32, 7),
    });
    await write(entry(personId, 2));
    await expect(codeOf(fork)).resolves.toBe('23505');
    const second = database.db.insert(auditLog).values({
      personId,
      actor: 'system:test',
      action: 'permission.changed',
      subject: 'permission:p1',
      prevHash: null,
      hash: Buffer.alloc(32, 8),
    });
    await expect(codeOf(second)).resolves.toBe('23505');
  });
});

describe('append-only', () => {
  it('refuses edits and deletions through the normal database role', async () => {
    const personId = await newPerson();
    await write(entry(personId, 1));
    const where = [personId];
    await expect(codeOf(database.pool.query("UPDATE audit_log SET action = 'stop.released' WHERE person_id = $1", where))).resolves.toBe('23001');
    await expect(codeOf(database.pool.query('UPDATE audit_log SET created_at = now() WHERE person_id = $1', where))).resolves.toBe('23001');
    await expect(codeOf(database.pool.query('UPDATE audit_log SET data_enc = NULL WHERE person_id = $1', where))).resolves.toBe('23001');
    await expect(codeOf(database.pool.query('DELETE FROM audit_log WHERE person_id = $1', where))).resolves.toBe('23001');
    await expect(codeOf(database.pool.query('TRUNCATE audit_log'))).resolves.toBe('23001');
  });

  it('allows rewriting the encrypted data for key rotation, and the chain still verifies', async () => {
    const personId = await newPerson();
    await writeMany(personId, 3);

    // Rotate to k2 and rewrap every entry's data.
    useKeys(`k1:${k1},k2:${k2}`, 'k2');
    for (const row of await database.db.select().from(auditLog).where(eq(auditLog.personId, personId))) {
      if (!row.dataEnc) continue;
      await database.db.update(auditLog).set({ dataEnc: await rewrapField(row.dataEnc) }).where(eq(auditLog.id, row.id));
    }

    // Revoke k1: everything still reads and verifies.
    useKeys(`k2:${k2}`, 'k2');
    expect(await verifyAuditChain(database.db, personId)).toMatchObject({ ok: true, entries: 3 });
    expect((await listAudit(database.db, personId)).map((e) => (e.data as { version: number }).version)).toEqual([1, 2, 3]);
  });

  it('reports entries whose key was revoked before they were rewrapped as unreadable', async () => {
    const personId = await newPerson();
    await writeMany(personId, 2);
    useKeys(`k2:${k2}`, 'k2');
    expect(await verifyAuditChain(database.db, personId)).toMatchObject({ ok: false, problem: 'unreadable', entries: 0 });
  });
});

describe('tamper detection', () => {
  it('finds a changed column', async () => {
    const personId = await newPerson();
    await writeMany(personId, 4);
    const target = (await seqs(personId))[2];
    await tamper("UPDATE audit_log SET actor = 'person:someone-else' WHERE seq = $1", target);
    expect(await verifyAuditChain(database.db, personId)).toEqual({ ok: false, seq: target, problem: 'altered', entries: 2 });
  });

  it('finds changed details, even when the new ones are validly encrypted', async () => {
    const personId = await newPerson();
    await writeMany(personId, 3);
    const [, second, third] = await seqs(personId);
    // Copy entry 3's encrypted data over entry 2's: it decrypts, but no longer matches the hash.
    await tamper('UPDATE audit_log SET data_enc = (SELECT data_enc FROM audit_log WHERE seq = $2) WHERE seq = $1', second, third);
    expect(await verifyAuditChain(database.db, personId)).toMatchObject({ ok: false, seq: second, problem: 'altered' });
  });

  it('finds a removed entry in the middle', async () => {
    const personId = await newPerson();
    await writeMany(personId, 4);
    const [, second, third] = await seqs(personId);
    await tamper('DELETE FROM audit_log WHERE seq = $1', second);
    expect(await verifyAuditChain(database.db, personId)).toMatchObject({ ok: false, seq: third, problem: 'broken-link' });
  });

  it('finds an entry moved from another person', async () => {
    const a = await newPerson();
    const b = await newPerson();
    await writeMany(a, 2);
    await writeMany(b, 2);
    const [, last] = await seqs(b);
    await tamper('UPDATE audit_log SET person_id = $2 WHERE seq = $1', last, a);
    expect(await verifyAuditChain(database.db, a)).toMatchObject({ ok: false, seq: last, problem: 'broken-link' });
  });

  it('needs a saved head to notice the newest entries being removed', async () => {
    const personId = await newPerson();
    await writeMany(personId, 3);
    const saved = await auditHead(database.db, personId);
    const [, , last] = await seqs(personId);
    await tamper('DELETE FROM audit_log WHERE seq = $1', last);
    const result = await verifyAuditChain(database.db, personId);
    // The shorter chain is still valid on its own ...
    expect(result).toMatchObject({ ok: true, entries: 2 });
    // ... but its head no longer matches the copy kept elsewhere.
    expect(result.ok && result.head?.hash.equals(saved?.hash ?? Buffer.alloc(0))).toBe(false);
  });

  it('cannot be fooled by forged hashes without the data key', async () => {
    const personId = await newPerson();
    await writeMany(personId, 2);
    const [first] = await seqs(personId);
    await tamper(
      "UPDATE audit_log SET subject = 'permission:other', hash = sha256(hash) WHERE seq = $1",
      first,
    );
    expect(await verifyAuditChain(database.db, personId)).toMatchObject({ ok: false, seq: first, problem: 'altered' });
  });
});

describe('per-person lock', () => {
  it('makes a writer wait for an open transaction on the same person', async () => {
    const personId = await newPerson();
    // A lock held by an open transaction makes a second writer wait, then it proceeds after commit.
    const client = await database.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`hiab_audit:${personId}`]);
      let done = false;
      const waiting = write(entry(personId, 1)).then(() => {
        done = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(done).toBe(false);
      await client.query('COMMIT');
      await waiting;
      expect(done).toBe(true);
    } finally {
      client.release();
    }
  });
});
