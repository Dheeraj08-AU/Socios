import { randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { persons, sessions, type Db, type Tx } from '#db';
import { sha256 } from '#crypto';

/** How long a sign-in lasts. PLACEHOLDER (PLACEHOLDERS.md P-14). */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const SESSION_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export type SessionAuth = { sessionId: string; personId: string };

/**
 * Starts a session and returns the cookie value. Only its hash is stored, so a database copy
 * cannot be used to sign in.
 */
export async function startSession(tx: Tx, personId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await tx.insert(sessions).values({ personId, tokenHash: sha256(token), expiresAt });
  return { token, expiresAt };
}

/** The session for a cookie value, or null if it is unknown, ended, expired or its account is closed. */
export async function authenticateSession(db: Db | Tx, token: string): Promise<SessionAuth | null> {
  if (!SESSION_TOKEN.test(token)) return null;
  const [row] = await db
    .select({ sessionId: sessions.id, personId: sessions.personId })
    .from(sessions)
    .innerJoin(persons, eq(persons.id, sessions.personId))
    .where(
      and(
        eq(sessions.tokenHash, sha256(token)),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, sql`now()`),
        eq(persons.status, 'active'),
      ),
    );
  return row ?? null;
}

/** Signs out. Unknown or already ended sessions are ignored. */
export async function endSession(db: Db | Tx, token: string): Promise<void> {
  if (!SESSION_TOKEN.test(token)) return;
  await db
    .update(sessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(sessions.tokenHash, sha256(token)), isNull(sessions.revokedAt)));
}
