'use client';

import type { RevokeResult } from '#shared';
import { useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';
import { formatMoney } from '../lib/format.ts';

export function RevokePanel({
  permissionId,
  onRevoked,
}: {
  permissionId: string;
  onRevoked: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<RevokeResult | null>(null);
  const [error, setError] = useState('');

  async function revoke() {
    setError('');
    try {
      const response = await fetch(`/v1/permissions/${permissionId}/revoke`, { method: 'POST' });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError(parseApiError(body).error.message);
        return;
      }
      setResult(body as RevokeResult);
      onRevoked();
    } catch {
      setError("We can't tell whether this finished. Reload before trying again.");
    }
  }

  if (result) {
    return (
      <section className="notice" aria-labelledby="revoke-result">
        <h2 id="revoke-result">Permission revoked</h2>
        <p>Payments that had not been sent to the provider were cancelled.</p>
        {result.outstanding.length === 0 ? (
          <p>No payments were already with the provider.</p>
        ) : (
          <ul className="plain-list">
            {result.outstanding.map((payment) => (
              <li key={payment.id}>
                {payment.merchantName} · {payment.merchantRef}
                {payment.merchantVerified ? '' : ' · unverified'} · {formatMoney(payment.amount)} · {payment.state}.
                This payment may still complete.
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section>
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      {confirming ? (
        <div className="notice">
          <p>Revoke this permission? The agent will not be able to use it again.</p>
          <div className="actions">
            <button type="button" className="button button-primary" onClick={() => void revoke()}>
              Confirm revoke
            </button>
            <button type="button" className="button button-secondary" onClick={() => { setConfirming(false); }}>
              Keep permission
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="button button-secondary" onClick={() => { setConfirming(true); }}>
          Revoke
        </button>
      )}
    </section>
  );
}
