import { approvals, outbox, type Tx } from '#db';
import { hashCanonical } from '#crypto';
import { createChallenge } from '#identity';
import { audit } from '#audit';

/** How long a person has to answer an approval request. PLACEHOLDER (PLACEHOLDERS.md P-17). */
export const APPROVAL_TTL_MS = 15 * 60 * 1000;

/** Exactly what an approval approves. A change to any of it needs a new request (FR-019). */
export type ApprovedIntent = {
  paymentId: string;
  merchantRef: string;
  merchantName: string;
  merchantVerified: boolean;
  category: string | null;
  amount: number;
  currency: string;
  purpose: string;
};

export function intentHash(intent: ApprovedIntent): Buffer {
  return hashCanonical({ approve: intent });
}

/**
 * Opens an approval request for a PENDING_APPROVAL payment, with the passkey challenge that must
 * answer it: single use, bound to the exact intent, expiring with the request.
 */
export async function openApproval(tx: Tx, personId: string, intent: ApprovedIntent): Promise<{ approvalId: string; expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + APPROVAL_TTL_MS);
  const hash = intentHash(intent);
  const [row] = await tx.insert(approvals).values({ paymentId: intent.paymentId, intentHash: hash, expiresAt }).returning({ id: approvals.id });
  if (!row) throw new Error('approval insert returned no row');
  await createChallenge(tx, { purpose: 'approval', personId, binding: hash, expiresAt });
  await outbox.add(tx, {
    kind: 'approval.requested',
    personId,
    dedupeKey: `approval.requested:${row.id}`,
    data: { approvalId: row.id, paymentId: intent.paymentId, expiresAt: expiresAt.toISOString() },
  });
  await audit(tx, {
    personId,
    actor: 'system:policy',
    action: 'approval.requested',
    subject: `approval:${row.id}`,
    data: { paymentId: intent.paymentId, expiresAt: expiresAt.toISOString() },
  });
  return { approvalId: row.id, expiresAt };
}
