import { describe, expect, it } from 'vitest';
import {
  draftFromParams,
  draftToRequest,
  rupeesToMoney,
  utcToZonedLocal,
  zonedLocalToUtc,
} from '../src/lib/grant.ts';

describe('rupeesToMoney', () => {
  it('converts rupees to paise', () => {
    expect(rupeesToMoney('500')).toEqual({ value: 50000, currency: 'INR' });
    expect(rupeesToMoney('500.5')).toEqual({ value: 50050, currency: 'INR' });
  });

  it('rejects zero and extra decimals', () => {
    expect(rupeesToMoney('0')).toBeNull();
    expect(rupeesToMoney('1.234')).toBeNull();
  });

  it('allows zero for an approval threshold', () => {
    expect(rupeesToMoney('0', true)).toEqual({ value: 0, currency: 'INR' });
  });
});

describe('zonedLocalToUtc', () => {
  it('reads the local time in the permission zone', () => {
    expect(zonedLocalToUtc('2027-01-31T23:59', 'Asia/Kolkata')).toBe('2027-01-31T18:29:00.000Z');
  });

  it('round-trips back to the same local time', () => {
    expect(utcToZonedLocal('2027-01-31T18:29:00.000Z', 'Asia/Kolkata')).toBe('2027-01-31T23:59');
  });

  it('rejects an invalid time zone without throwing', () => {
    expect(zonedLocalToUtc('2027-01-31T23:59', 'Not/A_Timezone')).toBeNull();
  });
});

describe('draftFromParams', () => {
  it('preserves invalid list modes so drafts fail validation', () => {
    const draft = draftFromParams({
      merchantMode: 'unexpected',
      categoryMode: 'block',
    });

    expect(draft.merchantMode).toBe('invalid');
    expect(draftToRequest(draft).ok).toBe(false);
  });

  it('accepts a zero approval threshold', () => {
    const result = draftToRequest({
      agentId: 'agent-id',
      perPaymentRupees: '5',
      periodLimitRupees: '',
      period: '',
      validFrom: '2027-01-01T00:00',
      validTo: '2027-01-02T00:00',
      approvalRupees: '0',
      merchantMode: 'any',
      merchantRefs: [],
      categoryMode: 'any',
      categories: [],
      timezone: 'UTC',
      strictMetadata: false,
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.request.approvalThreshold).toEqual({ value: 0, currency: 'INR' });
  });
});
