import { API_ERROR_CODES, type ApiError } from '#shared';

const CODES = new Set<string>(Object.values(API_ERROR_CODES).flat());

export function unavailableError(): ApiError {
  return {
    error: {
      code: 'UNAVAILABLE',
      message: "We can't check this safely right now. Nothing was done.",
      requestId: 'local',
    },
  };
}

/** Accepts only the contract error shape. Anything else is treated as unavailable. */
export function parseApiError(body: unknown): ApiError {
  if (typeof body !== 'object' || body === null || !('error' in body)) return unavailableError();
  const error = body.error;
  if (typeof error !== 'object' || error === null) return unavailableError();
  if (!('code' in error) || !('message' in error) || !('requestId' in error)) return unavailableError();
  if (typeof error.code !== 'string' || typeof error.message !== 'string' || typeof error.requestId !== 'string') {
    return unavailableError();
  }
  if (!CODES.has(error.code)) return unavailableError();
  return { error: { code: error.code, message: error.message, requestId: error.requestId } };
}
