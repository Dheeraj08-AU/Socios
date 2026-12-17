import { expect, test } from '@playwright/test';

const REQUIRED = [
  "default-src 'self'",
  "script-src 'self'",
  "'strict-dynamic'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
  'upgrade-insecure-requests',
  'report-to csp',
  'report-uri /v1/csp-reports',
];

test('production responses keep the content security policy', async ({ request }) => {
  const response = await request.get('/signin');
  expect(response.ok()).toBe(true);
  const policy = response.headers()['content-security-policy'] ?? '';
  for (const directive of REQUIRED) {
    expect(policy, directive).toContain(directive);
  }
  expect(policy).toMatch(/'nonce-[^']+'/);
  expect(policy).not.toContain("'unsafe-inline'");
  expect(policy).not.toContain("'unsafe-eval'");
  expect(response.headers()['reporting-endpoints']).toBe('csp="/v1/csp-reports"');
});
