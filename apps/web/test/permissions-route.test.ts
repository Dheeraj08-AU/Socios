import { describe, expect, it } from 'vitest';
import { POST } from '../src/app/v1/permissions/route.ts';

describe('POST /v1/permissions', () => {
  it('returns INVALID_INPUT for malformed JSON', async () => {
    const response = await POST(
      new Request('http://localhost/v1/permissions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{',
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } });
  });

  it('validates request bodies against the shared schema', async () => {
    const response = await POST(
      new Request('http://localhost/v1/permissions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agentId: '0193f5a0-0000-7000-8000-00000000a001',
          timezone: 'Asia/Kolkata',
          strictMetadata: false,
          perPaymentMax: { value: 10000, currency: 'INR' },
          periodLimit: { value: 5000, currency: 'INR' },
          period: 'day',
          validFrom: '2027-01-01T00:00:00.000Z',
          validTo: '2027-01-02T00:00:00.000Z',
          approvalThreshold: { value: 0, currency: 'INR' },
          merchants: { mode: 'any', list: [] },
          categories: { mode: 'any', list: [] },
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } });
  });
});
