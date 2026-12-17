import { describe, expect, it } from 'vitest';
import { REPORTING_ENDPOINTS, contentSecurityPolicy, createNonce } from '../src/lib/security-headers.ts';

const directives = (policy: string) => new Map(policy.split('; ').map((d) => [d.split(' ')[0], d] as const));

describe('content security policy', () => {
  const prod = directives(contentSecurityPolicy('abc123', false));

  it('has every directive from specs/web.md section 9', () => {
    expect([...prod.keys()]).toEqual([
      'default-src',
      'script-src',
      'style-src',
      'img-src',
      'font-src',
      'connect-src',
      'manifest-src',
      'worker-src',
      'object-src',
      'base-uri',
      'form-action',
      'frame-ancestors',
      'require-trusted-types-for',
      'upgrade-insecure-requests',
      'report-to',
      'report-uri',
    ]);
  });

  it('allows scripts and styles only by nonce in production', () => {
    expect(prod.get('script-src')).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(prod.get('style-src')).toBe("style-src 'self' 'nonce-abc123'");
    expect(contentSecurityPolicy('abc123', false)).not.toMatch(/unsafe-/);
  });

  it('blocks framing, plugins and base changes', () => {
    expect(prod.get('frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(prod.get('object-src')).toBe("object-src 'none'");
    expect(prod.get('base-uri')).toBe("base-uri 'none'");
  });

  it('reports to the csp endpoint named in Reporting-Endpoints', () => {
    expect(prod.get('report-to')).toBe('report-to csp');
    expect(prod.get('report-uri')).toBe('report-uri /v1/csp-reports');
    expect(REPORTING_ENDPOINTS).toBe('csp="/v1/csp-reports"');
  });

  it('relaxes only eval, inline styles, Trusted Types and the HTTPS upgrade in development', () => {
    const dev = directives(contentSecurityPolicy('abc123', true));
    expect(dev.get('script-src')).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic' 'unsafe-eval'");
    expect(dev.get('style-src')).toBe("style-src 'self' 'unsafe-inline'");
    expect(dev.has('require-trusted-types-for')).toBe(false);
    expect(dev.has('upgrade-insecure-requests')).toBe(false);
    expect([...prod.keys()].filter((k) => !dev.has(k))).toEqual(['require-trusted-types-for', 'upgrade-insecure-requests']);
  });
});

describe('nonce', () => {
  it('is fresh, unpredictable base64', () => {
    const nonces = new Set(Array.from({ length: 100 }, createNonce));
    expect(nonces.size).toBe(100);
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});
