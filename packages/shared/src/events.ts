import { z } from 'zod';
import { PAYMENT_STATES } from './states.ts';
import { REASON_MESSAGES, type ReasonCode } from './reasons.ts';

const id = z.uuid();
const state = z.enum(PAYMENT_STATES);
const reasonSchema = z.strictObject({
  code: z.enum(Object.keys(REASON_MESSAGES) as [ReasonCode, ...ReasonCode[]]),
  message: z.string(),
});

/**
 * Outbox events (specs/integration.md section 4). Data carries IDs only, and the
 * schemas are strict so sensitive fields cannot be added by accident.
 */
export const eventDataSchemas = {
  'payment.authorized': z.strictObject({ paymentId: id }),
  'payment.decided': z.strictObject({ paymentId: id, state, reasons: z.array(reasonSchema) }),
  'approval.requested': z.strictObject({ approvalId: id, paymentId: id, expiresAt: z.iso.datetime() }),
  'approval.resolved': z.strictObject({
    approvalId: id,
    paymentId: id,
    result: z.enum(['approved', 'rejected', 'expired', 'cancelled']),
  }),
  'stop.activated': z.strictObject({ agentId: id.optional() }),
  'permission.changed': z.strictObject({ permissionId: id, version: z.number().int().positive() }),
  'payment.outcome': z.strictObject({ paymentId: id, state }),
  'case.opened': z.strictObject({ caseId: id, paymentId: id.optional() }),
  'account.closed': z.strictObject({}),
} as const;

export type EventKind = keyof typeof eventDataSchemas;

export type EventData<K extends EventKind> = z.infer<(typeof eventDataSchemas)[K]>;

export type Event<K extends EventKind = EventKind> = {
  kind: K;
  dedupeKey: string;
  personId: string;
  at: string;
  data: EventData<K>;
};
