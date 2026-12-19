'use client';

import type { PaymentView } from '#shared';
import { useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';
import { paymentStateLabel } from '../lib/payment-state.ts';

export function ApprovalActions({ approvalId }: { approvalId: string }) {
  const [error, setError] = useState('');
  const [result, setResult] = useState<PaymentView | null>(null);

  async function resolve(decision: 'approve' | 'reject') {
    setError('');
    try {
      const response = await fetch(`/v1/approvals/${approvalId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError(parseApiError(body).error.message);
        return;
      }
      setResult(body as PaymentView);
    } catch {
      setError("We can't tell whether this finished. Reload before trying again.");
    }
  }

  if (result) {
    return (
      <p className="notice" role="status">
        This payment is now {paymentStateLabel(result.state).toLowerCase()}.
      </p>
    );
  }

  return (
    <div className="actions">
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" className="button button-primary" onClick={() => void resolve('approve')}>
        Approve
      </button>
      <button type="button" className="button button-secondary" onClick={() => void resolve('reject')}>
        Reject
      </button>
      <p className="muted">Approving asks for your passkey. This development mock skips that step. Rejecting does not.</p>
    </div>
  );
}
