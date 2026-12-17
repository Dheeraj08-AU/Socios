# HIAB — Work Division (3 people)

Version 0.4 · 17 December 2026 · Replace **Person A, B, C** with names. Modules are defined in [architecture.md](architecture.md), build slices in [specs/testing.md](specs/testing.md), working rules in [COWORK.md](COWORK.md), **interfaces between you in [specs/integration.md](specs/integration.md)**.

## 1. Ownership

| | Person A — Control and security backend | Person B — Frontend | Person C — Payments backend and Hindsight |
|---|---|---|---|
| Question they answer | May this be paid, and can we prove it? | Can a person understand and control it? | Was it paid safely, and what do we remember? |
| Modules | identity, permissions, policy, budget, approvals, stop, API input layer, agent MCP server, evidence, crypto, audit | the whole web app (PWA), web push and in-app notifications | payments, provider adapter, simulator, recurring, reconciliation, memory (Hindsight) |
| Folders | `packages/policy`, `packages/db`, `packages/crypto`, `apps/api`, `apps/mcp` | `apps/web` | `packages/providers`, `packages/memory`, `apps/worker` |
| Reviews the work of | C, B | — | A |

Only B writes frontend code. A and C provide the APIs the screens use. For alerts, C builds the server side (storing and sending) and B the pop-ups, list and case screens.

## 2. Requirements (each has one owner)

| Owner | Requirements | Count |
|---|---|---|
| A | FR-001, FR-002, FR-003, FR-004, FR-005, FR-006, FR-008, FR-009, FR-010, FR-011, FR-012, FR-013, FR-014, FR-016, FR-017, FR-019, FR-020, FR-021, FR-022, FR-026, FR-030, FR-035, FR-037, FR-038 | 24 |
| B | FR-007, FR-018, FR-027, FR-028, FR-029, FR-040, FR-041 | 7 |
| C | FR-015, FR-023, FR-024, FR-025, FR-031, FR-032, FR-033, FR-034, FR-036, FR-039 | 10 |

Counts are not equal effort. B also builds the screens for A's and C's requirements, and C also has all the Hindsight work.

## 3. Person B: screens

- [ ] App shell, installable PWA, passkey sign-in
- [ ] Permissions: grant, review, change, revoke, remaining allowance
- [ ] Approval requests
- [ ] Stop button, reactivation, in-flight payment status
- [ ] History with decision reasons, upcoming and recurring payments
- [ ] Alerts, small pop-up notifications, case tracking
- [ ] Ask box, AI summary label, memory on/off
- [ ] Usability and accessibility checks

## 4. Person C: Hindsight

Specification: [specs/hindsight.md](specs/hindsight.md). The screens for these are B's.

- [ ] Cloud accounts: separate development and product organizations, invites, API keys
- [ ] Team bank `hiab-dev`: connect everyone's tools, set tags and allowed MCP tools
- [ ] Close the open items in the specification (URL, SDK names, bank deletion, key limits, data handling)
- [ ] Memory adapter: retain, recall, reflect, timeout, circuit breaker, off switch
- [ ] One bank per person, tags, retain mission, data filtering
- [ ] Memory writes from the outbox, safe to retry
- [ ] `GET /agent/context` and `POST /ask`, plugged into A's API
- [ ] Memory deletion on account closure, cost controls
- [ ] Optional unusual-purchase hint, which may only add an approval step (agreed with A)
- [ ] Tests: the product works with Hindsight off, and memory never turns a denial into an approval

## 5. Do together first

- [ ] Git repository, project skeleton, CI
- [ ] Shared types and Zod schemas (`packages/shared`): payment intent, decision, reason codes, states
- [ ] Database schema from [specs/data-model.md](specs/data-model.md)
- [ ] API contract from [specs/api.md](specs/api.md), so B can build against mock responses
- [ ] Function signatures for audit logging, outbox, field encryption and memory
- [ ] Open checks: payment provider test mode (C), Hindsight (C), passkey approach (A with B)

## 6. Order of work

| Phase | A | B | C | Done when |
|---|---|---|---|---|
| 1 Foundations | Database, identity, permissions, encryption | App shell, sign-in, permission screens | Simulator, Hindsight cloud setup and open items | T-01 |
| 2 Core payment | Policy, budget locking, agent MCP and REST intake | Payment list and states | Payment states, outbox, worker, memory adapter | T-02, T-04, T-11 |
| 3 Approval and proof | Approval rules, signed evidence and verifier | Approval screen and notification | Retain outcomes in memory | T-03, T-05 |
| 4 Stop and recovery | Kill switch, reactivation | Stop button and in-flight display | In-flight handling, recovery, rollback, recall | T-06, T-10 |
| 5 Visibility | Audit history API, decision explanations | History, upcoming, alerts, cases, ask box | Recurring, reconciliation, ask and summaries | T-07, T-08, T-13 |
| 6 Hardening | Authorization tests, key rotation | Usability and accessibility | Provider test mode, deletion, outage tests | T-09, T-12 |

## 7. Handoffs

| From → To | What is handed over |
|---|---|
| A → C | An authorized payment with its reservation; decisions and approvals to remember |
| C → A | Final outcome, so the reservation is settled or released; the optional approval hint |
| A → B | APIs for permissions, approvals, stop, history and reasons |
| C → B | APIs for payment states, recurring payments, alerts and ask |

Until the real part exists, the receiving person works against a stub that follows the agreed types.

## 8. Avoiding collisions

- `packages/shared` and database migrations: one small change at a time, approved by both A and C.
- `apps/web` belongs to B; A and C ask for screen changes instead of editing.
- Work on short branches and merge often.
- At the end of a task, retain decisions in Hindsight with `author:<name>` and `area:<module>` tags.
