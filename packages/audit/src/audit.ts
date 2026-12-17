import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { auditLog, type Db, type Tx } from '#db';
import { canonicalJson, decryptField, encryptField, hashCanonical } from '#crypto';
import { auditActionSchema, auditActorSchema, auditSubjectSchema, type AuditAction } from '#shared';

/** Largest `data` accepted, as canonical JSON. Audit entries record facts and references, not documents. */
const MAX_DATA_BYTES = 64 * 1024;

export type AuditInput = {
  personId: string;
  /** `person:<id>`, `agent:<id>` or `system:<component>`. */
  actor: string;
  action: AuditAction;
  /** `<kind>:<id>`, for example `payment:<id>`. */
  subject: string;
  /**
   * Details, encrypted at rest. Plain JSON only (see `canonicalJson`). Record references and
   * decisions, never secrets: no tokens, keys, passwords or card data.
   */
  data?: unknown;
};

export type AuditEntry = {
  id: string;
  seq: number;
  at: Date;
  personId: string;
  actor: string;
  action: string;
  subject: string;
  data?: unknown;
};

/** The encryption context for an entry's data: bound to its person, so it cannot move to another. */
export const dataContext = (personId: string) => `audit_log.data:${personId}`;

/**
 * The hash that links an entry into its person's chain. It covers the previous hash, every column
 * and the decrypted data, so verification catches any change, including one to `data_enc`.
 */
export function entryHash(entry: {
  prevHash: Buffer | null;
  personId: string;
  at: Date;
  actor: string;
  action: string;
  subject: string;
  data?: unknown;
}): Buffer {
  return hashCanonical({
    v: 1,
    prev: entry.prevHash?.toString('hex') ?? null,
    personId: entry.personId,
    at: entry.at.toISOString(),
    actor: entry.actor,
    action: entry.action,
    subject: entry.subject,
    ...(entry.data === undefined ? {} : { data: entry.data }),
  });
}

/**
 * Appends an entry to the person's audit chain inside the caller's transaction, so it is recorded
 * exactly when the change it describes commits.
 *
 * Appends for one person queue on a transaction-scoped lock until the earlier one commits. Call it
 * near the end of the transaction to hold that lock briefly. Under REPEATABLE READ or SERIALIZABLE,
 * a transaction that read data before calling this may see a stale chain end; the database then
 * refuses the fork (unique violation) rather than recording it.
 */
export async function audit(tx: Tx, input: AuditInput): Promise<void> {
  const actor = auditActorSchema.parse(input.actor);
  const action = auditActionSchema.parse(input.action);
  const subject = auditSubjectSchema.parse(input.subject);
  let dataJson: string | undefined;
  if (input.data !== undefined) {
    dataJson = canonicalJson(input.data);
    if (Buffer.byteLength(dataJson) > MAX_DATA_BYTES) throw new RangeError('audit data is too large');
  }
  // Encrypt before taking the lock: it may call a key service.
  const dataEnc = dataJson === undefined ? null : await encryptField(dataJson, dataContext(input.personId));

  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`hiab_audit:${input.personId}`}, 0))`);
  const [last] = await tx
    .select({ hash: auditLog.hash })
    .from(auditLog)
    .where(eq(auditLog.personId, input.personId))
    .orderBy(desc(auditLog.seq))
    .limit(1);

  const prevHash = last?.hash ?? null;
  const at = new Date();
  const data = dataJson === undefined ? undefined : (JSON.parse(dataJson) as unknown);
  await tx.insert(auditLog).values({
    personId: input.personId,
    createdAt: at,
    actor,
    action,
    subject,
    dataEnc,
    prevHash,
    hash: entryHash({ prevHash, personId: input.personId, at, actor, action, subject, data }),
  });
}

type Row = typeof auditLog.$inferSelect;

async function toEntry(row: Row): Promise<AuditEntry> {
  const entry: AuditEntry = {
    id: row.id,
    seq: row.seq,
    at: row.createdAt,
    personId: row.personId,
    actor: row.actor,
    action: row.action,
    subject: row.subject,
  };
  if (row.dataEnc) entry.data = JSON.parse(await decryptField(row.dataEnc, dataContext(row.personId))) as unknown;
  return entry;
}

/**
 * A person's audit entries, oldest first, decrypted. Page with `afterSeq` (the last `seq` seen).
 * Pass `subject` for everything recorded about one payment, permission or case (FR-030).
 * Callers must already have checked that the reader may see this person's history.
 */
export async function listAudit(
  db: Db | Tx,
  personId: string,
  options: { subject?: string; afterSeq?: number; limit?: number } = {},
): Promise<AuditEntry[]> {
  const limit = options.limit ?? 50;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError('limit must be 1 to 500');
  const rows = await db
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.personId, personId),
        options.subject === undefined ? undefined : eq(auditLog.subject, auditSubjectSchema.parse(options.subject)),
        options.afterSeq === undefined ? undefined : gt(auditLog.seq, options.afterSeq),
      ),
    )
    .orderBy(asc(auditLog.seq))
    .limit(limit);
  return Promise.all(rows.map(toEntry));
}

/**
 * The newest entry's position and hash. Copy it somewhere the database's users cannot change
 * (PLACEHOLDERS.md P-11): the chain alone cannot show that its newest entries were removed.
 */
export async function auditHead(db: Db | Tx, personId: string): Promise<{ seq: number; hash: Buffer } | null> {
  const [row] = await db
    .select({ seq: auditLog.seq, hash: auditLog.hash })
    .from(auditLog)
    .where(eq(auditLog.personId, personId))
    .orderBy(desc(auditLog.seq))
    .limit(1);
  return row ?? null;
}
