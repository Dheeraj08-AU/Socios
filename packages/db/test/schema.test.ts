import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/migrate.ts';
import {
  allTables,
  auditLog,
  budgetPeriods,
  merchants,
  payments,
  permissions,
  permissionVersions,
  stopStates,
} from '../src/schema.ts';
import { pgErrorCode } from '../src/tx.ts';
import { createPayment } from '../src/transition.ts';
import { createTestDb, paymentFixture, seedAgent, seedPermission, type TestDatabase } from './harness.ts';

const UNIQUE = '23505';
const FOREIGN_KEY = '23503';
const CHECK = '23514';
const APPEND_ONLY = '23001';

async function codeOf(work: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await work;
    return 'succeeded';
  } catch (error) {
    return pgErrorCode(error);
  }
}

describe('migrations', () => {
  let database: TestDatabase;
  let dir: string;
  beforeAll(async () => {
    database = await createTestDb({ migrated: false });
    dir = await mkdtemp(join(tmpdir(), 'hiab-mig-'));
  });
  afterAll(async () => {
    await database.drop();
    await rm(dir, { recursive: true, force: true });
  });

  it('applies each file once and refuses edits or removals', async () => {
    const file = join(dir, '0001_a.sql');
    await writeFile(file, 'CREATE TABLE a (x int);\n');
    await expect(migrate(database.pool, dir)).resolves.toEqual(['0001_a.sql']);
    await expect(migrate(database.pool, dir)).resolves.toEqual([]);

    await writeFile(file, 'CREATE TABLE a (x int);\r\n');
    await expect(migrate(database.pool, dir)).resolves.toEqual([]);

    await writeFile(file, 'CREATE TABLE a (x bigint);\n');
    await expect(migrate(database.pool, dir)).rejects.toThrow('has been edited');

    await rm(file);
    await expect(migrate(database.pool, dir)).rejects.toThrow('is missing');
  });

  it('applies nothing when one file fails', async () => {
    const fresh = await createTestDb({ migrated: false });
    const broken = await mkdtemp(join(tmpdir(), 'hiab-mig-'));
    try {
      await writeFile(join(broken, '0001_ok.sql'), 'CREATE TABLE ok (x int);');
      await writeFile(join(broken, '0002_bad.sql'), 'CREATE TABLE bad (;');
      await expect(migrate(fresh.pool, broken)).rejects.toThrow();
      const found = await fresh.pool.query("SELECT to_regclass('ok') AS ok");
      expect(found.rows[0]).toEqual({ ok: null });
    } finally {
      await fresh.drop();
      await rm(broken, { recursive: true, force: true });
    }
  });
});

describe('schema', () => {
  let database: TestDatabase;
  let owner: { personId: string; agentId: string };
  beforeAll(async () => {
    database = await createTestDb();
    owner = await seedAgent(database);
  });
  afterAll(async () => {
    await database.drop();
  });

  it('has the same tables and columns as the typed schema', async () => {
    const result = await database.pool.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name <> 'schema_migrations'`,
    );
    const actual = result.rows.map((row) => `${row.table_name}.${row.column_name}`).sort();
    const typed = allTables
      .flatMap((table) => {
        const config = getTableConfig(table);
        return config.columns.map((column) => `${config.name}.${column.name}`);
      })
      .sort();
    expect(typed).toEqual(actual);
  });

  it('will not link a permission to another person’s agent (FR-001)', async () => {
    const other = await seedAgent(database);
    const mixed = database.db.insert(permissions).values({ personId: owner.personId, agentId: other.agentId });
    await expect(codeOf(mixed)).resolves.toBe(FOREIGN_KEY);
  });

  it('keeps permission versions immutable', async () => {
    const { permissionVersionId } = await seedPermission(database, owner);
    const change = database.db
      .update(permissionVersions)
      .set({ perPaymentMax: 999_999 })
      .where(eq(permissionVersions.id, permissionVersionId));
    await expect(codeOf(change)).resolves.toBe(APPEND_ONLY);
    const removal = database.db.delete(permissionVersions).where(eq(permissionVersions.id, permissionVersionId));
    await expect(codeOf(removal)).resolves.toBe(APPEND_ONLY);
  });

  it('refuses one idempotency key twice for an agent', async () => {
    const payment = paymentFixture(owner, { idempotencyKey: 'same-key-0001' });
    await database.db.transaction((tx) => createPayment(tx, payment, 'test'));
    const again = database.db.transaction((tx) => createPayment(tx, payment, 'test'));
    await expect(codeOf(again)).resolves.toBe(UNIQUE);
  });

  it('refuses a zero amount and an unknown state', async () => {
    const zero = database.db.insert(payments).values(paymentFixture(owner, { amount: 0 }));
    await expect(codeOf(zero)).resolves.toBe(CHECK);
    const odd = database.pool.query("UPDATE payments SET state = 'PAID'");
    await expect(codeOf(odd)).resolves.toBe(CHECK);
  });

  it('allows one stop row per person for all agents', async () => {
    await database.db.insert(stopStates).values({ personId: owner.personId });
    const second = database.db.insert(stopStates).values({ personId: owner.personId });
    await expect(codeOf(second)).resolves.toBe(UNIQUE);
  });

  it('lists each trusted merchant once, with a well-formed ref', async () => {
    const entry = { ref: 'freshmart', name: 'FreshMart', category: 'groceries', provider: 'simulator', payeeRef: 'p1' };
    await database.db.insert(merchants).values(entry);
    await expect(codeOf(database.db.insert(merchants).values(entry))).resolves.toBe(UNIQUE);
    const badRef = database.db.insert(merchants).values({ ...entry, ref: 'Fresh Mart' });
    await expect(codeOf(badRef)).resolves.toBe(CHECK);
  });

  it('treats a payment’s merchant as unverified unless said otherwise', async () => {
    const id = await database.db.transaction((tx) => createPayment(tx, paymentFixture(owner), 'test'));
    const [row] = await database.db.select().from(payments).where(eq(payments.id, id));
    expect(row?.merchantVerified).toBe(false);
  });

  it('keeps the audit log append-only', async () => {
    await database.db.insert(auditLog).values({
      personId: owner.personId,
      actor: 'test',
      action: 'test',
      subject: 'x',
      hash: Buffer.from('h1'),
    });
    await expect(codeOf(database.pool.query("UPDATE audit_log SET actor = 'y'"))).resolves.toBe(APPEND_ONLY);
    await expect(codeOf(database.pool.query('DELETE FROM audit_log'))).resolves.toBe(APPEND_ONLY);
    await expect(codeOf(database.pool.query('TRUNCATE audit_log'))).resolves.toBe(APPEND_ONLY);
  });

  describe('budget limit (FR-014)', () => {
    async function period(limitAmount: number | null): Promise<string> {
      const { permissionId } = await seedPermission(database, owner);
      const [row] = await database.db
        .insert(budgetPeriods)
        .values({
          permissionId,
          periodStart: new Date('2026-12-01T00:00:00Z'),
          periodEnd: new Date('2027-01-01T00:00:00Z'),
          limitAmount,
        })
        .returning({ id: budgetPeriods.id });
      if (!row) throw new Error('no period');
      return row.id;
    }
    const reserve = (id: string, amount: number) =>
      database.db
        .update(budgetPeriods)
        .set({ reserved: sql`${budgetPeriods.reserved} + ${amount}` })
        .where(eq(budgetPeriods.id, id));

    it('allows spending up to the limit and no further', async () => {
      const id = await period(1_000);
      await reserve(id, 1_000);
      await expect(codeOf(reserve(id, 1))).resolves.toBe(CHECK);
    });

    it('lets concurrent requests use the remaining allowance only once', async () => {
      const id = await period(1_000);
      const results = await Promise.all(Array.from({ length: 8 }, () => codeOf(reserve(id, 600))));
      expect(results.filter((result) => result === 'succeeded')).toHaveLength(1);
      expect(results.filter((result) => result === CHECK)).toHaveLength(7);
    });

    it('lets a person lower a limit below what is already used, then blocks more', async () => {
      const id = await period(1_000);
      await reserve(id, 800);
      await database.db.update(budgetPeriods).set({ limitAmount: 500 }).where(eq(budgetPeriods.id, id));
      await expect(codeOf(reserve(id, 1))).resolves.toBe(CHECK);
      await expect(codeOf(reserve(id, -800))).resolves.toBe('succeeded');
    });

    it('does not cap a permission without a cumulative budget', async () => {
      const id = await period(null);
      await expect(codeOf(reserve(id, 10_000_000))).resolves.toBe('succeeded');
    });
  });
});
