import { describe, expect, it } from 'vitest';
import { forAccount } from '../src/mocks/api.ts';

describe('account-scoped development mocks', () => {
  it('keeps mutable mock data separate between accounts', () => {
    const firstId = `first-${crypto.randomUUID()}`;
    const secondId = `second-${crypto.randomUUID()}`;
    const first = forAccount(firstId);
    const second = forAccount(secondId);
    expect(forAccount(firstId)).toBe(first);
    const agent = first.mockRegisterAgent('First account agent');
    expect('error' in agent).toBe(false);
    if ('error' in agent) return;

    expect(first.mockAgents().items.some((item) => item.id === agent.id)).toBe(true);
    expect(second.mockAgents().items.some((item) => item.id === agent.id)).toBe(false);

    const permission = first.mockGrant({
      agentId: agent.id,
      timezone: 'Asia/Kolkata',
      strictMetadata: false,
      perPaymentMax: { value: 1000, currency: 'INR' },
      validFrom: '2026-12-01T00:00:00.000Z',
      validTo: '2027-01-01T00:00:00.000Z',
      approvalThreshold: { value: 500, currency: 'INR' },
      merchants: { mode: 'any', list: [] },
      categories: { mode: 'any', list: [] },
    });
    expect('error' in permission).toBe(false);
    if ('error' in permission) return;
    expect(first.mockPermission(permission.id)).toBeDefined();
    expect(second.mockPermission(permission.id)).toBeUndefined();

    first.mockSetStop(true);
    expect(first.mockStop().stopped).toBe(true);
    expect(second.mockStop().stopped).toBe(false);

    const approvalId = first.mockApprovals().items[0]?.id;
    expect(approvalId).toBeDefined();
    if (!approvalId) return;
    first.mockResolveApproval(approvalId, 'approve');
    expect(first.mockApproval(approvalId)).toBeUndefined();
    expect(second.mockApproval(approvalId)).toBeDefined();
  });
});
