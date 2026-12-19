import { afterEach, describe, expect, it, vi } from 'vitest';
import { forAccount } from '../src/mocks/api.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('mock approval expiry', () => {
  it('keeps the original expiry and rejects decisions after it expires', () => {
    const mocks = forAccount('approval-expiry-test');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00.000Z'));

    const approval = mocks.mockApprovals().items[0];
    if (!approval) throw new Error('Expected a pending approval');
    expect(mocks.mockApproval(approval.id)?.expiresAt).toBe(approval.expiresAt);

    vi.setSystemTime(new Date(Date.parse(approval.expiresAt) + 1));
    expect(mocks.mockApprovals().items.some((item) => item.id === approval.id)).toBe(false);
    expect(mocks.mockResolveApproval(approval.id, 'approve')).toMatchObject({
      error: { error: { code: 'STATE_CONFLICT' } },
      status: 409,
    });
    expect(mocks.mockPayment(approval.id)).toMatchObject({ state: 'PENDING_APPROVAL', approval: 'expired' });
  });
});
