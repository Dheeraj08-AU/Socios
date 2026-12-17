import type { Db, Tx } from './client.ts';

/** PostgreSQL error code of an error or anything it wraps. */
export function pgErrorCode(error: unknown): string | undefined {
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    const code = (current as Error & { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

const RETRYABLE = new Set([
  '40001', // serialization_failure
  '40P01', // deadlock_detected
]);

/**
 * Runs `body` in one transaction, retrying if PostgreSQL aborted it for concurrency.
 * The body may run more than once, so it must not call anything outside the database:
 * queue external work with outbox.add instead.
 */
export async function withTx<T>(db: Db, body: (tx: Tx) => Promise<T>, maxAttempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(body);
    } catch (error) {
      const code = pgErrorCode(error);
      if (attempt >= maxAttempts || code === undefined || !RETRYABLE.has(code)) throw error;
    }
  }
}
