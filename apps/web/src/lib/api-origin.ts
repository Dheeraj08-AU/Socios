/**
 * API origin for server-side fetches. Never taken from request headers (P-10).
 * Production requires `HIAB_API_ORIGIN`. Development defaults to this app on localhost.
 */
export function apiOrigin(env: Record<string, string | undefined> = process.env): string | undefined {
  const configured = env.HIAB_API_ORIGIN?.trim();
  if (configured) return parseOrigin(configured);
  if (env.NODE_ENV === 'production') return undefined;
  const port = env.PORT && /^\d{1,5}$/.test(env.PORT) ? env.PORT : '3000';
  return `http://127.0.0.1:${port}`;
}

function parseOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}
