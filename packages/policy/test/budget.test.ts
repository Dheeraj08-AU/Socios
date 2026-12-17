import { describe, expect, it } from 'vitest';
import { periodBounds } from '../src/budget.ts';

const at = (iso: string) => new Date(iso);
const bounds = (iso: string, period: 'day' | 'week' | 'month', zone: string) => {
  const { start, end } = periodBounds(at(iso), period, zone);
  return [start.toISOString(), end.toISOString()];
};

describe('budget periods in the permission’s time zone', () => {
  it('uses local midnight in India', () => {
    expect(bounds('2026-12-17T10:00:00Z', 'month', 'Asia/Kolkata')).toEqual(['2026-11-30T18:30:00.000Z', '2026-12-31T18:30:00.000Z']);
    // 01:30 on the 18th in India is still the 17th in UTC.
    expect(bounds('2026-12-17T20:00:00Z', 'day', 'Asia/Kolkata')).toEqual(['2026-12-17T18:30:00.000Z', '2026-12-18T18:30:00.000Z']);
  });

  it('starts weeks on Monday', () => {
    // Thursday 17 December 2026.
    expect(bounds('2026-12-17T10:00:00Z', 'week', 'Asia/Kolkata')).toEqual(['2026-12-13T18:30:00.000Z', '2026-12-20T18:30:00.000Z']);
    // A Monday morning belongs to the week it starts, a Sunday night to the one before.
    expect(bounds('2026-12-13T19:00:00Z', 'week', 'Asia/Kolkata')[0]).toBe('2026-12-13T18:30:00.000Z');
    expect(bounds('2026-12-13T18:00:00Z', 'week', 'Asia/Kolkata')[0]).toBe('2026-12-06T18:30:00.000Z');
  });

  it('handles a daylight saving change: a 23-hour day in New York', () => {
    expect(bounds('2026-03-08T12:00:00Z', 'day', 'America/New_York')).toEqual(['2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z']);
    expect(bounds('2026-11-01T12:00:00Z', 'day', 'America/New_York')).toEqual(['2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z']);
  });

  it('rolls over months and years', () => {
    expect(bounds('2026-12-31T23:59:59Z', 'month', 'UTC')).toEqual(['2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z']);
    expect(bounds('2027-01-01T00:00:00Z', 'month', 'UTC')).toEqual(['2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z']);
    expect(bounds('2028-02-29T12:00:00Z', 'day', 'UTC')).toEqual(['2028-02-29T00:00:00.000Z', '2028-03-01T00:00:00.000Z']);
  });

  it('always contains the instant it was asked about', () => {
    for (const zone of ['Asia/Kolkata', 'America/New_York', 'Pacific/Chatham', 'UTC', 'Australia/Lord_Howe']) {
      for (let hour = 0; hour < 24 * 400; hour += 37) {
        const instant = new Date(Date.UTC(2026, 0, 1) + hour * 3_600_000);
        for (const period of ['day', 'week', 'month'] as const) {
          const { start, end } = periodBounds(instant, period, zone);
          expect(start.getTime()).toBeLessThanOrEqual(instant.getTime());
          expect(end.getTime()).toBeGreaterThan(instant.getTime());
        }
      }
    }
  });
});
