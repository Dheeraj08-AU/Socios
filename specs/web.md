# HIAB — Web App Specification

Version 0.1 (draft) · 17 December 2026 · Owner **B**. Screens in `apps/web`. Data shapes are in [integration.md](integration.md), routes in [api.md](api.md). This version covers Phase 1; later phases are listed in section 7.

## 1. Principles

- Every amount comes from the server as `Money` in integer minor units and is shown with `Intl.NumberFormat` for its currency. The client never does budget arithmetic; `remaining` is displayed as received.
- A denial, a pending state or an unknown outcome is never styled as success (FR-015, FR-029).
- Merchant names, purposes and reasons are rendered as plain text. The verified merchant reference is shown separately from the display name ([security.md](security.md)).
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

- List from `GET /agents` (Phase 1 on the server; A is adding its response type): name, registration date, whether it has a token, and its active permissions.
- Register an agent (`POST /agents`). Issuing a token (`POST /agents/{id}/token`) needs a fresh passkey; the token is shown once with a copy button and never stored by the web app.
- Needed in Phase 1 because a permission is always granted to one agent (FR-001).

### 3.3 Permissions list (FR-007)

- `GET /permissions`, cursor-paged, with a status filter for the tabs (A is adding it). Tabs: **Active**, **Expired**, **Revoked**.
- Each row: agent, per-payment max, period limit and period, **remaining allowance** (only when `periodLimit` is set), valid until, version.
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
| Strict mode | On or off | Requests missing merchant or category details are denied instead of asking you |

Time zone and strict mode are in [data-model.md](data-model.md) (`timezone`, `strict_metadata`) but not yet in `PermissionView`; A is adding them, and the meaning of strict mode follows A's contract.

Client checks are for convenience only; the server validates everything (FR-035) and its `400` messages are shown next to the fields.

**Choosing merchants.** Policy matches on `merchant.ref`, never on the display name (FR-005, [security.md](security.md)), so the person never types an ID. Merchant names and refs in payment requests come from the agent, so they are never treated as verified: a tricked agent could send "FreshMart" with another shop's ref.

- A search box looks up merchants by name and shows each result as name plus ref, for example "FreshMart · `freshmart`". Picking one stores the ref; the list shows both.
- **Allow list:** only merchants from the trusted merchant list (defined by A) can be added. Results from that list are shown as verified.
- **Block list:** may also take merchants seen in this person's payment requests. These are labelled "unverified" wherever they appear. Blocking an unverified ref can only narrow what is allowed.
- Categories come from a fixed list served by the API, not free text.

This needs the merchant search and category list routes, which A is adding to [api.md](api.md) (section 8).

### 3.5 Review before granting (FR-002)

- Plain-language summary of the scope, person, agent and validity, for example: "Agent *Grocery bot* may spend up to ₹500 per payment and ₹2,000 per week at FreshMart only, until 31 Jan. Payments above ₹300 need your approval."
- **Grant** triggers a fresh passkey, then `POST /permissions`. **Back** keeps the form values.
- After granting, open the new permission's detail page.

### 3.6 Permission detail, change and revoke (FR-007, FR-022)

- Loads from `GET /permissions/{id}` (A is adding it). Shows every term, status, version and remaining allowance.
- **Change** opens the form prefilled; saving needs a fresh passkey and calls `POST /permissions/{id}/versions`. The detail page then shows the new version number.
- **Revoke** asks for confirmation (no passkey, so revoking stays easy), then calls `POST /permissions/{id}/revoke`. The response has the updated permission, the agent and any outstanding payments; the page lists those payments and their states (FR-022). The permission moves to the Revoked tab and offers no actions.
- Expired and revoked permissions are read-only.

## 4. States and errors

| Case | Shown as |
|---|---|
| Loading | Skeleton rows; no layout shift |
| `400` | Field messages from the server |
| `401` | Return to `/signin`, then back to the same page |
| `403` | "You can't do this" with the server message |
| `404` | Not-found page with a link to the list |
| `409` | "This changed since you opened it"; reload the item |
| `429` | "Too many attempts, try again shortly" |
| `503` | "We can't check this safely right now"; nothing is assumed done |
| Network error | Same as `503`; offer retry |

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

Runs first against mocks, then against A's API at the Phase 1 checkpoint.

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

Agreed on [PR #1](https://github.com/Dheeraj08-AU/Socios/pull/1):

| Topic | Decision |
|---|---|
| Passkeys | SimpleWebAuthn, a secure session cookie, and a fresh challenge tied to each action |
| Revoke response | The updated permission, the agent and any outstanding payments |
| Currency | INR only in the first version |
| `GET /agents` | Part of Phase 1 |
| API origin | Same origin as the web app |

A is adding to the contract ([api.md](api.md), [integration.md](integration.md)):

- `timezone` and strict mode in `PermissionView` (section 3.4).
- `GET /permissions/{id}` and a status filter on `GET /permissions` (sections 3.3, 3.6).
- A response type for the agents list (section 3.2).
- Merchant search, the trusted merchant list behind it, and the category list (section 3.4).
- The CSP report endpoint `/v1/csp-reports` (section 9).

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
- The session lives in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie set by A's API. Nothing sensitive goes in local storage, session storage or the service worker cache; the service worker caches the app shell only, never API responses.
