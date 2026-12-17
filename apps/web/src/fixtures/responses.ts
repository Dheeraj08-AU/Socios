import type { ApiError, RevokeResult } from '#shared';
import { groceryBot } from './agents.ts';
import { paymentsByState } from './payments.ts';
import { activeWithPeriodLimit } from './permissions.ts';

/** `POST /permissions/{id}/revoke` on the grocery permission, with payments still outstanding. */
export const revokeResult = {
  permission: { ...activeWithPeriodLimit, status: 'revoked' },
  agent: groceryBot,
  outstanding: [paymentsByState.AUTHORIZED, paymentsByState.SUBMITTING],
} satisfies RevokeResult;

const error = (code: string, message: string): ApiError => ({
  error: { code, message, requestId: `req_fixture_${code.toLowerCase()}` },
});

/** One error body per status in specs/api.md. */
export const errors = {
  400: error('INVALID_INPUT', 'validTo must be after validFrom'),
  401: error('UNAUTHENTICATED', 'Sign in again'),
  403: error('FORBIDDEN', 'This permission belongs to another account'),
  404: error('NOT_FOUND', 'Permission not found'),
  409: error('STATE_CONFLICT', 'This permission changed since you opened it'),
  429: error('RATE_LIMITED', 'Too many attempts, try again shortly'),
  503: error('UNAVAILABLE', 'Cannot evaluate safely right now'),
} satisfies Record<400 | 401 | 403 | 404 | 409 | 429 | 503, ApiError>;
