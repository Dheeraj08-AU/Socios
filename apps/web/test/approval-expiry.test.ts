import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApproval, mockApprovals, mockPayment, mockResolveApproval } from '../src/mocks/api.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('mock approval expiry', () => {
  it('keeps the original expiry and rejects decisions after it expires', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00.000Z'));

    const approval = mockApprovals().items[0];
    if (!approval) throw new Error('Expected a pending approval');
    expect(mockApproval(approval.id)?.expiresAt).toBe(approval.expiresAt);

    vi.setSystemTime(new Date(Date.parse(approval.expiresAt) + 1));
    expect(mockApprovals().items.some((item) => item.id === approval.id)).toBe(false);
    expect(mockResolveApproval(approval.id, 'approve')).toMatchObject({
      error: { error: { code: 'STATE_CONFLICT' } },
      status: 409,
    });
    expect(mockPayment(approval.id)).toMatchObject({ state: 'PENDING_APPROVAL', approval: 'expired' });
  });
});
