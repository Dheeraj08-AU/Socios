# Web fixtures

Mock API responses for building screens before A's and C's routes exist ([specs/integration.md](../../../../specs/integration.md) section 7). Each fixture is typed with `satisfies` against the views in `#shared`, so a contract change shows up as a type error here.

| File | Covers |
|---|---|
| `agents.ts` | `GET /agents`: active with a token, active without one, disabled; empty list |
| `permissions.ts` | `GET /permissions?status=`, `GET /permissions/{id}`: active with and without a period limit, expired, revoked; empty list |
| `merchants.ts` | `GET /merchants?q=`: trusted merchants and an unverified look-alike with the same name |
| `payments.ts` | `PaymentView` in every `PaymentState`, plus one with untrusted text for rendering tests |
| `responses.ts` | `RevokeResult` with outstanding payments; one error body per status in [specs/api.md](../../../../specs/api.md) |

Categories come from `CATEGORIES` in `#shared`. There is no fixture for `GET /me` until its response type is in the contract.

Amounts are INR in paise. IDs are fixed so Playwright tests can refer to them. Fixtures are test data only and must not be imported by production code; the Next.js setup will enforce this.

The untrusted-text payment is `PENDING_APPROVAL` because its permission has strict mode off: an unverified merchant under a merchant rule asks the person instead of denying (PLACEHOLDERS.md D-05).

Not yet defined in the contract, so these are guesses to confirm with A: the error `code` strings, whether `remaining` is omitted or zero for permissions without a period limit and after revoke or expiry, and whether timestamps are sent in UTC.
