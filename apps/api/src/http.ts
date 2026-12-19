// Error format, rate limits and request helpers shared by every route (specs/api.md, Errors).
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { API_ERROR_CODES, HiabError, type ApiErrorCode } from '#shared';

const STATUS = new Map<ApiErrorCode, number>(
  Object.entries(API_ERROR_CODES).flatMap(([status, codes]) => codes.map((code) => [code, Number(status)] as const)),
);

export function sendError(request: FastifyRequest, reply: FastifyReply, code: ApiErrorCode, message: string) {
  return reply.code(STATUS.get(code) ?? 400).send({ error: { code, message, requestId: request.id } });
}

/** PostgreSQL errors that mean "could not decide safely right now", never a bug in the request. */
const RETRYABLE_PG = new Set(['40001', '40P01', '55P03', '57014', '57P01', '53300', '08000', '08003', '08006']);

function pgCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
}

/**
 * Turns any thrown error into the API error format. Expected failures carry their own code and
 * message. Anything else is logged with the request ID and reported as UNAVAILABLE: every route runs
 * in one transaction, so nothing was changed, and no internal detail reaches the caller.
 */
export function handleError(error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof HiabError) return sendError(request, reply, error.code, error.message);
  const status = (error as FastifyError).statusCode;
  if (status !== undefined && status >= 400 && status < 500 && !pgCode(error)) {
    if (status === 429) return sendError(request, reply, 'RATE_LIMITED', 'Too many requests; try again shortly');
    return sendError(request, reply, 'INVALID_INPUT', status === 413 ? 'The request is too large' : 'The request is not valid');
  }
  const code = pgCode(error);
  if (code !== undefined && RETRYABLE_PG.has(code)) {
    request.log.warn({ pg: code }, 'database busy');
    return sendError(request, reply, 'UNAVAILABLE', 'HIAB is busy; nothing was changed. Try again.');
  }
  request.log.error({ err: error }, 'unexpected error');
  return sendError(request, reply, 'UNAVAILABLE', 'Something went wrong; nothing was changed. Try again.');
}

/**
 * Fixed-window counters in process memory. PLACEHOLDER (PLACEHOLDERS.md P-19): limits and a shared
 * store (for example Redis) when more than one API process runs.
 */
export class RateLimiter {
  readonly #windows = new Map<string, { count: number; resetAt: number }>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Counts one hit; throws RATE_LIMITED once `max` is passed within `windowMs`. */
  hit(bucket: string, key: string, max: number, windowMs: number): void {
    const now = this.#now();
    if (this.#windows.size > 50_000) {
      for (const [id, window] of this.#windows) if (window.resetAt <= now) this.#windows.delete(id);
    }
    const id = `${bucket}\u0000${key}`;
    const window = this.#windows.get(id);
    if (!window || window.resetAt <= now) {
      this.#windows.set(id, { count: 1, resetAt: now + windowMs });
      return;
    }
    window.count += 1;
    if (window.count > max) throw new HiabError('RATE_LIMITED', 'Too many requests; try again shortly');
  }
}

/** PLACEHOLDER limits (P-19): [max, window in ms]. */
export type Limits = Record<'perIp' | 'signIn' | 'agentPayments' | 'agentReads' | 'verify' | 'cspReports', readonly [number, number]>;

export const LIMITS: Limits = {
  perIp: [600, 60_000],
  signIn: [30, 10 * 60_000],
  agentPayments: [120, 60_000],
  agentReads: [600, 60_000],
  verify: [300, 60_000],
  cspReports: [60, 60_000],
};
