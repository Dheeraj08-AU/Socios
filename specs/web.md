# HIAB — Web App Specification

Version 0.2 (draft) · 17 December 2026 · Owner **B**. Screens in `apps/web`. Data shapes are in [integration.md](integration.md), routes in [api.md](api.md). This version covers Phase 1; later phases are listed in section 7.

## 1. Principles

- Every amount comes from the server as `Money` in integer minor units and is shown with `Intl.NumberFormat` for its currency. The client never does budget arithmetic; `remaining` is displayed as received.
- Timestamps arrive in UTC with a `Z` suffix ([api.md](api.md) Formats). Permission validity is shown in the permission's `timezone`; everything else in the browser's time zone.
- A denial, a pending state or an unknown outcome is never styled as success (FR-015, FR-029).
- Merchant names, purposes and reasons are rendered as plain text. The merchant ref is shown separately from the display name, and a payment with `merchantVerified: false` carries an "unverified" label ([security.md](security.md)).
- No secrets, tokens or payment data in the client bundle, local storage or logs.
- Works with Hindsight off: nothing in Phase 1 depends on memory.

## 2. Routes

| Path | Screen | Sign-in |
|---|---|---|
| `/signin` | Passkey sign-in and registration | No |
| `/` | Home: active permissions summary, link to grant | Yes |
| `/agents` | Agents list and registration | Yes |
| `/permissions` | Permissions list, tabs by status | Yes |
| `/permissions/new` | Grant form | Yes |
| `/permissions/new/review` | Review before granting | Yes |
| `/permissions/[id]` | Permission detail, change, revoke | Yes |
| `/permissions/[id]/change` | Change form (new version) | Yes |

The app shell has a persistent header with the account menu. The stop button joins the header in Phase 4.

## 3. Screens

### 3.1 Sign-in

- First visit: register a passkey (`POST /auth/register`). Returning: sign in (`POST /auth/login`).
- If WebAuthn is unavailable, say so plainly; there is no password fallback.
- Sign out: `POST /auth/logout`, then return to `/signin`.

### 3.2 Agents

- List from `GET /agents` (`AgentView`): name, registration date, active or disabled, and whether it has an active token.
- Each agent also shows its active permissions. `AgentView` does not carry them, so the screen groups `GET /permissions?status=active` by `agentId`.
- Register an agent (`POST /agents`). Issuing a token (`POST /agents/{id}/token`) needs a fresh passkey; the token is shown once with a copy button and never stored by the web app.
- Needed in Phase 1 because a permission is always granted to one agent (FR-001).

### 3.3 Permissions list (FR-007)

- `GET /permissions?status=active|expired|revoked`, cursor-paged. Tabs: **Active**, **Expired**, **Revoked**.
- Each row: agent, per-payment max, period limit and period, **remaining allowance**, valid until, version.
- The server sends `remaining` only for an active permission with a period limit. Without a period limit the row says "No period limit"; expired and revoked rows show no allowance.
- Empty state on each tab, with a link to grant from the Active tab.

### 3.4 Grant (FR-002 to FR-006, FR-016)

Fields map one-to-one to `PermissionView`:

| Field | Input | Rule shown to the person |
|---|---|---|
| Agent | Select from `/agents` | Required |
| Per-payment maximum | Amount in INR (the only currency in the first version) | Required, above zero |
| Period limit and period | Optional amount; day, week or month | Both or neither |
| Valid from, valid to | Date and time | `validTo` after `validFrom` |
| Approval threshold | Amount | Payments above it ask you first |
| Merchants | Any, allow list or block list | List required unless Any |
| Categories | Any, allow list or block list | List required unless Any |
| Time zone | Select, defaults to the browser's | Day, week and month periods start at midnight here |
| Strict mode | On or off | When a block list or category rule can't be confirmed (unverified merchant, missing category), deny instead of asking you |

Time zone and strict mode are `timezone` and `strictMetadata` in `PermissionView`. Strict mode follows [systemdesign.md](../systemdesign.md) section 2; it does not affect allow lists, which always deny a merchant that isn't on them.

Client checks are for convenience only; the server validates everything (FR-035) and its `400` messages are shown next to the fields.

**Choosing merchants.** Policy matches on `merchant.ref`, never on the display name (FR-005, [security.md](security.md)), so the person never types an ID. Merchant names and refs in payment requests come from the agent, so they are never treated as verified: a tricked agent could send "FreshMart" with another shop's ref.

- A search box looks up merchants by name and shows each result as name plus ref, for example "FreshMart · `freshmart`". Picking one stores the ref; the list shows both.
- Search uses `GET /merchants?q=` (`MerchantView`). Trusted merchants come first (`verified: true`), then refs seen in this person's own payment requests (`verified: false`).
- **Allow list:** only verified results can be picked. The server also returns `400` if an allow list holds an untrusted ref. A payment to any merchant not on the list is denied (`MERCHANT_BLOCKED`), with no approval offered.
- **Block list:** may also take unverified results, labelled "unverified" wherever they appear. Blocking an unverified ref can only narrow what is allowed.
- Categories come from `GET /categories` (the fixed `CATEGORIES` list), not free text.

### 3.5 Review before granting (FR-002)

- Plain-language summary of the scope, person, agent and validity, for example: "Agent *Grocery bot* may spend up to ₹500 per payment and ₹2,000 per week at FreshMart only, until 31 Jan. Payments above ₹300 need your approval."
- **Grant** triggers a fresh passkey, then `POST /permissions`. **Back** keeps the form values.
- After granting, open the new permission's detail page.

### 3.6 Permission detail, change and revoke (FR-007, FR-022)

- Loads from `GET /permissions/{id}`. Shows every term, status, version and remaining allowance.
- **Change** opens the form prefilled; saving needs a fresh passkey and calls `POST /permissions/{id}/versions`. The detail page then shows the new version number.
- **Revoke** asks for confirmation (no passkey, so revoking stays easy), then calls `POST /permissions/{id}/revoke`, which returns `RevokeResult` (FR-022):
  - Payments not yet sent to the provider were cancelled by the revoke. The page says so.
  - `outstanding` lists payments already with the provider (`SUBMITTING`, `UNKNOWN`, `NEEDS_REVIEW`). Each is shown with its state and the note that it may still complete; the page never says these were stopped.
  - The permission moves to the Revoked tab and offers no actions.
- Expired and revoked permissions are read-only.

## 4. States and errors

The screen chooses what to show from `error.code` (`API_ERROR_CODES` in `#shared`), not from the status alone.

| Status and `code` | Shown as |
|---|---|
| Loading | Skeleton rows; no layout shift |
| `400 INVALID_INPUT` | Field messages from the server |
| `401 UNAUTHENTICATED` | Return to `/signin`, then back to the same page |
| `403 FORBIDDEN` | "You can't do this" with the server message |
| `404 NOT_FOUND` | Not-found page with a link to the list |
| `409 STATE_CONFLICT` | "This changed since you opened it"; reload the item |
| `409 IDEMPOTENCY_CONFLICT` | Should not happen from the web app; shown as an unexpected error with the `requestId` |
| `429 RATE_LIMITED` | "Too many attempts, try again shortly" |
| `503 UNAVAILABLE` | "We can't check this safely right now"; nothing was done |
| Network error | Same as `503`, but the outcome is unknown: reload before retrying |

Every error view shows the `requestId` in small text for support.

## 5. Accessibility and usability (NFR-04)

- WCAG 2.2 AA: labels on every input, visible focus, keyboard-only paths through every flow, contrast checked.
- Status is shown with text, never colour alone.
- Amounts are read out with their currency by screen readers.
- Mobile first; installable PWA with a manifest and icons. Offline shows a notice; no action is queued offline.

## 6. End-to-end test T-01 (Playwright)

1. Register a passkey with a virtual authenticator and sign in.
2. Register two agents.
3. Grant a permission to the first agent with a period limit, merchant allow list and approval threshold; the review screen shows all terms.
4. The permission appears under Active with the full allowance remaining.
5. The permission belongs to the first agent only: its detail page names the first agent, the agents list shows it under the first agent, and the second agent has no permissions (FR-001).
6. Change the per-payment maximum; the detail page shows version 2 and the new value.
7. Revoke it; it appears under Revoked with no actions.

Runs first against mocks ([apps/web/src/fixtures](../apps/web/src/fixtures)), then against A's API at the Phase 1 checkpoint. Step 3 needs at least one trusted merchant in the test database, because an allow list can only hold trusted merchants.

**Added in Phase 2**, when A's agent payment routes exist:

- With the second agent's token, a payment the first agent's permission would allow returns `DENIED` with a reason, and the first agent's remaining allowance is unchanged.
- After revoke, the same payment from the first agent returns `DENIED`.

## 7. Later phases (outline)

| Phase | Screens | Data |
|---|---|---|
| 2 | Payment list and states; T-01 agent payment checks (section 6) | `PaymentView` |
| 3 | Approval request, approve with a fresh passkey, reject without one, notification | `ApprovalView`, `NotificationView` |
| 4 | Stop button, in-flight list, reactivation with passkey | `StopView` |
| 5 | History with reasons, upcoming and recurring, alerts, cases, ask box, AI summary label, memory on/off | `PaymentView`, `RecurringView`, `CaseView`, `AskResponse` |
| 6 | Usability and accessibility review | — |

## 8. Decisions and open items with A

Agreed on [PR #1](https://github.com/Dheeraj08-AU/Socios/pull/1) and now in the contract ([api.md](api.md), [integration.md](integration.md), `#shared`):

| Topic | Decision |
|---|---|
| Passkeys | SimpleWebAuthn, a secure session cookie, and a fresh challenge tied to each action |
| Revoke response | `RevokeResult`: the permission, the agent, and payments already with the provider |
| Currency | INR only in the first version |
| Agents | `GET /agents` returns `AgentView`; part of Phase 1 |
| Permissions | `GET /permissions?status=` and `GET /permissions/{id}`; `timezone` and `strictMetadata` on `PermissionView` |
| Merchants and categories | `GET /merchants?q=` (`MerchantView`), `GET /categories` |
| Errors | Codes in `API_ERROR_CODES` (PLACEHOLDERS.md D-06) |
| Formats | UTC timestamps; `remaining` only on an active permission with a period limit |
| Allow lists | A merchant not on an allow list is denied (PLACEHOLDERS.md D-05) |
| API origin | Same origin as the web app; CSP reports go to `/v1/csp-reports` |

Still open:

- Trusted merchant list entries (PLACEHOLDERS.md P-07): until it has entries, no allow list can be granted.
- Category list confirmation (P-08).
- A response type for `GET /me`, needed for the app shell's account menu.
- How the Next.js app's TypeScript settings sit alongside the root `tsconfig.json`, which uses Node types without DOM types.

## 9. Browser security

B's controls from [security.md](security.md): content security policy, safe rendering, no secrets in the client.

### Content security policy

Sent on every HTML response by Next.js middleware, with a fresh random nonce per request:

```text
default-src 'self';
script-src 'self' 'nonce-{nonce}' 'strict-dynamic';
style-src 'self' 'nonce-{nonce}';
img-src 'self' data: blob:;
font-src 'self';
connect-src 'self';
manifest-src 'self';
worker-src 'self';
object-src 'none';
base-uri 'none';
form-action 'self';
frame-ancestors 'none';
require-trusted-types-for 'script';
upgrade-insecure-requests;
report-to csp;
report-uri /v1/csp-reports
```

Sent with it, so the `csp` name resolves:

```text
Reporting-Endpoints: csp="/v1/csp-reports"
```

- No `unsafe-inline` or `unsafe-eval` outside local development. Next.js scripts and styles carry the nonce.
- Local development (`next dev`) also drops `require-trusted-types-for` and `upgrade-insecure-requests`: React's debugging uses `eval` and Turbopack's hot reload loads scripts in ways Trusted Types blocks. Production builds keep every directive. The policy is built in `apps/web/src/lib/security-headers.ts`.
- `connect-src 'self'` works because the API is served under `/v1` on the same origin (section 8).
- No third-party scripts, fonts, analytics or iframes in the first version, so no other origins are allowed.
- Violations go to `/v1/csp-reports` on A's API. `report-uri` covers browsers without `report-to` support; browsers that support both use `report-to`. New policy changes ship as `Content-Security-Policy-Report-Only` first, then enforce.
- A Playwright check fails the build if the header is missing or loses a directive.

### Other headers

| Header | Value |
|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` (deployment) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), publickey-credentials-get=(self), publickey-credentials-create=(self)` |
| `Cross-Origin-Opener-Policy` | `same-origin` |

### Rendering and storage

- Text from agents, merchants and the provider is rendered as text by React. No `dangerouslySetInnerHTML`, no Markdown or HTML rendering of that text; a lint rule enforces it.
- Links in notifications are app-relative paths only; anything else is dropped.
- Visual effects from React Bits (`apps/web/src/components/reactbits/`) set inline styles, which the policy blocks in server-rendered HTML. They are used only through `apps/web/src/components/effects.tsx`, which renders plain content on the server and swaps in the effect after hydration. A lint rule blocks importing them anywhere else. They are decorative, honour reduced motion, and never carry text from agents, merchants or the provider.
- The session lives in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie set by A's API. Nothing sensitive goes in local storage, session storage or the service worker cache; the service worker caches the app shell only, never API responses.
