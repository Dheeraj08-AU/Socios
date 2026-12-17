import { describe, expect, it } from 'vitest';
import { rupeesToMoney, utcToZonedLocal, zonedLocalToUtc } from '../src/lib/grant.ts';

describe('rupeesToMoney', () => {
  it('converts rupees to paise', () => {
    expect(rupeesToMoney('500')).toEqual({ value: 50000, currency: 'INR' });
    expect(rupeesToMoney('500.5')).toEqual({ value: 50050, currency: 'INR' });
  });

  it('rejects zero and extra decimals', () => {
    expect(rupeesToMoney('0')).toBeNull();
    expect(rupeesToMoney('1.234')).toBeNull();
  });
});

describe('zonedLocalToUtc', () => {
  it('reads the local time in the permission zone', () => {
    expect(zonedLocalToUtc('2027-01-31T23:59', 'Asia/Kolkata')).toBe('2027-01-31T18:29:00.000Z');
  });

  it('round-trips back to the same local time', () => {
    expect(utcToZonedLocal('2027-01-31T18:29:00.000Z', 'Asia/Kolkata')).toBe('2027-01-31T23:59');
  });
});
