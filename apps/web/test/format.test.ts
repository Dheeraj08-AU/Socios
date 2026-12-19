import { describe, expect, it } from 'vitest';
import { formatMoney, formatWhen } from '../src/lib/format.ts';

describe('formatMoney', () => {
  it('shows minor units as rupees', () => {
    expect(formatMoney({ value: 145000, currency: 'INR' })).toBe('₹1,450.00');
  });
});

describe('formatWhen', () => {
  it('shows a UTC instant in the permission time zone', () => {
    expect(formatWhen('2027-01-31T18:29:59.000Z', 'Asia/Kolkata')).toContain('2027');
    expect(formatWhen('2027-01-31T18:29:59.000Z', 'Asia/Kolkata')).toMatch(/11:59/);
  });
});
