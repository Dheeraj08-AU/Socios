// Test helpers, also usable by other packages through "#db/testing".
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { inject } from 'vitest';
import { createDb, type Database } from '../src/client.ts';
import { migrate } from '../src/migrate.ts';
import { agents, permissions, permissionVersions, persons } from '../src/schema.ts';
import type { NewPayment } from '../src/transition.ts';

async function onServer(statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

export type TestDatabase = Database & { url: string; drop: () => Promise<void> };

/** A new, isolated database. Pass migrated: false to get an empty one. */
export async function createTestDb({ migrated = true } = {}): Promise<TestDatabase> {
  const name = `t_${randomBytes(8).toString('hex')}`;
  await onServer(`CREATE DATABASE ${name}`);
  const url = new URL(inject('adminDatabaseUrl'));
  url.pathname = `/${name}`;
  const database = createDb(url.toString(), () => undefined);
  if (migrated) await migrate(database.pool);
  return {
    ...database,
    url: url.toString(),
    drop: async () => {
      await database.close();
      await onServer(`DROP DATABASE ${name} WITH (FORCE)`);
    },
  };
}

function one<T>(rows: T[]): T {
  const [row] = rows;
  if (row === undefined) throw new Error('seed insert returned no row');
  return row;
}

/** A person with one agent. Encrypted columns hold placeholder bytes. */
export async function seedAgent({ db }: Database): Promise<{ personId: string; agentId: string }> {
  const person = one(
    await db
      .insert(persons)
      .values({ emailEnc: randomBytes(16), emailHash: randomBytes(32), displayNameEnc: randomBytes(16) })
      .returning({ id: persons.id }),
  );
  const agent = one(
    await db.insert(agents).values({ personId: person.id, name: 'Test agent' }).returning({ id: agents.id }),
  );
  return { personId: person.id, agentId: agent.id };
}

export async function seedPermission(
  { db }: Database,
  owner: { personId: string; agentId: string },
): Promise<{ permissionId: string; permissionVersionId: string }> {
  const permission = one(await db.insert(permissions).values(owner).returning({ id: permissions.id }));
  const version = one(
    await db
      .insert(permissionVersions)
      .values({
        permissionId: permission.id,
        version: 1,
        currency: 'INR',
        perPaymentMax: 100_000,
        period: 'month',
        periodLimit: 500_000,
        timezone: 'Asia/Kolkata',
        validFrom: new Date('2026-01-01T00:00:00Z'),
        validTo: new Date('2030-01-01T00:00:00Z'),
        approvalThreshold: 50_000,
      })
      .returning({ id: permissionVersions.id }),
  );
  return { permissionId: permission.id, permissionVersionId: version.id };
}

/** A valid payment row; override what the test cares about. */
export function paymentFixture(
  owner: { personId: string; agentId: string },
  overrides: Partial<NewPayment> = {},
): NewPayment {
  return {
    ...owner,
    idempotencyKey: randomBytes(12).toString('hex'),
    requestHash: randomBytes(32),
    merchantRef: 'freshmart',
    merchantName: 'FreshMart',
    category: 'groceries',
    amount: 4_000,
    currency: 'INR',
    purpose: 'Refill order',
    state: 'AUTHORIZED',
    ...overrides,
  };
}
