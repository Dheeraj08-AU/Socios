import { PAYMENT_STATES } from '#shared';
import { describe, expect, it } from 'vitest';
import { paymentStateLabel, paymentStateTone } from '../src/lib/payment-state.ts';

describe('payment states', () => {
  it('gives every state a label and never treats a pending or denied payment as paid', () => {
    for (const state of PAYMENT_STATES) {
      expect(paymentStateLabel(state).length).toBeGreaterThan(0);
    }
    expect(paymentStateTone('SUCCEEDED')).toBe('success');
    expect(paymentStateTone('DENIED')).toBe('danger');
    expect(paymentStateTone('PENDING_APPROVAL')).toBe('pending');
    expect(paymentStateTone('UNKNOWN')).toBe('pending');
  });
});
