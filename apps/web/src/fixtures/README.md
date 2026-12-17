# Web fixtures

Mock API responses for building screens before A's and C's routes exist ([specs/integration.md](../../../../specs/integration.md) section 7). Each fixture is typed with `satisfies` against the views in `#shared`, so a contract change shows up as a type error here.

| File | Covers |
|---|---|
| `agents.ts` | `GET /agents`: active with a token, active without one, disabled; empty list |
| `permissions.ts` | `GET /permissions?status=`, `GET /permissions/{id}`: active with an allow list and weekly budget, active with a block list and no period limit, expired with strict mode on, revoked; empty list |
| `merchants.ts` | `GET /merchants?q=`: trusted merchants and an unverified look-alike with the same name |
| `payments.ts` | `PaymentView` in every `PaymentState`; an unverified merchant denied by an allow list; one with untrusted text for rendering tests |
| `responses.ts` | `RevokeResult` with an outstanding payment; one error body per code in `API_ERROR_CODES` |

Categories come from `CATEGORIES` in `#shared`. There is no fixture for `GET /me` until its response type is in the contract.

Fixtures follow the rules in [specs/api.md](../../../../specs/api.md) (Errors, Formats) and [systemdesign.md](../../../../systemdesign.md) section 2:

- Timestamps are UTC with a `Z` suffix.
- `remaining` appears only on an active permission with a period limit.
- `RevokeResult.outstanding` holds only `SUBMITTING`, `UNKNOWN` or `NEEDS_REVIEW` payments.
- An unverified merchant under an allow list is `DENIED` (`MERCHANT_BLOCKED`). Under a block list with strict mode off it is `PENDING_APPROVAL` (`MERCHANT_UNKNOWN`), which is where the untrusted-text payment sits.

Amounts are INR in paise. IDs are fixed so Playwright tests can refer to them. Fixtures are test data only and must not be imported by production code; the Next.js setup will enforce this.
