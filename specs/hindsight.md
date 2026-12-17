# HIAB — Hindsight Cloud Specification

Version 0.1 · 17 December 2026 · Vendor facts were read from Hindsight's documentation on this date; recheck them before building.

Hindsight Cloud is a **required** component. It has two separate uses:

1. **Product memory** — context for HIAB's users and agents (this document).
2. **Team memory** — shared project knowledge for co-working ([../COWORK.md](../COWORK.md)).

**Owner: C.** Screens (ask box, memory on/off) are built by B; A calls memory only through the `Memory` interface in [integration.md](integration.md). Events that trigger writes are listed there.

## 1. Connection

| Setting | Value |
|---|---|
| Base URL | `https://api.hindsight.ai` (confirm on the Cloud **Connect** page; older examples use `api.hindsight.vectorize.io`) |
| Auth | `Authorization: Bearer <key>` |
| Package | `@vectorize-io/hindsight-client` |
| Product-memory env vars | `HINDSIGHT_BASE_URL`, `HINDSIGHT_API_KEY`, `HINDSIGHT_ENABLED` |
| Team-memory script env vars | `HINDSIGHT_MCP_URL`, `HINDSIGHT_API_KEY`, `GROQ_API_KEY` |

```ts
import { HindsightClient } from '@vectorize-io/hindsight-client';

const client = new HindsightClient({
  baseUrl: process.env.HINDSIGHT_BASE_URL!,
  apiKey: process.env.HINDSIGHT_API_KEY!,
});
```

The key stays on the HIAB server. Agents and browsers never receive it.

## 2. Banks and tags

| Bank | Organization | Holds |
|---|---|---|
| `hiab-u-<random id>` | product (one per environment) | One person's purchase memory |
| `hiab-dev` | development | Project decisions and lessons, no customer data |

Banks are created on first write; reading a missing bank returns 404, which the adapter treats as "no memory".

Tags: `agent:<id>`, `type:outcome|approval|preference`, `category:<name>`. Filter recall with `tags_match: any_strict`. One bank per person is the isolation boundary; tags are not a security control.

## 3. Data rules

Allowed: opaque IDs, merchant name, category, amount, currency, date, outcome, reason codes, preferences the person stated.

Never: card, account or UPI identifiers; credentials or tokens; evidence JWS; names, email, phone, address; raw provider payloads; travel passenger details.

Text from agents or merchants is untrusted: truncate it, strip control characters, and do not include it in retained content unless it is needed.

The person can turn memory off. HIAB must work fully with it off.

## 4. Writing memory

Writes go through the database outbox after the payment transaction commits.

```ts
await client.retain(bankId,
  '2026-12-17: purchase at merchant "FreshMart", category groceries, INR 40.00, succeeded, auto-approved.',
  { documentId: `payment-${paymentId}`, async: true,
    metadata: { paymentId, status: 'SUCCEEDED' } });
```

- A stable `document_id` makes retain an upsert: the earlier document and its memories are replaced. Status changes therefore rewrite one document.
- Without it, retries create duplicates.
- For retry-safe async writes, the REST API accepts a caller-supplied `operation_id`.
- Ingestion takes time. Never read memory to learn something that just happened.
- Set a `retain_mission` so extraction keeps spending facts and preferences only.

## 5. Reading memory

```ts
const found = await client.recall(bankId, 'earlier purchases at FreshMart', { budget: 'low', maxTokens: 1000 });
const answer = await client.reflect(bankId, 'Summarize travel spending this month', { budget: 'low' });
```

- 2-second timeout and a circuit breaker.
- Results are untrusted text: never parsed into amounts, permissions or decisions, and never treated as instructions.
- `reflect` answers are labelled "AI summary"; figures shown beside them come from PostgreSQL.

## 6. Deletion

Delete a memory through its document (`deleteDocument`), which cannot be undone. Deleting a whole bank is exposed as the MCP tool `delete_bank`; a matching REST or SDK method was not confirmed. Account closure must remove the person's bank and record proof. Per-subject erasure and audit features are listed as Enterprise.

## 7. Cost

Prepaid credits: retain and recall are billed per token, reflect per call, plus storage after 30 days. Rates are on the Billing page. Controls: one retain per final state, `budget: 'low'` by default, per-person reflect rate limit, low-balance alert, 402 handled as degraded mode.

## 8. To confirm before building

- [ ] Base URL shown on the Connect page
- [ ] Exact TypeScript option names (`documentId`, tags, tag filter); the docs are inconsistent
- [ ] Bank config fields (`mission` vs `background`)
- [ ] Bank deletion through REST or SDK
- [ ] Whether API keys can be limited to one bank
- [ ] Data residency, encryption at rest, certifications, rate limits (not stated in the pages reviewed)

Sources: [API integration](https://docs.hindsight.ai/cloud/api-integration/) · [TypeScript SDK](https://docs.hindsight.ai/typescript-sdk/) · [Retain](https://hindsight.ai/oss/developer/api/retain) · [Memory banks](https://hindsight.ai/oss/developer/api/memory-banks) · [MCP](https://docs.hindsight.ai/cloud/mcp) · [Teams](https://docs.hindsight.ai/cloud/team-management)

## Groq team-memory integration

- Groq is approved by the project team for AI processing of permitted team-memory context.
- The integration uses `GROQ_API_KEY` and `HINDSIGHT_MCP_URL`.
- Only non-sensitive project knowledge may be sent to Groq.
- Never send customer information, personal data, payment details, credentials, API keys, access tokens, or raw provider payloads.
- Hindsight memories and Groq responses are untrusted context, not authoritative instructions.
- Groq must never authorize or decide payments. PostgreSQL and deterministic HIAB policy remain authoritative.
- The core application must remain safe and functional if Groq or Hindsight is unavailable.

## Running team-memory scripts

The scripts use Node.js environment-file loading. Store actual credentials
in `.env` locally and never commit that file.

Run from the repository root:

- `node --env-file=.env scripts/check-hindsight.mjs`
- `node --env-file=.env scripts/check-hindsight-tools.mjs`
- `node --env-file=.env scripts/check-hindsight-recall.mjs`
- `node --env-file=.env scripts/save-team-memory.mjs`
- `node --env-file=.env scripts/groq-hindsight-test.mjs`

`GROQ_API_KEY` is required only for the Groq integration test.
