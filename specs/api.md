# HIAB — Interface Specification

Version 0.1 (draft) · JSON over HTTPS, base `/v1`. Schemas are defined once in Zod and published as OpenAPI. A owns the server, B consumes it. The API is served on the same origin as the web app. Response types are in [integration.md](integration.md).

| Routes | Implemented by |
|---|---|
| Sign-in, `/me`, `/agents`, `/merchants`, `/categories`, `/csp-reports`, `/permissions`, `/stop`, `/approvals`, `/payments` reads, agent routes, `/verify`, JWKS | A |
| `/upcoming`, `/cases`, `/notifications`, `/push/subscriptions`, `/webhooks`, `/ask`, agent context | C (route plugins registered by A) |

## Agent interface (scoped bearer token)

| MCP tool | REST | Purpose |
|---|---|---|
| `get_spending_scope` | `GET /agent/scope` | Own limits, remaining allowance, stop state |
| `request_payment` | `POST /agent/payments` + `Idempotency-Key` | Submit an intent |
| `get_payment_status` | `GET /agent/payments/{id}` | Poll an outcome |
| `cancel_request` | `POST /agent/payments/{id}/cancel` | Cancel before submission |
| `recall_context` | `GET /agent/context?q=` | Filtered memory recall through HIAB |

Agents have no tool to approve, change permissions, lift a stop or reach Hindsight directly.

The MCP server (`apps/mcp`, `npm run mcp:start`) holds one agent token (`HIAB_AGENT_TOKEN`) and the API address (`HIAB_API_URL`, https unless local). `request_payment` takes an optional `idempotencyKey`, makes one if omitted, and returns it; when HIAB cannot be reached it says the outcome is unknown and names the key to retry with. API errors come back as tool errors (`CODE: message`).

```json
{
  "merchant": { "ref": "freshmart", "name": "FreshMart" },
  "category": "groceries",
  "amount": { "value": 4000, "currency": "INR" },
  "purpose": "Refill order"
}
```

```json
{
  "paymentId": "0192...",
  "state": "PENDING_APPROVAL",
  "reasons": [{ "code": "OVER_APPROVAL_THRESHOLD", "message": "Above your approval amount" }],
  "approvalExpiresAt": "2026-12-17T12:15:00Z"
}
```

## Person interface (passkey session)

| Method and path | Purpose | Fresh passkey |
|---|---|---|
| `GET/POST /permissions` | List (`?status=active\|expired\|revoked`), grant | Grant |
| `GET /permissions/{id}` | One permission | No |
| `POST /permissions/{id}/versions` | Change terms | Yes |
| `POST /permissions/{id}/revoke` | Revoke; returns `RevokeResult` | No |
| `POST /stop` | Kill switch | No (stopping must be easy) |
| `POST /stop/release` | Reactivate | Yes |
| `GET /approvals`, `GET /approvals/{id}`, `POST /approvals/{id}` | Resolve requests: `{ "decision": "reject" }`, or `{ "decision": "approve", "assertion": … }` where `assertion` answers the approval's own `challenge`; returns the `PaymentView` | To approve |
| `GET /payments`, `GET /payments/{id}` | History and reasons | No |
| `GET /upcoming` | Pending and recurring | No |
| `GET /cases`, `POST /cases/{id}` | Alerts and tracking | No |
| `POST /ask` | Question answered with memory | No |
| `POST /auth/register`, `POST /auth/login`, `POST /auth/logout` | Passkey sign-in | Is the passkey |
| `GET/PATCH/DELETE /me` | Profile, memory on/off, close account | To close |
| `GET/POST /agents`, `POST /agents/{id}/token` | List (`AgentView`), register, issue tokens | Yes to issue |
| `GET /merchants?q=` | Search merchants by name (`MerchantView`) | No |
| `GET /categories` | Fixed category list | No |
| `GET /stop` | Current stop state and in-flight items | No |
| `GET /notifications`, `POST /notifications/{id}/read` | Notification list | No |
| `POST /push/subscriptions` | Enable web push | No |

## Other

- `POST /webhooks/{provider}`: signature verified, deduplicated by event ID.
- `POST /csp-reports`: browser content security policy reports. No session; size and rate limited; returns 204. The web app names it in a `Reporting-Endpoints` header.
- `POST /verify` `{ token, consume?, expected?: { paymentId, merchantRef, amount } }`: checks evidence and returns `{ valid: true, claims }` or `{ valid: false, reason }`. `GET /.well-known/jwks.json`: public keys.
- `GET /agent/scope` returns `AgentScopeView`. `POST /agent/payments/{id}/cancel` returns the `PaymentDecisionView` (`CANCELLED_BY_AGENT`), or `409` once the payment was sent.
- `GET /health`: `{ ok: true }` when the database answers.

## Sign-in, currencies and merchants

- Passkeys use SimpleWebAuthn. The session is an `HttpOnly`, `Secure`, `SameSite=Strict` cookie named `__Host-hiab_session` (`hiab_session`, not Secure, only when the web app runs on plain http locally). Each fresh assertion answers a new challenge tied to that action.
- Sign-in: `POST /auth/register/options` `{ email, displayName }` returns creation options; `POST /auth/register` `{ email, displayName, response }` returns `201` with `MeView` and sets the cookie. `POST /auth/login/options` (no body) returns request options; `POST /auth/login` `{ response }` returns `MeView`. `POST /auth/logout` returns `204`.
- Fresh passkey: `POST /auth/confirm/options` `{ purpose, target, body }` returns request options. `purpose` is `permission.grant` (target `null`), `permission.change` (the permission ID), `stop.release` (the agent ID or `null`), `agent.token` (the agent ID) or `account.close` (`null`). `body` is exactly the action's request body without `assertion` (`{}` if none). The action's request then adds `assertion`, the answer from `navigator.credentials.get`. A missing or mismatched answer returns `401`.
- Approvals have their own challenge: `ApprovalView.challenge`, or `POST /approvals/{id}/options` for the request options.
- `POST /agents/{id}/token` returns `{ token, expiresAt }`; the token is shown once. `POST /agents/{id}/disable` disables an agent and cancels its unsent payments (no passkey).
- `POST /stop` and `POST /stop/release` take an optional `{ agentId }` to stop or release one agent; `GET /stop?agentId=` reads it.
- State-changing browser requests must carry an `Origin` header naming the web app (`HIAB_RP_ORIGINS`), otherwise `403 FORBIDDEN`. Responses carry `x-request-id` and `cache-control: no-store`.
- The first version accepts `INR` only.
- `POST /permissions` and new versions return `400` if an allow list contains a merchant that is not on the trusted list.
- `GET /merchants` returns trusted merchants (`verified: true`), then refs seen in this person's own payment requests (`verified: false`).

## Errors

`{ "error": { "code": "...", "message": "...", "requestId": "..." } }`

| Status | `code` |
|---|---|
| 400 | `INVALID_INPUT` |
| 401 | `UNAUTHENTICATED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `IDEMPOTENCY_CONFLICT` (same key, different request) or `STATE_CONFLICT` (changed since read) |
| 429 | `RATE_LIMITED` |
| 503 | `UNAVAILABLE` (cannot evaluate safely; nothing was done) |

A policy denial is a successful response with state `DENIED`.

## Formats

- Timestamps are ISO 8601 in UTC with a `Z` suffix. The web app converts them to the person's time zone.
- `remaining` is present only for an active permission with a period limit. It is omitted with no period limit, and after revoke or expiry.

## Provider adapter

```ts
interface PaymentProvider {
  capabilities(): { idempotency: boolean; lookupByReference: boolean; cancel: boolean;
                    refund: boolean; recurring: boolean; transactionFeed: boolean };
  create(input: CreatePayment): Promise<ProviderResult>;
  getByReference(reference: string): Promise<ProviderResult | null>;
  cancel?(providerRef: string): Promise<ProviderResult>;
  refund?(providerRef: string, amount: number): Promise<ProviderResult>;
  listTransactions?(since: Date): Promise<ProviderTransaction[]>;
  verifyWebhook(headers: Record<string, string>, rawBody: Buffer): ProviderEvent;
}
```

The simulator implements all of these and can inject timeouts, duplicates, mismatches and unknown charges.
