// What every route, including C's route plugins, gets: the database, sign-in checks and limits.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { withTx, type Db, type Tx } from '#db';
import { hashCanonical } from '#crypto';
import {
  authenticateAgent,
  authenticateSession,
  verifyConfirmation,
  type AgentAuth,
  type AuthenticationResponseJSON,
  type ConfirmationPurpose,
  type RelyingParty,
  type SessionAuth,
} from '#identity';
import { HiabError, nullMemory, type Memory } from '#shared';
import { LIMITS, RateLimiter, type Limits } from './http.ts';

export type ApiOptions = {
  db: Db;
  rp: RelyingParty;
  /** C's memory; defaults to none. */
  memory?: Memory;
  /** C's route plugins, registered under /v1 with this context. */
  plugins?: HiabPlugin[];
  /** Defaults to true unless an allowed origin is plain http (local development). */
  secureCookie?: boolean;
  /** Trust X-Forwarded-For from a reverse proxy (set only behind one). */
  trustProxy?: boolean;
  logger?: boolean;
  limiter?: RateLimiter;
  /** Overrides of the PLACEHOLDER limits (P-19). */
  limits?: Partial<Limits>;
};

export type ApiContext = {
  db: Db;
  rp: RelyingParty;
  memory: Memory;
  limiter: RateLimiter;
  limits: Limits;
  cookieName: string;
  secureCookie: boolean;
  /** The signed-in person, or UNAUTHENTICATED. */
  session(request: FastifyRequest): Promise<SessionAuth>;
  /** The agent behind the bearer token, or UNAUTHENTICATED. */
  agent(request: FastifyRequest): Promise<AgentAuth>;
  /** Runs `fn` in one transaction. */
  tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
};

/**
 * A route plugin from another package (C's `/upcoming`, `/cases`, `/notifications`, `/push`,
 * `/webhooks`, `/ask`, `/agent/context`). Browser routes get the Origin check automatically; a route
 * called by machines (webhooks) sets `config: { browser: false }`.
 */
export type HiabPlugin = (app: FastifyInstance, context: ApiContext) => Promise<void>;

declare module 'fastify' {
  interface FastifyContextConfig {
    /** false for routes called by machines, which skip the Origin check. Default true. */
    browser?: boolean;
  }
}

const sessions = new WeakMap<FastifyRequest, Promise<SessionAuth>>();
const agents = new WeakMap<FastifyRequest, Promise<AgentAuth>>();

export function createContext(options: ApiOptions): ApiContext {
  const secureCookie = options.secureCookie ?? options.rp.origins.every((origin) => origin.startsWith('https://'));
  // __Host- cookies must be Secure, on path /, with no domain: the browser then refuses any other site's copy.
  const cookieName = secureCookie ? '__Host-hiab_session' : 'hiab_session';
  const { db } = options;
  return {
    db,
    rp: options.rp,
    memory: options.memory ?? nullMemory,
    limiter: options.limiter ?? new RateLimiter(),
    limits: { ...LIMITS, ...options.limits },
    cookieName,
    secureCookie,
    session(request) {
      let found = sessions.get(request);
      if (!found) {
        found = (async () => {
          const token = request.cookies[cookieName];
          const auth = token ? await authenticateSession(db, token) : null;
          if (!auth) throw new HiabError('UNAUTHENTICATED', 'Sign in again');
          return auth;
        })();
        sessions.set(request, found);
      }
      return found;
    },
    agent(request) {
      let found = agents.get(request);
      if (!found) {
        found = (async () => {
          const match = /^Bearer (\S{1,200})$/.exec(request.headers.authorization ?? '');
          const auth = match?.[1] ? await authenticateAgent(db, match[1]) : null;
          if (!auth) throw new HiabError('UNAUTHENTICATED', 'The agent token is missing, expired or revoked');
          return auth;
        })();
        agents.set(request, found);
      }
      return found;
    },
    tx: (fn) => withTx(db, fn),
  };
}

/** Purposes confirmed through POST /auth/confirm/options. Approvals have their own challenge. */
export const CONFIRMABLE = ['permission.grant', 'permission.change', 'stop.release', 'agent.token', 'account.close'] as const satisfies readonly ConfirmationPurpose[];
export type Confirmable = (typeof CONFIRMABLE)[number];

/**
 * What a fresh passkey answer approves: the person, the action, its target and the exact request
 * body (without the answer itself). The browser asks for options with the same three values.
 */
export function confirmationBinding(personId: string, purpose: Confirmable, target: string | null, body: unknown): Buffer {
  return hashCanonical({ confirm: purpose, personId, target, body: body ?? {} });
}

/** Splits `assertion` off a request body. */
export function withoutAssertion(body: unknown): { rest: Record<string, unknown>; assertion: unknown } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { rest: {}, assertion: undefined };
  const { assertion, ...rest } = body as Record<string, unknown>;
  return { rest, assertion };
}

/** Checks the fresh passkey answer for a risky action, inside the action's transaction. */
export async function confirm(
  context: ApiContext,
  tx: Tx,
  input: { personId: string; purpose: Confirmable; target: string | null; body: unknown; assertion: unknown },
): Promise<void> {
  if (typeof input.assertion !== 'object' || input.assertion === null) {
    throw new HiabError('UNAUTHENTICATED', 'Confirm this with your passkey');
  }
  await verifyConfirmation(tx, context.rp, {
    personId: input.personId,
    purpose: input.purpose,
    binding: confirmationBinding(input.personId, input.purpose, input.target, input.body),
    response: input.assertion as AuthenticationResponseJSON,
  });
}

export function setSessionCookie(context: ApiContext, reply: FastifyReply, token: string, expiresAt: Date): void {
  void reply.setCookie(context.cookieName, token, {
    httpOnly: true,
    secure: context.secureCookie,
    sameSite: 'strict',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(context: ApiContext, reply: FastifyReply): void {
  void reply.clearCookie(context.cookieName, { httpOnly: true, secure: context.secureCookie, sameSite: 'strict', path: '/' });
}
