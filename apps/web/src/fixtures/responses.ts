import type { ApiError, ApiErrorCode, PaymentView, RevokeResult } from '#shared';
import { groceryBot } from './agents.ts';
import { paymentsByState } from './payments.ts';
import { groceryTerms } from './permissions.ts';

/**
 * `POST /permissions/{id}/revoke` on the grocery permission. `remaining` is not sent after revoke,
 * and `outstanding` holds only payments already sent to the provider; unsent ones are cancelled.
 */
export const revokeResult = {
  permission: { ...groceryTerms, status: 'revoked' },
  agent: groceryBot,
  outstanding: [paymentsByState.SUBMITTING] satisfies (PaymentView & {
    state: 'SUBMITTING' | 'UNKNOWN' | 'NEEDS_REVIEW';
  })[],
} satisfies RevokeResult;

const error = <C extends ApiErrorCode>(code: C, message: string) => ({
  error: { code, message, requestId: `req_fixture_${code.toLowerCase()}` },
});

/** One error body per code in `API_ERROR_CODES`; a code added there fails the type check until it is here. */
export const errors = {
  INVALID_INPUT: error('INVALID_INPUT', 'validTo must be after validFrom'),
  UNAUTHENTICATED: error('UNAUTHENTICATED', 'Sign in again'),
  FORBIDDEN: error('FORBIDDEN', 'This permission belongs to another account'),
  NOT_FOUND: error('NOT_FOUND', 'Permission not found'),
  IDEMPOTENCY_CONFLICT: error('IDEMPOTENCY_CONFLICT', 'This key was already used for a different request'),
  STATE_CONFLICT: error('STATE_CONFLICT', 'This permission changed since you opened it'),
  RATE_LIMITED: error('RATE_LIMITED', 'Too many attempts, try again shortly'),
  UNAVAILABLE: error('UNAVAILABLE', 'Cannot evaluate safely right now; nothing was done'),
} satisfies { [C in ApiErrorCode]: ApiError & { error: { code: C } } };
