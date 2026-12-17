# HIAB — Test and Delivery Specification

Version 0.1 (draft) · Scenarios T-01 to T-13 are defined in [../requirements.txt](../requirements.txt). None has been run.

Each owner writes unit and integration tests for their own requirements ([../WORKPLAN.md](../WORKPLAN.md)). B owns end-to-end tests; A and C own concurrency and fault tests. Phase checkpoints are in [integration.md](integration.md).

## Levels

| Level | Tool | Focus |
|---|---|---|
| Unit | Vitest | Policy function, state machine |
| Integration | Vitest + Testcontainers PostgreSQL | Locks, concurrency, outbox, recovery |
| Contract | Recorded and sandbox calls | Provider and Hindsight adapters |
| End to end | Playwright + simulator | Approval, kill switch, alerts |
| Fault injection | Simulator + process kill | Power cut, timeouts, 402 |

Must-pass invariants: spend never exceeds the limit; one intent causes at most one charge; no payment starts after a stop commits; no memory content changes a `DENY` into `ALLOW`; the system works with Hindsight switched off.

## Coverage

| Requirements | Scenarios | Build slice |
|---|---|---|
| FR-001 to FR-007 | T-01, T-02 | 1 |
| FR-008, FR-009, FR-014, FR-015, FR-035 | T-02, T-04, T-11 | 2 |
| FR-010 to FR-013 | T-03 | 2 to 3 |
| FR-016 to FR-020 | T-05 | 3 |
| FR-021 to FR-023, FR-026 | T-06 | 4 |
| FR-031 to FR-034, FR-036 | T-10, T-11 | 4 |
| FR-037, FR-038 | T-12 | 1 onward, verified in 6 |
| FR-027 to FR-030 | T-08 | 5 |
| FR-039 to FR-041 | T-13 | 5 |
| FR-024, FR-025 | T-07 | 5 |
| Hindsight integration | invariants above | 1 to 6 |

## Build slices

Slice 0 verifies provider and Hindsight open items (C) and the passkey approach (A, B). Slices 1 to 6 are the phases in [../WORKPLAN.md](../WORKPLAN.md#6-order-of-work), which also names the scenarios for each. The "Build slice" column above uses the same numbers.

A slice is done when its scenarios pass in CI, no stub from it remains, and the specs match the code.
