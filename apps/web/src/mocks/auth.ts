import type { ApiError } from '#shared';
import type { MeView } from '../lib/me.ts';

const errors = {
  INVALID_INPUT: {
    error: { code: 'INVALID_INPUT', message: 'Enter a name and a valid email', requestId: 'req_fixture_invalid_input' },
  },
  UNAUTHENTICATED: {
    error: { code: 'UNAUTHENTICATED', message: 'Sign in again', requestId: 'req_fixture_unauthenticated' },
  },
} as const satisfies Record<string, ApiError>;

/** Development session cookie. The real API sets its own HttpOnly session cookie. */
export const MOCK_SESSION_COOKIE = 'hiab_session';

type Account = MeView & { credentialId: string };
type Pending = { purpose: 'register' | 'login'; email?: string; displayName?: string; expiresAt: number };

const CHALLENGE_TIMEOUT_MS = 300_000;
const accounts: Account[] = [];
const sessions = new Map<string, string>();
const pending = new Map<string, Pending>();

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

function challenge(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

function pendingChallenge(value: string | undefined): Pending | undefined {
  if (!value) return undefined;
  const issued = pending.get(value);
  if (issued && issued.expiresAt <= Date.now()) {
    pending.delete(value);
    return undefined;
  }
  return issued;
}

function normaliseEmail(email: string): string {
  return email.trim().normalize('NFC').toLowerCase();
}

function validEmail(email: string): boolean {
  return email.length > 2 && email.length <= 254 && email.includes('@') && !email.includes(' ');
}

function cookieValue(request: Request): string | undefined {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === MOCK_SESSION_COOKIE) return rest.join('=');
  }
  return undefined;
}

function accountFor(request: Request): Account | undefined {
  const token = cookieValue(request);
  if (!token) return undefined;
  const personId = sessions.get(token);
  return accounts.find((account) => account.id === personId);
}

function meOf(account: Account): MeView {
  return {
    id: account.id,
    email: account.email,
    displayName: account.displayName,
    memoryEnabled: account.memoryEnabled,
  };
}

function clientChallenge(response: unknown): string | undefined {
  if (typeof response !== 'object' || response === null || !('response' in response)) return undefined;
  const inner = response.response;
  if (typeof inner !== 'object' || inner === null || !('clientDataJSON' in inner)) return undefined;
  if (typeof inner.clientDataJSON !== 'string') return undefined;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(inner.clientDataJSON, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || !('challenge' in parsed)) return undefined;
    return typeof parsed.challenge === 'string' ? parsed.challenge : undefined;
  } catch {
    return undefined;
  }
}

function relyingParty(request: Request): { id: string; name: string } {
  return { id: new URL(request.url).hostname, name: 'HIAB' };
}

export function mockSignedIn(request: Request): boolean {
  return accountFor(request) !== undefined;
}

export function mockMe(request: Request): MeView | undefined {
  const account = accountFor(request);
  return account ? meOf(account) : undefined;
}

export function mockRegistrationOptions(
  request: Request,
  input: { email: unknown; displayName: unknown },
): { options: Record<string, unknown> } | { error: ApiError; status: number } {
  if (typeof input.email !== 'string' || typeof input.displayName !== 'string') {
    return { error: errors.INVALID_INPUT, status: 400 };
  }
  const email = normaliseEmail(input.email);
  const displayName = input.displayName.trim();
  if (!validEmail(email) || displayName.length < 1 || displayName.length > 100) {
    return {
      status: 400,
      error: {
        error: { code: 'INVALID_INPUT', message: 'Enter a name and a valid email', requestId: 'req_fixture_invalid_input' },
      },
    };
  }
  if (accounts.some((account) => account.email === email)) {
    return {
      status: 409,
      error: {
        error: {
          code: 'STATE_CONFLICT',
          message: 'An account with this email already exists',
          requestId: 'req_fixture_state_conflict',
        },
      },
    };
  }
  const value = challenge();
  pending.set(value, { purpose: 'register', email, displayName, expiresAt: Date.now() + CHALLENGE_TIMEOUT_MS });
  const rp = relyingParty(request);
  const userId = new Uint8Array(16);
  crypto.getRandomValues(userId);
  return {
    options: {
      rp,
      user: { id: base64url(userId), name: email, displayName },
      challenge: value,
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      timeout: CHALLENGE_TIMEOUT_MS,
      attestation: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    },
  };
}

export function mockFinishRegistration(
  request: Request,
  input: { email: unknown; displayName: unknown; response: unknown },
): { me: MeView; token: string } | { error: ApiError; status: number } {
  if (typeof input.email !== 'string' || typeof input.displayName !== 'string') {
    return { error: errors.INVALID_INPUT, status: 400 };
  }
  const email = normaliseEmail(input.email);
  const displayName = input.displayName.trim();
  const answered = clientChallenge(input.response);
  const issued = pendingChallenge(answered);
  if (!answered || !issued || issued.purpose !== 'register' || issued.email !== email || issued.displayName !== displayName) {
    return { error: errors.UNAUTHENTICATED, status: 401 };
  }
  pending.delete(answered);
  if (typeof input.response !== 'object' || input.response === null || !('id' in input.response) || typeof input.response.id !== 'string') {
    return { error: errors.UNAUTHENTICATED, status: 401 };
  }
  if (accounts.some((account) => account.email === email)) {
    return {
      status: 409,
      error: {
        error: {
          code: 'STATE_CONFLICT',
          message: 'An account with this email already exists',
          requestId: 'req_fixture_state_conflict',
        },
      },
    };
  }
  const account: Account = {
    id: `0193f5a0-0000-7000-8000-${String(accounts.length + 201).padStart(12, '0')}`,
    email,
    displayName,
    memoryEnabled: false,
    credentialId: input.response.id,
  };
  accounts.push(account);
  const token = challenge();
  sessions.set(token, account.id);
  return { me: meOf(account), token };
}

export function mockLoginOptions(request: Request): Record<string, unknown> {
  const value = challenge();
  pending.set(value, { purpose: 'login', expiresAt: Date.now() + CHALLENGE_TIMEOUT_MS });
  return {
    challenge: value,
    rpId: relyingParty(request).id,
    timeout: CHALLENGE_TIMEOUT_MS,
    userVerification: 'required',
  };
}

export function mockFinishLogin(
  response: unknown,
): { me: MeView; token: string } | { error: ApiError; status: number } {
  const answered = clientChallenge(response);
  const issued = pendingChallenge(answered);
  if (!answered || !issued || issued.purpose !== 'login') return { error: errors.UNAUTHENTICATED, status: 401 };
  pending.delete(answered);
  if (typeof response !== 'object' || response === null || !('id' in response) || typeof response.id !== 'string') {
    return { error: errors.UNAUTHENTICATED, status: 401 };
  }
  const account = accounts.find((item) => item.credentialId === response.id);
  if (!account) return { error: errors.UNAUTHENTICATED, status: 401 };
  const token = challenge();
  sessions.set(token, account.id);
  return { me: meOf(account), token };
}

export function mockLogout(request: Request): void {
  const token = cookieValue(request);
  if (token) sessions.delete(token);
}

export function mockSetMemory(request: Request, enabled: unknown): MeView | { error: ApiError; status: number } {
  const account = accountFor(request);
  if (!account) return { error: errors.UNAUTHENTICATED, status: 401 };
  if (typeof enabled !== 'boolean') return { error: errors.INVALID_INPUT, status: 400 };
  account.memoryEnabled = enabled;
  return meOf(account);
}
