import { and, asc, eq, gt } from 'drizzle-orm';
import { auditLog, type Db } from '#db';
import { KeyUnavailableError, constantTimeEqual, decryptField } from '#crypto';
import { dataContext, entryHash } from './audit.ts';

export type AuditVerification =
  | { ok: true; entries: number; head: { seq: number; hash: Buffer } | null }
  | {
      ok: false;
      /** The first entry that does not check out. */
      seq: number;
      /**
       * `broken-link`: it does not follow the entry before it (one was removed, reordered or inserted).
       * `altered`: its contents no longer match its hash.
       * `unreadable`: its data cannot be decrypted, for example because its key was revoked too early.
       */
      problem: 'broken-link' | 'altered' | 'unreadable';
      entries: number;
    };

/**
 * Walks a person's audit chain from the start and checks every link and hash.
 * Removing the newest entries leaves a valid shorter chain: compare `head` with a copy kept
 * elsewhere (`auditHead`, PLACEHOLDERS.md P-11) to catch that.
 */
export async function verifyAuditChain(
  db: Db,
  personId: string,
  options: { batchSize?: number } = {},
): Promise<AuditVerification> {
  const batchSize = options.batchSize ?? 500;
  let prevHash: Buffer | null = null;
  let lastSeq = 0;
  let entries = 0;
  let afterSeq: number | undefined;

  for (;;) {
    const rows = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.personId, personId), afterSeq === undefined ? undefined : gt(auditLog.seq, afterSeq)))
      .orderBy(asc(auditLog.seq))
      .limit(batchSize);

    for (const row of rows) {
      const fail = (problem: 'broken-link' | 'altered' | 'unreadable') =>
        ({ ok: false, seq: row.seq, problem, entries }) as const;

      const linked = prevHash === null ? row.prevHash === null : row.prevHash !== null && constantTimeEqual(row.prevHash, prevHash);
      if (!linked) return fail('broken-link');

      let data: unknown;
      if (row.dataEnc) {
        try {
          data = JSON.parse(await decryptField(row.dataEnc, dataContext(personId))) as unknown;
        } catch (error) {
          return fail(error instanceof KeyUnavailableError ? 'unreadable' : 'altered');
        }
      }
      const expected = entryHash({
        prevHash: row.prevHash,
        personId: row.personId,
        at: row.createdAt,
        actor: row.actor,
        action: row.action,
        subject: row.subject,
        data,
      });
      if (!constantTimeEqual(expected, row.hash)) return fail('altered');

      prevHash = row.hash;
      lastSeq = row.seq;
      entries += 1;
    }

    if (rows.length < batchSize) break;
    afterSeq = lastSeq;
  }

  return { ok: true, entries, head: prevHash === null ? null : { seq: lastSeq, hash: prevHash } };
}
