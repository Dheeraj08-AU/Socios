import type { ApiErrorCode } from './views.ts';

/**
 * An expected failure with the API error code it maps to (specs/api.md, Errors). The message is
 * shown to the caller, so it must not contain secrets or another person's data.
 */
export class HiabError extends Error {
  override readonly name = 'HiabError';
  readonly code: ApiErrorCode;

  constructor(code: ApiErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}
