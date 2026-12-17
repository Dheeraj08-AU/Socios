# HIAB — Data Model

Version 0.1 (draft) · PostgreSQL 18 or newer. The schema is in `packages/db/migrations`. All tables have `id` (UUIDv7) and `created_at`. 🔒 = encrypted field.

**A** owns all migrations in `packages/db`; C asks for changes to its tables.

| Written by | Tables |
|---|---|
| A | merchants, persons, passkeys, agents, agent_tokens, permissions, permission_versions, budget_periods, reservations, approvals, stop_states, evidence, audit_log |
| C | recurring, cases, notifications |
| Both, by state or kind | payments, payment_events, outbox |
| API for B's actions | push_subscriptions (C) |

| Table | Key columns | Notes |
|---|---|---|
| persons | email 🔒, email_hash, display_name 🔒, status, memory_enabled | Keyed hash keeps email unique without readable text |
| passkeys | person_id, credential_id, public_key, counter | |
| agents | person_id, name, status | |
| agent_tokens | agent_id, token_hash, expires_at, revoked_at | Only the hash is stored |
| permissions | person_id, agent_id, status | |
| permission_versions | permission_id, version, currency, per_payment_max, period, period_limit, timezone, valid_from, valid_to, merchant_mode, merchants, category_mode, categories, approval_threshold, strict_metadata | Immutable |
| budget_periods | permission_id, period_start, period_end, limit, reserved, settled | Locked during evaluation |
| reservations | budget_period_id, payment_id, amount, state | One per payment |
| payments | person_id, agent_id, permission_version_id, idempotency_key, request_hash, merchant_ref, merchant_name, merchant_verified, category, amount, currency, purpose, state, reasons, provider, provider_ref | Unique (agent_id, idempotency_key) |
| merchants | ref, name, category, provider, payee_ref, status | Trusted list; agents never write to it |
| payment_events | payment_id, from_state, to_state, source, detail | Append-only |
| approvals | payment_id, intent_hash, state, expires_at, resolved_at, assertion_ref | |
| stop_states | person_id, agent_id (nullable), stopped, version | |
| evidence | payment_id, jti, key_id, jws 🔒, expires_at, consumed_at, revoked_at | |
| recurring | person_id, agent_id, merchant_ref, amount, currency, frequency, next_charge_at, provider_ref 🔒, status, cancellation_status | |
| cases | person_id, payment_id (nullable), kind, state, provider_txn 🔒 | |
| notifications | person_id, case_id, channel, title, body, link, state, attempts, read_at | |
| sessions | person_id, token_hash, expires_at, revoked_at | Only a hash of the cookie value |
| passkey_challenges | challenge, purpose, person_id, binding, expires_at, used_at | Single use; `binding` is a hash of what is approved |
| audit_log | person_id, actor, action, subject, data 🔒, prev_hash, hash | Append-only, hash-chained per person; unique (person_id, prev_hash) |
| push_subscriptions | person_id, endpoint 🔒, keys 🔒 | For web push |
| outbox | kind, person_id, payload, dedupe_key, attempts, done_at | Provider, memory, notification side effects |

## Constraints

- A database trigger stops `reserved + settled` growing past the limit. Lowering a limit below current use is allowed.
- Amounts are `bigint` minor units, greater than zero.
- The application role cannot `UPDATE` or `DELETE` `payment_events` or `audit_log`. The one exception is rewriting `audit_log.data_enc` during key rotation; every other column stays fixed.
- Every person-owned query filters by `person_id`; row-level security backs it up.

## Retention

Periods are undecided (OQ-11). Financial and audit records may have legal minimums that override a deletion request; define this before production.
