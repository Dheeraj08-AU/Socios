import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { agents, agentTokens, outbox, persons, sessions, type Db, type Tx } from '#db';
import { decryptField, encryptField, keyedHash } from '#crypto';
import { audit } from '#audit';
import { HiabError, safeText } from '#shared';

/** Trimmed, NFC and lowercased, so the same address always has the same lookup hash. */
export function normaliseEmail(email: string): string {
  return email.trim().normalize('NFC').toLowerCase();
}

export const emailSchema = z.string().max(320).transform(normaliseEmail).pipe(z.email().max(254));
export const displayNameSchema = safeText(100);

/** Parses input with a schema, turning a validation failure into INVALID_INPUT. */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HiabError('INVALID_INPUT', `${what} is not valid`, { cause: result.error });
  return result.data;
}

export const emailContext = (personId: string) => `persons.email:${personId}`;
export const displayNameContext = (personId: string) => `persons.display_name:${personId}`;
export const emailLookupHash = (email: string) => keyedHash('email', normaliseEmail(email));

export type Person = {
  id: string;
  email: string;
  displayName: string;
  status: 'active' | 'closed';
  memoryEnabled: boolean;
  createdAt: Date;
};

/** The ID of the account with this email, if there is one. */
export async function findPersonByEmail(db: Db | Tx, email: string): Promise<string | null> {
  const [row] = await db
    .select({ id: persons.id })
    .from(persons)
    .where(eq(persons.emailHash, emailLookupHash(parseInput(emailSchema, email, 'Email'))));
  return row?.id ?? null;
}

/** Creates an account. Its email and name are stored encrypted; the email is found by keyed hash. */
export async function createPerson(tx: Tx, input: { email: string; displayName: string }): Promise<string> {
  const email = parseInput(emailSchema, input.email, 'Email');
  const displayName = parseInput(displayNameSchema, input.displayName, 'Name');
  if ((await findPersonByEmail(tx, email)) !== null) {
    throw new HiabError('STATE_CONFLICT', 'An account with this email already exists');
  }

  // The ID is needed first: it is part of each encrypted value's context.
  const { rows } = await tx.execute<{ id: string }>(sql`SELECT uuidv7() AS id`);
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('uuidv7() returned no row');
  await tx.insert(persons).values({
    id,
    emailEnc: await encryptField(email, emailContext(id)),
    emailHash: emailLookupHash(email),
    displayNameEnc: await encryptField(displayName, displayNameContext(id)),
  });
  await audit(tx, { personId: id, actor: `person:${id}`, action: 'account.created', subject: `person:${id}` });
  return id;
}

export async function getPerson(db: Db | Tx, personId: string): Promise<Person> {
  const [row] = await db.select().from(persons).where(eq(persons.id, personId));
  if (!row) throw new HiabError('NOT_FOUND', 'Account not found');
  return {
    id: row.id,
    email: await decryptField(row.emailEnc, emailContext(row.id)),
    displayName: await decryptField(row.displayNameEnc, displayNameContext(row.id)),
    status: row.status,
    memoryEnabled: row.memoryEnabled,
    createdAt: row.createdAt,
  };
}

/** Turns memory (Hindsight) on or off for the person. Off by default (PLACEHOLDERS.md P-03). */
export async function setMemoryEnabled(tx: Tx, personId: string, enabled: boolean): Promise<void> {
  const updated = await tx
    .update(persons)
    .set({ memoryEnabled: enabled })
    .where(and(eq(persons.id, personId), eq(persons.status, 'active')))
    .returning({ id: persons.id });
  if (updated.length === 0) throw new HiabError('NOT_FOUND', 'Account not found');
  await audit(tx, {
    personId,
    actor: `person:${personId}`,
    action: enabled ? 'account.memory_enabled' : 'account.memory_disabled',
    subject: `person:${personId}`,
  });
}

/**
 * Closes an account: signs out every session, revokes every agent token and disables every agent,
 * then queues `account.closed` so C's worker deletes the person's memory. Records stay for audit.
 * Safe to call twice.
 */
export async function closeAccount(tx: Tx, personId: string): Promise<void> {
  const [person] = await tx
    .select({ status: persons.status })
    .from(persons)
    .where(eq(persons.id, personId))
    .for('update');
  if (!person) throw new HiabError('NOT_FOUND', 'Account not found');
  if (person.status === 'closed') return;

  await tx.update(persons).set({ status: 'closed', memoryEnabled: false }).where(eq(persons.id, personId));
  await tx
    .update(sessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(sessions.personId, personId), isNull(sessions.revokedAt)));
  const owned = tx.select({ id: agents.id }).from(agents).where(eq(agents.personId, personId));
  await tx
    .update(agentTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(inArray(agentTokens.agentId, owned), isNull(agentTokens.revokedAt)));
  await tx.update(agents).set({ status: 'disabled' }).where(eq(agents.personId, personId));
  await outbox.add(tx, { kind: 'account.closed', personId, dedupeKey: `account.closed:${personId}`, data: {} });
  await audit(tx, { personId, actor: `person:${personId}`, action: 'account.closed', subject: `person:${personId}` });
}
