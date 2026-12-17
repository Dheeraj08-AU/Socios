import { z } from 'zod';

/**
 * What the audit log records (FR-030, FR-041). PLACEHOLDER list (PLACEHOLDERS.md D-10): add an
 * action here, in the same change as the code that writes it, rather than using free text.
 */
export const AUDIT_ACTIONS = [
  // Agents and their tokens (A)
  'agent.registered',
  'agent.disabled',
  'agent.token_issued',
  'agent.token_revoked',
  // Permissions (A)
  'permission.granted',
  'permission.changed',
  'permission.revoked',
  'permission.expired',
  // Decisions, approvals, evidence (A)
  'payment.decided',
  'approval.requested',
  'approval.approved',
  'approval.rejected',
  'approval.expired',
  'evidence.issued',
  // Stop (A)
  'stop.activated',
  'stop.released',
  // Payment outcomes (C)
  'payment.submitted',
  'payment.succeeded',
  'payment.failed',
  'payment.unknown',
  'payment.needs_review',
  'payment.refund_requested',
  'payment.refunded',
  'recurring.cancel_requested',
  // Flagged transactions and cases (C)
  'case.opened',
  'case.updated',
  'case.resolved',
  // Account (A)
  'account.created',
  'account.signed_in',
  'account.passkey_added',
  'account.memory_enabled',
  'account.memory_disabled',
  'account.closed',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export const auditActionSchema = z.enum(AUDIT_ACTIONS);

/** Who did it: `person:<id>`, `agent:<id>` or `system:<component>`, for example `system:worker`. */
export const auditActorSchema = z.string().regex(/^(person|agent|system):[A-Za-z0-9._-]{1,64}$/);

/** What it was done to: `<kind>:<id>`, for example `payment:0193…` or `permission:0193…`. */
export const auditSubjectSchema = z.string().regex(/^[a-z][a-z_]{0,31}:[A-Za-z0-9._-]{1,128}$/);
