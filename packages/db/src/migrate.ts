import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';

export const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');
const MIN_SERVER_VERSION = 180000;

/** Applies pending *.sql files in name order, all in one transaction. Returns their names. */
export async function migrate(pool: pg.Pool, dir = MIGRATIONS_DIR): Promise<string[]> {
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
  const client = await pool.connect();
  try {
    const version = await client.query<{ server_version_num: string }>('SHOW server_version_num');
    if (Number(version.rows[0]?.server_version_num) < MIN_SERVER_VERSION) {
      throw new Error('HIAB requires PostgreSQL 18 or newer');
    }

    await client.query('BEGIN');
    // Two processes starting at once must not both apply migrations.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('hiab_migrations'))");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = await client.query<{ name: string; checksum: string }>('SELECT name, checksum FROM schema_migrations');
    const applied = new Map(done.rows.map((row) => [row.name, row.checksum]));

    for (const name of applied.keys()) {
      if (!files.includes(name)) throw new Error(`Applied migration ${name} is missing`);
    }

    const ran: string[] = [];
    for (const name of files) {
      // Line endings are normalised so a Windows checkout does not look like an edit.
      const body = (await readFile(join(dir, name), 'utf8')).replaceAll('\r\n', '\n');
      const checksum = createHash('sha256').update(body).digest('hex');
      const previous = applied.get(name);
      if (previous !== undefined) {
        if (previous !== checksum) throw new Error(`Applied migration ${name} has been edited; add a new one instead`);
        continue;
      }
      await client.query(body);
      await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [name, checksum]);
      ran.push(name);
    }

    await client.query('COMMIT');
    return ran;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
