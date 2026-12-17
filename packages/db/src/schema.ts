// Typed view of migrations/*.sql. The SQL is authoritative for constraints and triggers;
// test/schema.test.ts fails if the columns here and in the database drift apart.
import { sql } from 'drizzle-orm';
import { bigint, boolean, customType, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { PaymentState, Reason } from '#shared';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => time('created_at').notNull().defaultNow();
/** Money in minor units. The database keeps it within the safe integer range. */
const minor = (name: string) => bigint(name, { mode: 'number' });

export const persons = pgTable('persons', {
  id: id(),
  createdAt: createdAt(),
  emailEnc: bytea('email_enc').notNull(),
  emailHash: bytea('email_hash').notNull(),
  displayNameEnc: bytea('display_name_enc').notNull(),
  status: text('status', { enum: ['active', 'closed'] }).notNull().default('active'),
  memoryEnabled: boolean('memory_enabled').notNull().default(false),
});

export const passkeys = pgTable('passkeys', {
  id: id(),
  createdAt: createdAt(),
  personId: uuid('person_id').notNull(),
  credentialId: text('credential_id').notNull(),
  publicKey: bytea('public_key').notNull(),
  counter: bigint('counter', { mode: 'number' }).notNull().default(0),
  transports: text('transports').array().notNull().default([]),
  lastUsedAt: time('last_used_at'),
});

export const sessions = pgTable('sessions', {
  id: id(),
  createdAt: createdAt(),
  personId: uuid('person_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  expiresAt: time('expires_at').notNull(),
  revokedAt: time('revoked_at'),
});

export const passkeyChallenges = pgTable('passkey_challenges', {
  id: id(),
  createdAt: createdAt(),
  challenge: text('challenge').notNull(),
  purpose: text('purpose').notNull(),
  personId: uuid('person_id'),
  binding: bytea('binding'),
  expiresAt: time('expires_at').notNull(),
  usedAt: time('used_at'),
});

export const agents = pgTable('agents', {
  id: id(),
  createdAt: createdAt(),
  personId: uuid('person_id').notNull(),
  name: text('name').notNull(),
  status: text('status', { enum: ['active', 'disabled'] }).notNull().default('active'),
});

export const agentTokens = pgTable('agent_tokens', {
  id: id(),
  createdAt: createdAt(),
  agentId: uuid('agent_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  expiresAt: time('expires_at').notNull(),
  revokedAt: time('revoked_at'),
});

export const permissions = pgTable('permissions', {
  id: id(),
  createdAt: createdAt(),
  personId: uuid('person_id').notNull(),
  agentId: uuid('agent_id').notNull(),
  status: text('status', { enum: ['active', 'revoked'] }).notNull().default('active'),
});

export const permissionVersions = pgTable('permission_versions', {
  id: id(),
  createdAt: createdAt(),
  permissionId: uuid('permission_id').notNull(),
  version: integer('version').notNull(),
  currency: text('currency').notNull(),
  perPaymentMax: minor('per_payment_max').notNull(),
  period: text('period', { enum: ['day', 'week', 'month'] }),
  periodLimit: minor('period_limit'),
  timezone: text('timezone').notNull(),
  validFrom: time('valid_from').notNull(),
  validTo: time('valid_to').notNull(),
  merchantMode: text('merchant_mode', { enum: ['allow', 'block', 'any'] }).notNull().default('any'),
  merchants: text('merchants').array().notNull().default([]),
  categoryMode: text('category_mode', { enum: ['allow', 'block', 'any'] }).notNull().default('any'),
  categories: text('categories').array().notNull().default([]),
  approvalThreshold: minor('approval_threshold').notNull(),
  strictMetadata: boolean('strict_metadata').notNull().default(false),
});

export const budgetPeriods = pgTable('budget_periods', {
  id: id(),
  createdAt: createdAt(),
  permissionId: uuid('permission_id').notNull(),
  periodStart: time('period_start').notNull(),
  periodEnd: time('period_end').notNull(),
  limitAmount: minor('limit_amount'),
  reserved: minor('reserved').notNull().default(0),
  settled: minor('settled').notNull().default(0),
});

export const payments = pgTable('payments', {
  id: id(),
  createdAt: createdAt(),
  updatedAt: time('updated_at').notNull().defaultNow(),
  personId: uuid('person_id').notNull(),
  agentId: uuid('agent_id').notNull(),
  permissionVersionId: uuid('permission_version_id'),
  idempotencyKey: text('idempotency_key').notNull(),
  requestHash: bytea('request_hash').notNull(),
  merchantRef: text('merchant_ref').notNull(),
  merchantName: text('merchant_name').notNull(),
  merchantVerified: boolean('merchant_verified').notNull().default(false),
  category: text('category'),
  amount: minor('amount').notNull(),
  currency: text('currency').notNull(),
  purpose: text('purpose').notNull(),
  state: text('state').$type<PaymentState>().notNull(),
  reasons: jsonb('reasons').$type<Reason[]>().notNull().default([]),
  provider: text('provider'),
  providerRef: text('provider_ref'),
});

export const merchants = pgTable('merchants', {
  id: id(),
  createdAt: createdAt(),
  ref: text('ref').notNull(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  provider: text('provider').notNull(),
  payeeRef: text('payee_ref').notNull(),
  status: text('status', { enum: ['active', 'disabled'] }).notNull().default('active'),
});

export const paymentEvents = pgTable('payment_events', {
  id: id(),
  createdAt: createdAt(),
  paymentId: uuid('payment_id').notNull(),
  fromState: text('from_state').$type<PaymentState>(),
  toState: text('to_state').$type<PaymentState>().notNull(),
  source: text('source').notNull(),
  detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
});

export const reservations = pgTable('reservations', {
  id: id(),
  createdAt: createdAt(),
  budgetPeriodId: uuid('budget_period_id').notNull(),
  paymentId: uuid('payment_id').notNull(),
  amount: minor('amount').notNull(),
  state: text('state', { enum: ['RESERVED', 'SETTLED', 'RELEASED'] }).notNull().default('RESERVED'),
});

export const approvals = pgTable('approvals', {
  id: id(),
  createdAt: createdAt(),
  paymentId: uuid('payment_id').notNull(),
  intentHash: bytea('intent_hash').notNull(),
  state: text('state', { enum: ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'] })
    .notNull()
    .default('PENDING'),
  expiresAt: time('expires_at').notNull(),
  resolvedAt: time('resolved_at'),
  assertionRef: text('assertion_ref'),
});

export const stopStates = pgTable('stop_states', {
  id: id(),
  createdAt: createdAt(),
  personId: uuid('person_id').notNull(),
  agentId: uuid('agent_id'),
  stopped: boolean('stopped').notNull().default(false),
  version: integer('version').notNull().default(0),
});

export const evidence = pgTable('evidence', {
  id: id(),
  createdAt: createdAt(),
  paymentId: uuid('payment_id').notNull(),
  jti: uuid('jti').notNull(),
  keyId: text('key_id').notNull(),
  jwsEnc: bytea('jws_enc').notNull(),
  expiresAt: time('expires_at').notNull(),
  consumedAt: time('consumed_at'),
  revokedAt: time('revoked_at'),
});

export const auditLog = pgTable('audit_log', {
  id: id(),
  createdAt: createdAt(),
  seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
  personId: uuid('person_id').notNull(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  subject: text('subject').notNull(),
  dataEnc: bytea('data_enc'),
  prevHash: bytea('prev_hash'),
  hash: bytea('hash').notNull(),
});

export const outboxEvents = pgTable('outbox', {
  id: id(),
  createdAt: createdAt(),
  kind: text('kind').notNull(),
  personId: uuid('person_id').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  dedupeKey: text('dedupe_key').notNull(),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: time('next_attempt_at').notNull().defaultNow(),
  doneAt: time('done_at'),
});

export const recurring = pgTable('recurring', {
  id: id(),
  createdAt: createdAt(),
  personId: uuid('person_id').notNull(),
  agentId: uuid('agent_id').notNull(),
  merchantRef: text('merchant_ref').notNull(),
  amount: minor('amount'),
  currency: text('currency'),
  frequency: text('frequency'),
  nextChargeAt: time('next_charge_at'),
  providerRefEnc: bytea('provider_ref_enc'),
  status: text('status').notNull(),
  cancellationStatus: text('cancellation_status', {
    enum: ['none', 'requested', 'confirmed', 'manual_action_needed'],
  })
    .notNull()
    .default('none'),
});

export const cases = pgTable('cases', {
  id: id(),
  createdAt: createdAt(),
  personId: uuid('person_id').notNull(),
  paymentId: uuid('payment_id'),
  kind: text('kind').notNull(),
  state: text('state', { enum: ['open', 'investigating', 'resolved'] }).notNull().default('open'),
  providerTxnEnc: bytea('provider_txn_enc'),
});

export const notifications = pgTable('notifications', {
  id: id(),
  createdAt: createdAt(),
  personId: uuid('person_id').notNull(),
  caseId: uuid('case_id'),
  channel: text('channel').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  link: text('link').notNull(),
  state: text('state').notNull(),
  attempts: integer('attempts').notNull().default(0),
  readAt: time('read_at'),
});

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: id(),
  createdAt: createdAt(),
  personId: uuid('person_id').notNull(),
  endpointEnc: bytea('endpoint_enc').notNull(),
  keysEnc: bytea('keys_enc').notNull(),
});

export const allTables = [
  persons, passkeys, agents, agentTokens, permissions, permissionVersions, budgetPeriods, payments,
  paymentEvents, reservations, approvals, stopStates, evidence, auditLog, outboxEvents, recurring,
  cases, notifications, pushSubscriptions, merchants, sessions, passkeyChallenges,
] as const;
