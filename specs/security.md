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
