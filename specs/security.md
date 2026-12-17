# HIAB — Security Specification

Version 0.1 (draft) · No security or compliance claim is made.

## Threats and controls

Owners: **A** access, policy, encryption, keys, audit · **B** browser security (content security policy, safe rendering, no secrets in the client) · **C** provider, webhooks, memory data.

| Threat | Control |
|---|---|
| Prompt-injected or malicious agent | Server-side policy; narrow tools; no credentials; rate limits |
| Stolen agent token | Short expiry, hashed storage, revocation, kill switch |
| Account takeover | Passkeys, fresh assertion for risky actions, alerts on changes |
| Misleading merchant or purpose text | Plain-text rendering, length limits, verified merchant reference shown separately |
| Agent claiming another shop's name or ID | Trusted merchant list supplies name, category and payee; only listed merchants can be allow-listed |
| Script injection in the web app | Content security policy set by B, violation reports to `/v1/csp-reports` |
| Double spend or replay | Row locks, idempotency keys, single-use evidence |
| Forged webhook | Signature over raw body, event dedupe, confirm by status query |
| Poisoned memory | Memory cannot allow anything; treated as untrusted text |
| Cross-user leak | Ownership checks, row-level security, one bank per person |
| Insider or developer access | Separate environments and Hindsight organizations, audit chain |
| Secret leakage | Secret manager in deployment; `.env` ignored by version control; log redaction |

## Encryption and keys

- TLS for every connection.
- AES-256-GCM envelope encryption for 🔒 fields in [data-model.md](data-model.md); database and backups encrypted at rest.
- Data keys wrapped by a KMS key. Ed25519 signing keys are separate, identified by `kid`, and rotatable.
- Agents receive only their own token.

### Field encryption (`packages/crypto`)

- Each stored value holds its master key ID, its wrapped data key, a random IV, the ciphertext and the GCM tag. The tag also covers the caller's `context` (the column), so values cannot be moved between columns or rows.
- A data key is reused for up to 10,000 values or one hour, then replaced. Unwrapped data keys are cached in memory, never stored.
- Lookups on encrypted data use `keyedHash(purpose, value)`, HMAC-SHA256 with a separate hash key. Agent tokens are high-entropy, so `token_hash` is plain `sha256`.
- Request, intent and audit hashes use `hashCanonical`: SHA-256 over RFC 8785 canonical JSON.
- Keys are never logged: wrappers and hashers print key IDs only, and errors name settings, never values.

Development keys come from the environment (`HIAB_KEKS`, `HIAB_KEK_ACTIVE`, `HIAB_HASH_KEY`; `npm run crypto:keygen` prints a fresh set). Production replaces the local wrapper with a key management service through the `KeyWrapper` interface (PLACEHOLDERS.md P-09).

### Rotating and revoking a master key

1. Add the new key to `HIAB_KEKS` and make it `HIAB_KEK_ACTIVE`. New values use it; old values still read.
2. For each 🔒 column, rewrite rows where `fieldNeedsRewrap` is true with `rewrapField`. This re-wraps only the data key; the ciphertext is unchanged.
3. When no value needs a rewrap, remove the old key. Anything still under it fails with `KeyUnavailableError`, which is what revocation means.

The hash key cannot be rotated in place: every stored hash would have to be recomputed from decrypted values.

## Third parties

Hindsight Cloud is multi-tenant, and HIAB's review found no published statement on residency, encryption or certifications. Until the vendor confirms these, use synthetic data only.

## Gates before real money

A tracks this list; C supplies the provider and Hindsight items.

- [ ] Payment provider agreement and permitted use confirmed
- [ ] Applicable Indian rules reviewed by a qualified person (RBI, NPCI, data protection), or those of the chosen jurisdiction
- [ ] Card data never touches HIAB (provider-hosted collection)
- [ ] Hindsight data handling confirmed in writing
- [ ] Independent security test; critical findings fixed
- [ ] Recovery drill and key rotation performed
- [ ] Incident and dispute process written
