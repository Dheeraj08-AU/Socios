# HIAB — Integration Contract

Version 0.1 (draft) · 17 December 2026 · The boundaries between Persons A, B and C ([../WORKPLAN.md](../WORKPLAN.md)). The code version lives in `packages/shared`; change this file and that package together.

**A** = control and security backend · **B** = frontend · **C** = payments backend and Hindsight

## 1. Who owns what

| Folder | Owner | Exposes to others |
|---|---|---|
| `packages/shared` | A and C together | Types, Zod schemas, event names |
| `packages/db` | A | Schema, migrations, `withTx`, `outbox.add` |
| `packages/policy` | A | Permissions (grant, change, revoke, list), `evaluate`, reservation and stop functions |
| `packages/crypto` | A | Field encryption |
| `packages/evidence` (`#evidence`) | A | Evidence signing (Ed25519 JWS) and checking; `evidenceForPayment(db, paymentId)` gives C's worker the token to send; `verifyEvidence(db, token, { consume, expected })`; `publicJwks()` |
| `packages/audit` | A | `audit`, `listAudit`, `verifyAuditChain` |
| `packages/identity` | A | Accounts, passkeys, sessions, agents and agent tokens |
| `apps/api` (`#api`) | A | Fastify server (`npm run api:start`). `buildApi({ db, rp, memory, plugins })`; C passes route plugins of type `HiabPlugin = (app, context) => Promise<void>`, which get `context.session(request)`, `context.agent(request)`, `context.tx(fn)` and `context.limiter`. Machine routes (webhooks) set `config: { browser: false }` to skip the Origin check |
| `apps/mcp` | A | Agent tools over stdio: `HIAB_API_URL=… HIAB_AGENT_TOKEN=… npm run mcp:start`. Calls only the agent routes. `recall_context` calls C's `GET /agent/context?q=` and expects `{ available, items }`; until that route exists it answers `{ available: false, items: [] }` |
| `packages/providers` | C | Payment service, adapters, simulator, payment route plugin |
| `packages/memory` | C | `Memory` interface, memory route plugin |
| `apps/worker` | C | Runs all jobs, including functions A exports |
| `apps/web` | B | Screens, service worker |

No package imports from `apps/`. Only `packages/memory` imports the Hindsight client.

## 2. Shared types

```ts
type Money = { value: number; currency: string };          // integer minor units, ISO 4217
type PaymentState =
  | 'DENIED' | 'PENDING_APPROVAL' | 'AUTHORIZED' | 'CANCELLED'          // written by A
  | 'SUBMITTING' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN' | 'NEEDS_REVIEW'  // written by C
  | 'REFUND_PENDING' | 'REFUNDED';                                      // written by C
type Reason = { code: string; message: string };
type PaymentIntent = {
  merchant: { ref: string; name: string }; category?: string;
  amount: Money; purpose: string;
};
```

`AUTHORIZED → CANCELLED` is A's (stop, revoke, expiry). Both sides change state only through `transition(tx, paymentId, from, to, { source, detail?, reasons? })` in `packages/db`, which rejects a stale `from`. New payments are made with `createPayment(tx, payment, source)`.

Import shared code as `#shared` and database code as `#db` (aliases in the root `package.json`). The `Memory` interface and its `nullMemory` stub are in `#shared`.

## 3. Function contracts

```ts
// A provides, C calls
assertNotStopped(tx, personId, agentId): Promise<{ version: number }>;   // takes the share lock; throws STATE_CONFLICT when stopped
recheck(tx, paymentId, options?: { approved?: boolean }): Promise<{ ok: boolean; reasons: Reason[] }>;
settle(tx, paymentId): Promise<void>;                     // reservation → SETTLED
release(tx, paymentId): Promise<void>;                    // reservation → RELEASED
expireApprovals(db, limit?): Promise<number>;             // C's worker schedules it, e.g. every minute
encryptField(plain: string, context: string): Promise<Buffer>;   // context: the column, e.g. 'payments.provider_ref'
decryptField(data: Buffer, context: string): Promise<string>;
keyedHash(purpose: string, value: string): Buffer;               // for lookups on encrypted data
sha256(data: string | Uint8Array): Buffer;
hashCanonical(value: unknown): Buffer;                            // SHA-256 of RFC 8785 canonical JSON
audit(tx, entry: { personId: string; actor: string; action: AuditAction; subject: string; data?: unknown }): Promise<void>;

// C provides, A calls
interface Memory {
  recallContext(personId: string, query: string): Promise<{ available: boolean; items: string[] }>;
  unusualHint(personId: string, intent: PaymentIntent): Promise<boolean>;  // false on error or timeout
}
```

`audit` is imported from `#audit` and called in the same transaction as the change it records. `actor` is `person:<id>`, `agent:<id>` or `system:<component>`; `subject` is `<kind>:<id>`; `action` comes from `AUDIT_ACTIONS` in `#shared`, which C extends for payment outcomes and cases. `data` is encrypted and must not hold secrets.

The crypto functions are imported from `#crypto`. A value must be decrypted with the same `context` it was encrypted with, so a value copied to another column fails; add the row's owner (`'persons.email:' + personId`) where it is known before the insert. Keys come from the environment ([security.md](security.md)).

Permission requests use `permissionRequestSchema` from `#shared` (B's `GrantRequest`). A change must keep the same `agentId`; changing or revoking a permission that is not active returns `STATE_CONFLICT`. Payments HIAB cancels (revoke, stop, rejection, expiry) are announced as `payment.decided` with state `CANCELLED`.

`settle`, `release` and `recheck` are imported from `#policy`. `settle` and `release` take the budget period lock themselves and are safe to call twice; call them in the transaction that moves the payment to its final state. `recheck` uses the permission's current version: a payment that went through automatically fails if a rule changed since would now need approval. No `Memory` call happens inside a database transaction.

## 4. Events (database outbox)

Written in the same transaction as the change. Delivery is at-least-once, so consumers deduplicate on `dedupeKey`.

```ts
type Event<T> = { kind: string; dedupeKey: string; personId: string; at: string; data: T };
```

| Kind | Producer | Consumer | Data |
|---|---|---|---|
| `payment.authorized` | A | C: submit | `paymentId` |
| `payment.decided` | A | C: notify, remember | `paymentId, state, reasons` |
| `approval.requested` | A | C: notify | `approvalId, paymentId, expiresAt` |
| `approval.resolved` | A | C: remember | `approvalId, paymentId, result` |
| `stop.activated` | A | C: handle in-flight and recurring | `agentId?` |
| `permission.changed` | A | C: remember | `permissionId, version` |
| `payment.outcome` | C | C: notify, remember | `paymentId, state` |
| `case.opened` | C | C: notify | `caseId, paymentId?` |
| `account.closed` | A | C: delete memory | — |

Events carry IDs, not sensitive data.

## 5. HTTP contract (what B builds against)

Paths and errors are in [api.md](api.md). Lists return `{ items, nextCursor }`.

```ts
type PaymentView = {
  id: string; agentName: string; merchantRef: string; merchantName: string;
  merchantVerified: boolean; category?: string;
  amount: Money; purpose: string; state: PaymentState; reasons: Reason[];
  createdAt: string; permissionId?: string; approval?: 'auto' | 'approved' | 'rejected' | 'expired';
};
type ApprovalView = { id: string; payment: PaymentView; expiresAt: string; challenge: string };
type PermissionView = {
  id: string; agentId: string; status: 'active' | 'expired' | 'revoked'; version: number;
  timezone: string; strictMetadata: boolean;
  perPaymentMax: Money; periodLimit?: Money; remaining?: Money; period?: 'day' | 'week' | 'month';
  validFrom: string; validTo: string; approvalThreshold: Money;
  merchants: { mode: 'allow' | 'block' | 'any'; list: string[] };
  categories: { mode: 'allow' | 'block' | 'any'; list: string[] };
};
type AgentView = { id: string; name: string; status: 'active' | 'disabled'; createdAt: string; hasActiveToken: boolean };
type MerchantView = { ref: string; name: string; category?: string; verified: boolean };
type RevokeResult = { permission: PermissionView; agent: AgentView; outstanding: PaymentView[] };
type StopView = { stopped: boolean; agentId?: string; inFlight: PaymentView[]; recurring: RecurringView[] };
type RecurringView = {
  id: string; merchantName: string; amount?: Money; frequency?: string; nextChargeAt?: string;
  status: string; cancellationStatus: 'none' | 'requested' | 'confirmed' | 'manual_action_needed';
};
type CaseView = { id: string; kind: string; status: 'open' | 'investigating' | 'resolved'; payment?: PaymentView; openedAt: string };
type NotificationView = { id: string; title: string; body: string; link: string; readAt?: string; createdAt: string };
type AskResponse = { available: boolean; answer?: string; records: PaymentView[] };
```

Categories are a fixed list (`CATEGORIES` in `#shared`). Timestamps are UTC with a `Z` suffix; `remaining` is sent only for an active permission with a period limit ([api.md](api.md) Formats). `RevokeResult.outstanding` lists payments already sent to the provider (`SUBMITTING`, `UNKNOWN`, `NEEDS_REVIEW`); unsent ones are cancelled by the revoke. The API is served under `/v1` on the same origin as the web app.

The first version polls approvals and notifications every 5 seconds while the app is open; web push covers a closed app.

## 6. Notifications

C's worker decides who is told, stores the notification and sends web push and email. B owns the service worker, permission prompt, pop-up and notification list.

## 7. Working against stubs

| Who waits | Uses until the real part exists |
|---|---|
| A | `Memory` stub returning `{ available: false, items: [] }` and `false` |
| B | Mock server generated from the OpenAPI file, with fixtures for every state |
| C | Seeded `AUTHORIZED` payments and A's function stubs |

## 8. Integration checkpoints

At the end of each phase in [../WORKPLAN.md](../WORKPLAN.md), replace that phase's stubs and run its scenarios together. A phase is not done while a stub from it remains.

| Phase | Must work end to end |
|---|---|
| 1 | Sign in, grant a permission, see it |
| 2 | Agent request → decision → simulator → listed with correct state |
| 3 | Approval requested, notified, approved, evidence verified |
| 4 | Stop during a slow payment shows it in flight; restart recovers it |
| 5 | Unknown charge → alert → case; ask returns an answer with records |
| 6 | All scenarios with Hindsight both on and off |
