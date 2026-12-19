# HIAB — System Design

Version 0.1 (draft) · 17 December 2026 · Components are defined in [architecture.md](architecture.md); ownership boundaries in [specs/integration.md](specs/integration.md)

| Section | Owner |
|---|---|
| 1 Payment flow | A up to `AUTHORIZED`, C after it |
| 2 Policy, 3 Budget, 5 Approval, 6 Kill switch, 8 Evidence | A |
| 4 States | A and C (split in the integration contract) |
| 7 Recovery, 9 Alerts, 10 Hindsight | C |
| Screens for any section | B |

## 1. Payment flow

```mermaid
sequenceDiagram
  participant A as Agent
  participant API
  participant DB
  participant W as Worker
  participant P as Provider
  A->>API: submit intent + idempotency key
  API->>API: validate, authenticate
  API->>DB: BEGIN, lock rows, evaluate policy
  alt deny
    API->>DB: record decision
    API-->>A: DENIED + reasons
  else approval required
    API->>DB: reserve budget, create approval request
    API-->>A: PENDING_APPROVAL
  else allow
    API->>DB: reserve budget, sign evidence, enqueue
    API-->>A: AUTHORIZED
  end
  W->>DB: lock, re-check, mark SUBMITTING, commit
  W->>P: create payment (idempotency key, evidence reference)
  P-->>W: result or webhook
  W->>DB: verify merchant, amount, currency; settle or release
```

## 2. Policy evaluation

A pure function with no network calls. Rules run in this order; the first denial wins, and all matched reasons are recorded.

1. Input valid and agent authenticated
2. Stop state (person, then agent)
3. Permission exists, covers this agent, is active and inside its validity window
4. Merchant rule, then category rule. A merchant not on an allow list is denied. A block-list or category rule that cannot be confirmed (unverified merchant, missing category) → approval required, or denied if the permission is set to strict
5. Currency and per-payment limit
6. Remaining period budget (limit − settled − reserved)
7. Approval rule (amount threshold, first-time merchant, recurring setup, provider-imposed rule)

Output: `ALLOW | DENY | APPROVAL_REQUIRED`, reason codes, permission version.

"First-time merchant" is computed from HIAB's own payment records (completed payments by the same person), not from memory recall. It applies only to merchants not on the trusted list (PLACEHOLDERS.md D-15).

When an agent has several permissions, the request is decided under the one that lets it go furthest (allow, then approval, then deny); ties go to the newest. Every denial is recorded, in rule order; when approval is needed, every reason to ask is recorded.

The code is `evaluate` and `decide` in `packages/policy/src/evaluate.ts`.

### Trusted merchants

The merchant ref, name and category in a payment request are only what the agent claims. A merchant is **verified** when its ref is on the trusted list (`merchants` table, status active).

- For a verified merchant, the name, category and payee come from the list. The agent's values are ignored.
- **Allow list:** only verified merchants can be on it, so an unverified merchant never matches and is denied (`MERCHANT_BLOCKED`). No approval is offered, so an agent cannot ask its way past the list.
- **Block list or category rule:** an unverified merchant could be a blocked shop using a different ref, or claim a false category. The rule cannot be confirmed: approval required (`MERCHANT_UNKNOWN` or `CATEGORY_UNKNOWN`), or denied if the permission is strict.
- People are shown when a merchant is unverified.

## 3. Budget safety

- Money is an integer in minor units with an ISO 4217 currency code.
- Each permission period has one `budget_periods` row. Evaluation takes `SELECT ... FOR UPDATE` on it, so concurrent requests queue.
- A reservation is created with the decision and ends exactly once: `SETTLED` or `RELEASED`.
- Period boundaries use the timezone stored on the permission: days start at local midnight, weeks on Monday, months on the 1st. A permission without a period limit has one budget period for its whole validity, so its spending is still tracked.
- The limit follows the permission's current version. Lowering it below what is used is allowed and blocks further spending.
- `(agent_id, idempotency_key)` is unique. A repeat returns the original result; the same key with different content returns a conflict.

Lock order everywhere: stop state → permission → budget period → payment. A fixed order avoids deadlocks.

## 4. Payment states

```mermaid
stateDiagram-v2
  [*] --> DENIED
  [*] --> PENDING_APPROVAL
  [*] --> AUTHORIZED
  PENDING_APPROVAL --> AUTHORIZED: approved and re-checked
  PENDING_APPROVAL --> CANCELLED: rejected, expired, stopped
  AUTHORIZED --> CANCELLED: stopped, revoked, expired
  AUTHORIZED --> SUBMITTING
  SUBMITTING --> SUCCEEDED
  SUBMITTING --> FAILED
  SUBMITTING --> UNKNOWN: timeout or crash
  UNKNOWN --> SUCCEEDED: status query or webhook
  UNKNOWN --> FAILED: status query or webhook
  UNKNOWN --> NEEDS_REVIEW: cannot be resolved
  NEEDS_REVIEW --> SUCCEEDED: manual resolution
  NEEDS_REVIEW --> FAILED: manual resolution
  SUCCEEDED --> REFUND_PENDING
  REFUND_PENDING --> REFUNDED
  REFUND_PENDING --> SUCCEEDED: refund failed
```

Reservations are held in `PENDING_APPROVAL`, `AUTHORIZED`, `SUBMITTING`, `UNKNOWN` and `NEEDS_REVIEW`.

## 5. Human approval

- The request shows amount, merchant, purpose, and why approval is needed. Agent-supplied text is labelled as such and rendered as plain text.
- Approval needs a fresh passkey assertion bound to a hash of the exact intent.
- Default expiry 15 minutes (to be validated). Expiry and silence mean no.
- After approval the full policy runs again. A change in merchant, amount or currency needs a new request.

## 6. Kill switch

- `stop_states` holds a row per person and per agent with a version number. Activating it takes `FOR UPDATE` on the row.
- The worker takes a share lock on the same row in the transaction that moves a payment to `SUBMITTING`. After the stop commits, no further payment can start.
- In the same operation: cancel pending approvals and unsent payments, release their reservations, invalidate unused evidence.
- Payments already `SUBMITTING` or `UNKNOWN` are listed as in flight, with cancellation requested only if the adapter supports it.
- Recurring arrangements are listed separately with their cancellation status. They are never shown as cancelled without provider confirmation.
- Reactivation needs a passkey. Revoked permissions stay revoked, cancelled payments stay cancelled, and each new request is evaluated again. Lifting the person-wide stop does not lift a stop on one agent.
- Disabling an agent or closing an account also cancels its unsent payments (`disableAgentAndCancel`, `closeAccountWithStop` in `packages/policy`).
- The kill switch does not depend on the agent, Hindsight or the job queue.

## 7. Recovery and rollback

| Failure | Handling |
|---|---|
| Crash before decision commit | Nothing happened; agent retries with the same key |
| Crash after commit, before provider call | Job is in the database; worker resumes and re-checks |
| Crash or lost response during provider call | Recovery job moves stale `SUBMITTING` to `UNKNOWN`, queries the provider by HIAB reference; never blindly resubmits |
| Provider unreachable | Retry status queries with backoff; keep reservation; alert after a limit |
| Insufficient funds | `FAILED`, reservation released, person alerted |
| Budget exhausted | `DENIED` with remaining amount |
| Agent out of usage credits | Payment continues under HIAB; result stays retrievable by idempotency key; unanswered approvals expire |
| Webhook lost or out of order | Periodic reconciliation; state transitions are one-way and checked |
| Wrong amount or merchant returned | Alert, case opened, void or refund if supported |
| Database unavailable | No authorizations |
| Hindsight unavailable or out of credit (HTTP 402) | Payments unaffected; memory writes wait in the outbox; the UI says context is unavailable |

If a provider offers no idempotency and no lookup by reference, `UNKNOWN` payments go to `NEEDS_REVIEW` and are not retried.

## 8. Authorization evidence

Signed JWS (EdDSA) containing: `jti`, person and agent references, payment reference, merchant, amount, currency, permission ID and version, decision, approval reference, stop-state version, `iat`, `exp`, and key ID.

The verifier endpoint checks signature, expiry, revocation, stop version, exact field match and single use. The provider receives the evidence ID where it has a metadata field. This is not bank acceptance.

## 9. Alerts

A reconciliation job compares provider records with HIAB's: unknown, mismatched, duplicate and post-stop charges. Each opens a case (`OPEN → INVESTIGATING → RESOLVED`) and sends an in-app toast, web push and email. Messages contain no credentials. Undelivered alerts retry and stay visible in the list.

## 10. Where Hindsight is used

| Use | Operation | Affects decisions? |
|---|---|---|
| Remember outcomes, approvals, stated preferences | retain (async) | No |
| Give the agent context before it proposes a purchase | recall | No |
| Answer "what did I spend on travel, and why?" | reflect, shown beside database records | No |
| Hint that a request looks unusual | recall | May only add an approval step; off by default |

Details and data rules: [specs/hindsight.md](specs/hindsight.md).

## 11. Targets to validate

| Measure | Proposed target |
|---|---|
| Policy decision, p95, excluding provider and memory | under 300 ms |
| Kill switch takes effect | when its transaction commits; p95 under 1 s |
| Memory recall timeout | 2 s, then continue without it |
| Stale `SUBMITTING` detected | within 60 s |
| Alert dispatched after detection | within 60 s |

These are design targets, not measurements.
