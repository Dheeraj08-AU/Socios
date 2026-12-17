import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { z } from 'zod';
import { passkeyChallenges, passkeys, persons, type Tx } from '#db';
import { constantTimeEqual, hashCanonical } from '#crypto';
import { audit } from '#audit';
import { HiabError } from '#shared';
import { createPerson, displayNameSchema, emailSchema, parseInput } from './persons.ts';

export type { AuthenticationResponseJSON, RegistrationResponseJSON };

/** The site passkeys belong to (PLACEHOLDERS.md P-13). */
export type RelyingParty = {
  /** Domain, for example `hiab.example`; `localhost` in development. */
  id: string;
  name: string;
  /** Exact origins the web app is served from, for example `https://hiab.example`. */
  origins: string[];
};

type Env = Readonly<Record<string, string | undefined>>;

/** HIAB_RP_ID, HIAB_RP_ORIGINS (comma-separated) and optional HIAB_RP_NAME. */
export function relyingPartyFromEnv(env: Env = process.env): RelyingParty {
  const id = env['HIAB_RP_ID']?.trim();
  const origins = (env['HIAB_RP_ORIGINS'] ?? '').split(',').map((origin) => origin.trim()).filter(Boolean);
  if (!id) throw new Error('HIAB_RP_ID is not set; see .env.example');
  if (origins.length === 0) throw new Error('HIAB_RP_ORIGINS is not set; see .env.example');
  for (const origin of origins) {
    const url = new URL(origin);
    if (url.origin !== origin) throw new Error('HIAB_RP_ORIGINS entries must be bare origins, like https://hiab.example');
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') throw new Error('HIAB_RP_ORIGINS must use https outside localhost');
  }
  return { id, name: env['HIAB_RP_NAME']?.trim() || 'HIAB', origins };
}

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
/** How long a person has to confirm a risky action with their passkey. */
export const CONFIRMATION_TTL_MS = 2 * 60 * 1000;

/** What a confirmation is for. Each assertion answers one challenge made for one of these. */
export const CONFIRMATION_PURPOSES = [
  'permission.grant',
  'permission.change',
  'stop.release',
  'agent.token',
  'account.close',
  'approval',
] as const;
export type ConfirmationPurpose = (typeof CONFIRMATION_PURPOSES)[number];
type Purpose = 'register' | 'login' | ConfirmationPurpose;

const failed = (cause?: unknown) => new HiabError('UNAUTHENTICATED', 'The passkey check failed', { cause });

/**
 * Stores a new single-use challenge. `binding` is a hash of exactly what the answer will approve;
 * the same hash must be presented when the answer is checked.
 */
export async function createChallenge(
  tx: Tx,
  input: { purpose: Purpose; personId?: string; binding?: Buffer; expiresAt?: Date },
): Promise<string> {
  const challenge = randomBytes(32).toString('base64url');
  await tx.insert(passkeyChallenges).values({
    challenge,
    purpose: input.purpose,
    personId: input.personId ?? null,
    binding: input.binding ?? null,
    expiresAt: input.expiresAt ?? new Date(Date.now() + CHALLENGE_TTL_MS),
  });
  return challenge;
}

const clientDataSchema = z.object({ challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const credentialSchema = z.object({ response: z.object({ clientDataJSON: z.string().max(4096) }) });

/** The challenge a browser's answer claims to respond to. */
function challengeOf(credential: unknown): string {
  try {
    const decoded = Buffer.from(credentialSchema.parse(credential).response.clientDataJSON, 'base64url').toString('utf8');
    return clientDataSchema.parse(JSON.parse(decoded)).challenge;
  } catch (error) {
    throw failed(error);
  }
}

/** Uses up a challenge if it matches; otherwise throws UNAUTHENTICATED without saying why. */
async function consumeChallenge(
  tx: Tx,
  challenge: string,
  expected: { purpose: Purpose; binding?: Buffer },
): Promise<{ personId: string | null }> {
  const [row] = await tx
    .select()
    .from(passkeyChallenges)
    .where(eq(passkeyChallenges.challenge, challenge))
    .for('update');
  const bindingMatches =
    row?.binding == null
      ? expected.binding === undefined
      : expected.binding !== undefined && constantTimeEqual(row.binding, expected.binding);
  if (!row || row.usedAt !== null || row.expiresAt.getTime() <= Date.now() || row.purpose !== expected.purpose || !bindingMatches) {
    throw failed();
  }
  await tx.update(passkeyChallenges).set({ usedAt: sql`now()` }).where(eq(passkeyChallenges.id, row.id));
  return { personId: row.personId };
}

const registrationBinding = (email: string, displayName: string) => hashCanonical({ register: { email, displayName } });

/** Step 1 of creating an account: options for `navigator.credentials.create`. */
export async function beginRegistration(
  tx: Tx,
  rp: RelyingParty,
  input: { email: string; displayName: string },
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const email = parseInput(emailSchema, input.email, 'Email');
  const displayName = parseInput(displayNameSchema, input.displayName, 'Name');
  const challenge = await createChallenge(tx, { purpose: 'register', binding: registrationBinding(email, displayName) });
  return generateRegistrationOptions({
    rpName: rp.name,
    rpID: rp.id,
    userName: email,
    userDisplayName: displayName,
    challenge: Buffer.from(challenge, 'base64url'),
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    timeout: CHALLENGE_TTL_MS,
  });
}

/**
 * Step 2: checks the new passkey and creates the account with it. The same email and name must be
 * sent again; the challenge is bound to them.
 */
export async function finishRegistration(
  tx: Tx,
  rp: RelyingParty,
  input: { email: string; displayName: string; response: RegistrationResponseJSON },
): Promise<{ personId: string }> {
  const email = parseInput(emailSchema, input.email, 'Email');
  const displayName = parseInput(displayNameSchema, input.displayName, 'Name');
  const challenge = challengeOf(input.response);
  await consumeChallenge(tx, challenge, { purpose: 'register', binding: registrationBinding(email, displayName) });

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: input.response,
      expectedChallenge: challenge,
      expectedOrigin: rp.origins,
      expectedRPID: rp.id,
      requireUserVerification: true,
    });
  } catch (error) {
    throw failed(error);
  }
  if (!verification.verified) throw failed();
  const { credential } = verification.registrationInfo;

  const [existing] = await tx.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.credentialId, credential.id));
  if (existing) throw new HiabError('STATE_CONFLICT', 'This passkey is already registered');

  const personId = await createPerson(tx, { email, displayName });
  await tx.insert(passkeys).values({
    personId,
    credentialId: credential.id,
    publicKey: Buffer.from(credential.publicKey),
    counter: credential.counter,
    transports: credential.transports ?? [],
  });
  await audit(tx, { personId, actor: `person:${personId}`, action: 'account.passkey_added', subject: `person:${personId}` });
  return { personId };
}

/** Options for `navigator.credentials.get` to sign in. Any of the site's passkeys may answer. */
export async function beginLogin(tx: Tx, rp: RelyingParty): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const challenge = await createChallenge(tx, { purpose: 'login' });
  return generateAuthenticationOptions({
    rpID: rp.id,
    challenge: Buffer.from(challenge, 'base64url'),
    userVerification: 'required',
    timeout: CHALLENGE_TTL_MS,
  });
}

async function verifyAssertion(
  tx: Tx,
  rp: RelyingParty,
  input: { purpose: Purpose; personId?: string; binding?: Buffer; response: AuthenticationResponseJSON },
): Promise<{ personId: string }> {
  const challenge = challengeOf(input.response);
  const issued = await consumeChallenge(tx, challenge, { purpose: input.purpose, ...(input.binding && { binding: input.binding }) });
  const [passkey] = await tx
    .select({ id: passkeys.id, personId: passkeys.personId, publicKey: passkeys.publicKey, counter: passkeys.counter, transports: passkeys.transports, status: persons.status })
    .from(passkeys)
    .innerJoin(persons, eq(persons.id, passkeys.personId))
    .where(eq(passkeys.credentialId, z.string().max(1024).catch('').parse(input.response.id)))
    .for('update', { of: passkeys });
  const expectedPerson = input.personId ?? issued.personId;
  if (!passkey || passkey.status !== 'active' || (expectedPerson !== null && passkey.personId !== expectedPerson)) throw failed();
  if (issued.personId !== null && issued.personId !== passkey.personId) throw failed();

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: input.response,
      expectedChallenge: challenge,
      expectedOrigin: rp.origins,
      expectedRPID: rp.id,
      credential: {
        id: input.response.id,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: passkey.counter,
        transports: passkey.transports,
      },
      requireUserVerification: true,
    });
  } catch (error) {
    throw failed(error);
  }
  if (!verification.verified) throw failed();
  await tx
    .update(passkeys)
    .set({ counter: verification.authenticationInfo.newCounter, lastUsedAt: sql`now()` })
    .where(eq(passkeys.id, passkey.id));
  return { personId: passkey.personId };
}

/** Checks a sign-in answer. Start a session for the returned person. */
export async function finishLogin(tx: Tx, rp: RelyingParty, response: AuthenticationResponseJSON): Promise<{ personId: string }> {
  const result = await verifyAssertion(tx, rp, { purpose: 'login', response });
  await audit(tx, { personId: result.personId, actor: `person:${result.personId}`, action: 'account.signed_in', subject: `person:${result.personId}` });
  return result;
}

/**
 * Options to confirm one risky action with a fresh passkey assertion (specs/api.md, "Fresh passkey").
 * Pass `binding` to tie the answer to exact content, such as a payment intent hash.
 */
export async function beginConfirmation(
  tx: Tx,
  rp: RelyingParty,
  input: { personId: string; purpose: ConfirmationPurpose; binding?: Buffer; expiresAt?: Date },
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const challenge = await createChallenge(tx, {
    purpose: input.purpose,
    personId: input.personId,
    expiresAt: input.expiresAt ?? new Date(Date.now() + CONFIRMATION_TTL_MS),
    ...(input.binding && { binding: input.binding }),
  });
  return confirmationOptions(tx, rp, input.personId, challenge);
}

/** Options for an existing challenge, for example the one stored with an approval request. */
export async function confirmationOptions(
  tx: Tx,
  rp: RelyingParty,
  personId: string,
  challenge: string,
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const owned = await tx
    .select({ id: passkeys.credentialId, transports: passkeys.transports })
    .from(passkeys)
    .where(eq(passkeys.personId, personId));
  return generateAuthenticationOptions({
    rpID: rp.id,
    challenge: Buffer.from(challenge, 'base64url'),
    allowCredentials: owned.map((key) => ({ id: key.id, transports: key.transports as AuthenticatorTransport[] })),
    userVerification: 'required',
    timeout: CONFIRMATION_TTL_MS,
  });
}

/** Checks a confirmation answer for this person, purpose and binding. Throws UNAUTHENTICATED if it fails. */
export async function verifyConfirmation(
  tx: Tx,
  rp: RelyingParty,
  input: { personId: string; purpose: ConfirmationPurpose; binding?: Buffer; response: AuthenticationResponseJSON },
): Promise<void> {
  await verifyAssertion(tx, rp, input);
}
