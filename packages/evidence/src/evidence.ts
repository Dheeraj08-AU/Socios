// Authorization evidence (FR-011 to FR-013; systemdesign.md section 8): an Ed25519-signed JWS for
// each authorized payment. Anyone with the public keys can check the signature; HIAB's verifier also
// checks expiry, revocation, stop state, the exact payment and single use. This simulates bank
// verification: no bank is known to accept it.
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { decodeProtectedHeader, errors, jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { approvals, evidence, payments, permissionVersions, stopStates, withTx, type Db, type Tx } from '#db';
import { constantTimeEqual, decryptField, encryptField, sha256 } from '#crypto';
import { audit } from '#audit';
import { HiabError } from '#shared';
import { signingKeys } from './keys.ts';

/** How long evidence stays usable. PLACEHOLDER (PLACEHOLDERS.md P-18). */
export const EVIDENCE_TTL_SECONDS = 60 * 60;
export const EVIDENCE_ISSUER = 'hiab';
export const EVIDENCE_TYPE = 'hiab-evidence+jwt';

/** What the evidence states. Field names are short because the token travels with the payment. */
export type EvidenceClaims = {
  jti: string;
  iss: typeof EVIDENCE_ISSUER;
  iat: number;
  exp: number;
  person: string;
  agent: string;
  payment: string;
  merchant: { ref: string; name: string; verified: boolean };
  amount: { value: number; currency: string };
  permission: { id: string; version: number };
  decision: 'AUTHORIZED';
  /** The approval that let it through, or null when no approval was needed. */
  approval: string | null;
  /** The person's and agent's stop versions combined when it was issued. */
  stop: number;
};

export const jwsContext = (paymentId: string) => `evidence.jws:${paymentId}`;

/** The combined stop version of a person and agent, as `shareStopState` computes it. */
async function stopVersion(db: Db | Tx, personId: string, agentId: string): Promise<{ version: number; stopped: boolean }> {
  const rows = await db
    .select({ version: stopStates.version, stopped: stopStates.stopped })
    .from(stopStates)
    .where(and(eq(stopStates.personId, personId), sql`(${stopStates.agentId} IS NULL OR ${stopStates.agentId} = ${agentId})`));
  return { version: rows.reduce((sum, row) => sum + row.version, 0), stopped: rows.some((row) => row.stopped) };
}

/**
 * Signs evidence for an AUTHORIZED payment, in the transaction that authorized it, and stores it
 * encrypted. Returns the token; its `jti` is the reference to send with the payment.
 */
export async function issueEvidence(tx: Tx, paymentId: string): Promise<{ jti: string; jws: string; expiresAt: Date }> {
  const { rows } = await tx.execute<{
    person_id: string; agent_id: string; merchant_ref: string; merchant_name: string; merchant_verified: boolean;
    amount: string; currency: string; state: string; permission_id: string | null; version: number | null;
  }>(sql`
    SELECT p.person_id, p.agent_id, p.merchant_ref, p.merchant_name, p.merchant_verified, p.amount, p.currency, p.state,
           v.permission_id, v.version
    FROM payments p LEFT JOIN permission_versions v ON v.id = p.permission_version_id
    WHERE p.id = ${paymentId}`);
  const payment = rows[0];
  if (!payment) throw new HiabError('NOT_FOUND', 'Payment not found');
  if (payment.state !== 'AUTHORIZED' || payment.permission_id === null || payment.version === null) {
    throw new HiabError('STATE_CONFLICT', 'Evidence is issued only for authorized payments');
  }
  const [approved] = await tx
    .select({ id: approvals.id })
    .from(approvals)
    .where(and(eq(approvals.paymentId, paymentId), eq(approvals.state, 'APPROVED')));

  const keys = signingKeys();
  const key = keys.privateKeys.get(keys.active);
  if (!key) throw new Error('active signing key missing');
  const jti = randomUUID();
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = new Date((issuedAt + EVIDENCE_TTL_SECONDS) * 1000);
  const claims: Omit<EvidenceClaims, 'jti' | 'iss' | 'iat' | 'exp'> = {
    person: payment.person_id,
    agent: payment.agent_id,
    payment: paymentId,
    merchant: { ref: payment.merchant_ref, name: payment.merchant_name, verified: payment.merchant_verified },
    amount: { value: Number(payment.amount), currency: payment.currency },
    permission: { id: payment.permission_id, version: payment.version },
    decision: 'AUTHORIZED',
    approval: approved?.id ?? null,
    stop: (await stopVersion(tx, payment.person_id, payment.agent_id)).version,
  };
  const jws = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', kid: keys.active, typ: EVIDENCE_TYPE })
    .setJti(jti)
    .setIssuer(EVIDENCE_ISSUER)
    .setIssuedAt(issuedAt)
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(key);

  await tx.insert(evidence).values({ paymentId, jti, keyId: keys.active, jwsEnc: await encryptField(jws, jwsContext(paymentId)), expiresAt });
  await audit(tx, {
    personId: payment.person_id,
    actor: 'system:evidence',
    action: 'evidence.issued',
    subject: `payment:${paymentId}`,
    data: { jti, keyId: keys.active, expiresAt: expiresAt.toISOString(), approval: claims.approval },
  });
  return { jti, jws, expiresAt };
}

/** The current evidence of a payment, for C's worker to send with it. */
export async function evidenceForPayment(db: Db | Tx, paymentId: string): Promise<{ jti: string; jws: string } | null> {
  const [row] = await db
    .select({ jti: evidence.jti, jwsEnc: evidence.jwsEnc })
    .from(evidence)
    .where(and(eq(evidence.paymentId, paymentId), sql`${evidence.revokedAt} IS NULL AND ${evidence.consumedAt} IS NULL AND ${evidence.expiresAt} > now()`))
    .orderBy(sql`${evidence.createdAt} DESC`)
    .limit(1);
  if (!row) return null;
  return { jti: row.jti, jws: await decryptField(row.jwsEnc, jwsContext(paymentId)) };
}

export type VerifyFailure = 'malformed' | 'unknown-key' | 'bad-signature' | 'expired' | 'not-issued' | 'revoked' | 'replayed' | 'stopped' | 'mismatch';
export type Verification = { valid: true; claims: EvidenceClaims } | { valid: false; reason: VerifyFailure };

/** What the verifier sees in the payment it is asked to accept. Every given field must match exactly. */
export type ExpectedPayment = { paymentId?: string; merchantRef?: string; amount?: { value: number; currency: string } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function shapeOk(payload: JWTPayload): payload is JWTPayload & EvidenceClaims {
  const p = payload as Partial<EvidenceClaims>;
  return (
    typeof p.jti === 'string' && UUID.test(p.jti) && typeof p.payment === 'string' && typeof p.person === 'string' &&
    typeof p.agent === 'string' && p.decision === 'AUTHORIZED' && typeof p.stop === 'number' &&
    typeof p.amount?.value === 'number' && typeof p.amount.currency === 'string' && typeof p.merchant?.ref === 'string' &&
    typeof p.permission?.id === 'string' && typeof p.permission.version === 'number'
  );
}

/**
 * Checks evidence (POST /verify): signature and key, expiry, that HIAB issued exactly this token and
 * has not revoked or used it, that no stop happened since, that the payment and permission still match
 * the claims, and that `expected` matches. With `consume`, a valid token is used up (single use).
 */
export async function verifyEvidence(db: Db, token: unknown, options: { consume?: boolean; expected?: ExpectedPayment } = {}): Promise<Verification> {
  const fail = (reason: VerifyFailure): Verification => ({ valid: false, reason });
  if (typeof token !== 'string' || token.length > 4096 || token.split('.').length !== 3) return fail('malformed');

  let kid: string | undefined;
  try {
    kid = decodeProtectedHeader(token).kid;
  } catch {
    return fail('malformed');
  }
  const publicKey = kid === undefined ? undefined : signingKeys().publicKeys.get(kid);
  if (!publicKey) return fail('unknown-key');

  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, publicKey, { algorithms: ['EdDSA'], issuer: EVIDENCE_ISSUER, typ: EVIDENCE_TYPE }));
  } catch (error) {
    if (error instanceof errors.JWTExpired) return fail('expired');
    if (error instanceof errors.JWSSignatureVerificationFailed) return fail('bad-signature');
    return fail('malformed');
  }
  if (!shapeOk(payload)) return fail('malformed');
  const claims = payload;

  return withTx(db, async (tx) => {
    const [row] = await tx.select().from(evidence).where(eq(evidence.jti, claims.jti)).for('update');
    if (!row || row.paymentId !== claims.payment || row.keyId !== kid) return fail('not-issued');
    // Exactly the token HIAB issued, not another one signed with the same key and claims.
    const stored = await decryptField(row.jwsEnc, jwsContext(row.paymentId));
    if (!constantTimeEqual(sha256(stored), sha256(token))) return fail('not-issued');
    if (row.revokedAt !== null) return fail('revoked');
    if (row.consumedAt !== null) return fail('replayed');
    if (row.expiresAt.getTime() <= Date.now()) return fail('expired');

    const [payment] = await tx
      .select({ personId: payments.personId, agentId: payments.agentId, merchantRef: payments.merchantRef, amount: payments.amount, currency: payments.currency, state: payments.state, versionId: payments.permissionVersionId })
      .from(payments)
      .where(eq(payments.id, claims.payment));
    const [version] = payment?.versionId
      ? await tx.select({ permissionId: permissionVersions.permissionId, version: permissionVersions.version }).from(permissionVersions).where(eq(permissionVersions.id, payment.versionId))
      : [];
    const stop = await stopVersion(tx, claims.person, claims.agent);
    if (stop.stopped || stop.version !== claims.stop) return fail('stopped');
    const matches =
      payment !== undefined && version !== undefined &&
      ['AUTHORIZED', 'SUBMITTING', 'UNKNOWN'].includes(payment.state) &&
      payment.personId === claims.person && payment.agentId === claims.agent && payment.merchantRef === claims.merchant.ref &&
      payment.amount === claims.amount.value && payment.currency === claims.amount.currency &&
      version.permissionId === claims.permission.id && version.version === claims.permission.version &&
      (options.expected?.paymentId === undefined || options.expected.paymentId === claims.payment) &&
      (options.expected?.merchantRef === undefined || options.expected.merchantRef === claims.merchant.ref) &&
      (options.expected?.amount === undefined || (options.expected.amount.value === claims.amount.value && options.expected.amount.currency === claims.amount.currency));
    if (!matches) return fail('mismatch');

    if (options.consume === true) {
      await tx.update(evidence).set({ consumedAt: sql`now()` }).where(eq(evidence.id, row.id));
    }
    return { valid: true, claims };
  });
}
