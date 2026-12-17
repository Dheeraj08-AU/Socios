/** Where browsers send CSP violation reports (A's API, specs/api.md). */
export const CSP_REPORT_PATH = '/v1/csp-reports';

/** Content security policy from specs/web.md section 9, with a fresh nonce per request. */
export function contentSecurityPolicy(nonce: string, dev: boolean): string {
  // In development only, React's debugging needs eval and inline styles, and Turbopack's
  // hot reload loads scripts in ways Trusted Types blocks.
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["require-trusted-types-for 'script'", 'upgrade-insecure-requests']),
    'report-to csp',
    `report-uri ${CSP_REPORT_PATH}`,
  ];
  return directives.join('; ');
}

export const REPORTING_ENDPOINTS = `csp="${CSP_REPORT_PATH}"`;

/** Headers for every response, set in next.config.ts. */
export const STATIC_SECURITY_HEADERS: readonly { key: string; value: string }[] = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  {
    key: 'Permissions-Policy',
    value:
      'camera=(), microphone=(), geolocation=(), payment=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
