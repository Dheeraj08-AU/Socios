import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

export type Db = NodePgDatabase;
/** The handle passed to a transaction body. Functions taking a Tx must run inside withTx. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type Database = { db: Db; pool: pg.Pool; close: () => Promise<void> };

export function createDb(
  connectionString: string,
  onIdleError: (error: Error) => void = (error) => { console.error('database connection lost', error.message); },
): Database {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5_000,
    // Fail closed rather than let a payment decision hang on a lock.
    statement_timeout: 10_000,
    lock_timeout: 5_000,
    idle_in_transaction_session_timeout: 15_000,
  });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', onIdleError);
  return { db: drizzle(pool), pool, close: () => pool.end() };
}
