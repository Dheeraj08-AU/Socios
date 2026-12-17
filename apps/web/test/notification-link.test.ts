import { describe, expect, it } from 'vitest';
import { safeNotificationLink } from '../src/lib/notification-link.ts';

describe('safeNotificationLink', () => {
  it('keeps an app path and drops any other link', () => {
    expect(safeNotificationLink('/payments/0193f5a0-0000-7000-8000-00000000c007')).toBe(
      '/payments/0193f5a0-0000-7000-8000-00000000c007',
    );
    expect(safeNotificationLink('https://example.invalid/phish')).toBeUndefined();
    expect(safeNotificationLink('//example.invalid/phish')).toBeUndefined();
  });
});
