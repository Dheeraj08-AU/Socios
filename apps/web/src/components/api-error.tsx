import type { ApiError } from '#shared';

const MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Sign in again to continue.',
  FORBIDDEN: "You can't do this.",
  NOT_FOUND: 'That item was not found.',
  STATE_CONFLICT: 'This changed since you opened it. Reload the page.',
  RATE_LIMITED: 'Too many attempts, try again shortly.',
  UNAVAILABLE: "We can't check this safely right now. Nothing was done.",
};

export function ApiErrorView({ error }: { error: ApiError }) {
  const message = MESSAGES[error.error.code] ?? error.error.message;
  return (
    <div className="notice" role="alert">
      <p>{message}</p>
      <p className="request-id">Request {error.error.requestId}</p>
    </div>
  );
}
