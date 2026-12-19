# HIAB — Architecture

Version 0.1 (draft, not yet approved) · 17 December 2026 · Based on [requirements.txt](requirements.txt) v0.4

Related: [systemdesign.md](systemdesign.md) · [specs/data-model.md](specs/data-model.md) · [specs/api.md](specs/api.md) · [specs/hindsight.md](specs/hindsight.md) · [specs/security.md](specs/security.md) · [specs/testing.md](specs/testing.md) · [specs/integration.md](specs/integration.md) · [COWORK.md](COWORK.md) · [WORKPLAN.md](WORKPLAN.md)

Nothing described here is implemented.

## 1. Principles

1. **The agent is untrusted.** It can ask; only HIAB decides.
2. **Decisions are deterministic.** Policy is code over database rows. No LLM output can allow a payment.
3. **PostgreSQL is the only system of record** for permissions, budgets, stop state, approvals, payments and audit.
4. **Hindsight Cloud is memory, not authority.** It is a required component for context and recall. It can at most make a decision stricter.
5. **Fail closed.** If a required check cannot be completed, nothing is authorized.
6. **Unknown is a state.** A timeout is never treated as success or failure.

## 2. System context

```mermaid
flowchart LR
  P([Person]) -->|web app, passkey| H
  A([AI agent]) -->|MCP or REST, scoped token| H
  H[HIAB] -->|create, query, cancel, refund| PP[Payment provider]
  PP -->|signed webhooks| H
  H -->|push, email| P
  H <-->|retain, recall, reflect| HS[(Hindsight Cloud)]
```

## 3. Containers

```mermaid
flowchart TB
  subgraph HIAB
    WEB[Web app: Next.js PWA]
    API[API service: Fastify]
    MCP[Agent MCP server]
    WRK[Worker: jobs]
    DB[(PostgreSQL)]
  end
  KMS[Key management service]
  WEB --> API
  MCP --> API
  API --> DB
  API --> KMS
  WRK --> DB
  WRK --> PAY[Payment provider adapter]
  WRK --> HS[(Hindsight Cloud)]
  WRK --> NOTE[Push and email]
  API -.read-only recall, short timeout.-> HS
```

The backend is a **modular monolith**: one codebase, two processes (API and worker). The budget, stop and payment checks need one database transaction, which splitting into services would complicate.

## 4. Modules

Owners: **A** control and security backend, **B** frontend, **C** payments backend and Hindsight. B also builds every screen. Boundaries are in [specs/integration.md](specs/integration.md).

| Module | Responsibility | Requirements | Owner |
|---|---|---|---|
| identity | People, agents, sessions, agent tokens | FR-001, FR-010 | A |
| permissions | Grant, version, inspect, revoke | FR-002 to FR-007, FR-022 | A (FR-007 screen: B) |
| policy | Pure function: intent + state → decision + reasons | FR-009, FR-020, FR-035 | A |
| budget | Reservation ledger and locking | FR-014, FR-033 | A (FR-033 handling: C) |
| approvals | Request, approve, reject, expire | FR-016 to FR-019 | A (FR-018 screen: B) |
| stop | Kill switch and reactivation | FR-021, FR-023, FR-026 | A (FR-023: C) |
| evidence | Sign and verify authorization proof | FR-011 to FR-013 | A |
| payments | State machine, provider adapter, recovery | FR-008, FR-015, FR-031 to FR-034, FR-036 | C (FR-008 intake: A) |
| recurring | Subscriptions and cancellation follow-up | FR-024, FR-025 | C |
| alerts | Reconciliation, notifications, cases | FR-039 to FR-041 | C (FR-040, FR-041: B) |
| audit | Append-only history and views | FR-027 to FR-030 | A (FR-027 to FR-029: B) |
| memory | The only code that talks to Hindsight | Supports FR-020, FR-029 | C |
| crypto | Field encryption and key handling | FR-037, FR-038 | A |

## 5. Technology stack

"Optimal" here means fewest moving parts that still meet the requirements. It is a recommendation to validate in Stage 3, not a benchmarked result.

| Concern | Choice | Why | Alternative considered |
|---|---|---|---|
| Language | TypeScript (strict) | One language for web, API, MCP; official Hindsight client | Python: also has a client, but adds a second language for the web app |
| Runtime | Node.js, current LTS | Matches the above | Bun |
| API | Fastify + Zod schemas | Small, typed, validates every input | NestJS: more structure than needed |
| Web | Next.js, installable PWA | Web push for approvals and alerts without native apps | Native mobile: defer |
| Database | PostgreSQL | Row locks and transactions for budget safety | Document store: weaker fit |
| Data access | Drizzle ORM + SQL migrations | Explicit locking stays visible | Prisma |
| Jobs | pg-boss (in PostgreSQL) | Job and data commit together; no extra broker | Redis + BullMQ |
| Agent interface | MCP server + REST | MCP for agent clients, REST for everything else | REST only |
| Person sign-in | Passkeys (WebAuthn) | Phishing-resistant approval of payments | Passwords: avoided |
| Evidence | Ed25519-signed JWS (`jose`) | Verifiable by a third party with a public key | Database log only: fails FR-012 |
| Encryption | TLS; AES-256-GCM envelope encryption with a cloud KMS | Standard, rotatable | Custom crypto: ruled out |
| Memory | **Hindsight Cloud** (required) | Project requirement | Self-hosted Hindsight: not the requirement |
| Payments | Adapter interface: simulator first, then Razorpay test mode | Rupee use cases; provider not yet confirmed | Stripe: India support for this use not established |
| Testing | Vitest, Testcontainers, Playwright | Real PostgreSQL in tests | Mocked database: hides locking bugs |
| Delivery | Docker, one image for API and worker | Portable; hosting not chosen | Serverless: awkward for the worker |

## 6. Deployment

- Environments: `local` (simulator), `staging` (provider test mode), `production` (not until the gates in [specs/security.md](specs/security.md) pass).
- Each environment has its own database, keys, provider credentials and Hindsight API key.
- The API is served under `/v1` on the same origin as the web app.
- Production and development use **separate Hindsight organizations**, so a developer or coding agent can never read customer memory.
- Hosting region should follow payment-data rules for the chosen jurisdiction (open: OQ-11).

## 7. Decision records

| ID | Decision | Consequence |
|---|---|---|
| ADR-01 | Modular monolith | Simple transactions; split later only with evidence |
| ADR-02 | PostgreSQL authoritative, Hindsight advisory | Hindsight outage never blocks or permits payments |
| ADR-03 | Send Hindsight pseudonymous, minimal data | Less useful recall; far lower exposure |
| ADR-04 | Outbox for all external side effects | Survives power cuts; delivery is at-least-once, so calls must be idempotent |
| ADR-05 | Provider behind an adapter | Provider can change; capabilities are declared per adapter |

## 8. Open risks

- **Provider capability.** Whether any available provider supports agent-initiated payment without the person present, and in test mode, is not confirmed. Razorpay lists UPI Reserve Pay, but test-mode support was not found. This is the first thing to verify.
- **Bank acceptance of evidence.** No provider is known to verify HIAB's proof. It can be verified through HIAB's endpoint, which must be described as a simulation of bank verification.
- **Hindsight data handling.** The pages reviewed did not state data residency, encryption or compliance certifications. Ask the vendor before storing real user data.

## ADR-06: Groq for team-memory AI integration

- Status: Approved by the project team.
- Groq is used as the AI model for processing permitted team-memory context retrieved from Hindsight.
- Only project-related, non-sensitive team knowledge may be sent to Groq.
- Never send customer data, personal information, payment details, credentials, API keys, access tokens, or raw provider payloads.
- Treat Hindsight memories and Groq responses as untrusted information. Validate outputs before using them.
- Groq must never authorize, approve, initiate, or determine whether a payment is permitted. Payment decisions remain under HIAB's deterministic policy and PostgreSQL controls.
- If Groq or Hindsight is unavailable, core payment safety and authorization must continue to work independently.
