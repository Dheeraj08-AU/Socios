import { describe, expect, it } from 'vitest';
import { parseApiError } from '../src/lib/api-error.ts';
import { apiOrigin } from '../src/lib/api-origin.ts';

describe('apiOrigin', () => {
  it('uses the configured origin and ignores any request host', () => {
    expect(apiOrigin({ HIAB_API_ORIGIN: 'https://api.example.test', NODE_ENV: 'production' })).toBe(
      'https://api.example.test',
    );
  });

  it('fails closed in production when the origin is missing or not an origin', () => {
    expect(apiOrigin({ NODE_ENV: 'production' })).toBeUndefined();
    expect(apiOrigin({ NODE_ENV: 'production', HIAB_API_ORIGIN: 'https://api.example.test/v1' })).toBeUndefined();
  });

  it('defaults to this app in development', () => {
    expect(apiOrigin({ NODE_ENV: 'development', PORT: '3000' })).toBe('http://127.0.0.1:3000');
  });
});

describe('parseApiError', () => {
  it('keeps a contract error and rejects an unexpected body', () => {
    expect(
      parseApiError({ error: { code: 'NOT_FOUND', message: 'Permission not found', requestId: 'req_1' } }).error.code,
    ).toBe('NOT_FOUND');
    expect(parseApiError({ message: 'nope' }).error.code).toBe('UNAVAILABLE');
  });
});
