# HIAB — Placeholders and Open Confirmations (Person A)

Updated after each module. Nothing here blocks building the next module.

## Placeholders in use

| # | Item | Placeholder | Needed from you | By |
|---|---|---|---|---|
| P-01 | Team member names | Person A, B, C | Real names | Before co-working |
| P-02 | Database | `DATABASE_URL` in `.env.example`; tests use a throwaway local PostgreSQL | A PostgreSQL 18+ server for staging | Before deployment |
| P-03 | Memory for new accounts | Off until the person turns it on | Confirm, or make it on by default | Identity module |
| P-04 | Person C's database schema | C's tables in `packages/db/migrations/0001_init.sql` are drafted from `specs/data-model.md` | C's schema, to compare and merge | Before C starts coding |
| P-05 | Where each person's Hindsight bank ID is stored | No column yet | C to say what they need | Before C's memory work |
| P-06 | Record of processed provider webhooks, so repeats are ignored | No table yet | C to say what they need | Before C's payment work |
| P-07 | Trusted merchant list entries | Table is empty | Which merchants to trust, and who maintains the list | Before the policy module is used |
| P-08 | Category list | 11 categories in `packages/shared/src/catalog.ts` | Confirm or change | Permissions module |
| P-09 | Key management service for master keys | Master keys come from `.env` (`HIAB_KEKS`), held in process memory | Which service (for example AWS KMS, Google Cloud KMS or Azure Key Vault), and the secret manager for `HIAB_HASH_KEY` | Before deployment |
| P-10 | Where the API runs, so the web app can reach it | B's screens build the API address from the request | The API's internal address, or confirmation that it shares the web app's origin | Before the API module |
| P-11 | Where audit chain heads are kept, so removing the newest entries is noticed | Not kept anywhere yet; `auditHead` returns them | A store database users cannot change (for example, signed checkpoints sent to object storage with retention lock), and how often | Before deployment |
| P-12 | How long audit entries are kept | Kept for ever | Retention period, and what legal minimums apply (OQ-11) | Before production |
| P-13 | The site passkeys belong to | `HIAB_RP_ID=localhost`, `HIAB_RP_ORIGINS=http://localhost:3000` in `.env.example` | The production domain and web app origin | Before deployment |
| P-14 | Sign-in and agent token lifetimes | Sessions 12 hours; agent tokens 30 days, at most 90 | Confirm or change | Before the API module is used |
| P-15 | Longest a permission may last | 366 days (`PERMISSION_MAX_DAYS`) | Confirm or change | Before the API module is used |
| P-16 | First day of a weekly budget | Monday | Confirm or change | Before the API module is used |
| P-17 | How long an approval request waits | 15 minutes (`APPROVAL_TTL_MS`) | Confirm after user testing | Before the API module is used |
| P-18 | How long evidence stays usable | 1 hour (`EVIDENCE_TTL_SECONDS`) | The longest gap between authorizing and sending a payment that is still acceptable | Before deployment |
| P-19 | Rate limits and where they are counted | In process memory, per address, person or agent (`LIMITS` in `apps/api/src/http.ts`): 600 requests a minute per address, 30 sign-in steps per 10 minutes, 120 payment requests a minute per agent | Real limits, and a shared store (for example Redis) if more than one API process runs | Before deployment |
| P-20 | API address and reverse proxy | `npm run api:start` listens on `127.0.0.1:4000` (`HIAB_API_HOST`, `HIAB_API_PORT`); `HIAB_TRUST_PROXY=true` only behind a proxy | How `/v1` on the web app's origin reaches the API in each environment (see P-10) | Before deployment |

## Decisions to confirm

| # | Decision | Why |
|---|---|---|
| D-01 | `NEEDS_REVIEW` can move to `SUCCEEDED` or `FAILED` | Without an exit, its reserved money would be held for ever |
| D-02 | Lowering a budget below what is already used is allowed; further spending is blocked | A plain database check would refuse the lower limit |
| D-03 | `transition` takes a fourth argument saying who made the change; C must use it | Needed for the payment history |
| D-04 | One root `package.json` with `#shared` and `#db` imports instead of npm workspaces | The `D:` drive is FAT32, which cannot hold workspace links |
| D-05 | A merchant not on an allow list is denied. An unverified merchant under a block list or category rule needs your approval (denied if strict) | Allow lists hold only trusted merchants, so nothing else can match. A block or category rule can be dodged by claiming a different ref or category. With no rule, the normal limits apply |
| D-06 | API error codes: `INVALID_INPUT`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `IDEMPOTENCY_CONFLICT`, `STATE_CONFLICT`, `RATE_LIMITED`, `UNAVAILABLE` | Proposed by B; `IDEMPOTENCY_CONFLICT` added because 409 covers two cases |
| D-07 | `encryptField` and `decryptField` take a second argument naming the column; C must pass it | Stops an encrypted value being copied to another column or row and read there |
| D-08 | Ed25519 signing keys live in `packages/evidence` (`HIAB_SIGNING_KEYS`, `HIAB_SIGNING_KEY_ACTIVE`), separate from the encryption keys | They are only used to sign evidence. Built in Module 10 |
| D-09 | The audit log allows one kind of update: rewriting `data_enc` during key rotation | Otherwise a master key protecting audit data could never be revoked (FR-038). The hash covers the decrypted details, so a content change is still caught |
| D-10 | Audit actions are a fixed list in `#shared` (`AUDIT_ACTIONS`), including C's payment outcome and case actions | So A and C log the same names and history screens can rely on them; C should check the list |
| D-11 | One agent token at a time: issuing a new one revokes the old | Agents receive only their own token, and a leaked old one stops working |
| D-12 | Registering an account says when the email is already used | Simpler sign-up; it lets someone test whether an email has an account. Rate limits in the API module reduce this |
| D-13 | A permission's per-payment maximum cannot be above its period limit, and an expired or revoked permission cannot be changed (grant a new one) | The first can never be used; the second matches B's screens |
| D-14 | HIAB's own cancellations are announced to C as `payment.decided` with state `CANCELLED` | No other event fits, and C needs it for notifications and memory |
| D-15 | "First-time merchant" asks for approval only for merchants not on the trusted list | Otherwise the first Rs 40 refill at a trusted shop would need approval, which breaks FR-017's acceptance test |
| D-16 | If an agent has several permissions, the one that lets the request go furthest is used | Granting a second, narrower permission should not block what the first allows |
| D-17 | A payment that went through automatically is cancelled at `recheck` if the rules changed since would now ask for approval | Fail closed: a person lowering their approval amount expects it to apply to payments not yet sent |
| D-18 | Memory's "unusual" hint is asked only when the person has memory switched on | Memory is off by default; nothing about a person goes to Hindsight without it |
| D-19 | A stop covers everything of the person, or one agent; lifting the person-wide stop leaves an agent's own stop on | Matches `stop_states`; a person who stopped one agent on purpose should not have it restarted by accident |
| D-20 | Disabling an agent cancels its unsent payments (reason `NO_PERMISSION`), and `recheck` refuses payments of a disabled agent or closed account | Otherwise a payment authorized before the agent was disabled could still be sent |
| D-21 | Approving sends the passkey answer to the request's own `challenge` as `assertion`; B's approval screen must add it | The challenge is bound to the exact intent, so an answer cannot approve anything else |
| D-22 | New reason codes `APPROVAL_REJECTED` and `APPROVAL_EXPIRED`. A payment approved but now denied by the rules is cancelled with the rule's reason, and still shows as approved | The history should say why a payment stopped; the person did approve it |
| D-23 | Every authorized payment gets its evidence in the same transaction; evidence is refused once the payment is final, after any stop, or if it is not the exact token HIAB stored | An authorized payment without evidence could not be sent; a second, validly signed copy must not count |
| D-24 | Risky actions are confirmed through one route, `POST /auth/confirm/options`, whose answer is bound to the person, action, target and exact body. B's screens must add this step (they currently skip it, as their mocks do) | One pattern for every risky action; an answer cannot be reused for other content |
| D-25 | Unexpected server errors return `503 UNAVAILABLE` ("nothing was changed"); every route runs in one transaction, so this is true | The error list has no 500, and no internal detail reaches the caller |
| D-26 | Agents may cancel their own unsent requests (`CANCELLED_BY_AGENT`); the person can disable an agent without a passkey | Both only take power away |
| D-27 | The MCP server makes an idempotency key when the agent gives none, and returns it | Agents often omit it; returning it still allows a safe retry |

## Not done yet

- Row-level security (planned with the API module) and database role grants (deployment).
- CI pipeline.
- Data retention periods (open question OQ-11).
- Review of Person A's code by Person C.
