'use client';

import type { CaseView } from '#shared';
import { useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';

export function CaseActions({ item }: { item: CaseView }) {
  const [current, setCurrent] = useState(item);
  const [error, setError] = useState('');

  async function update(action: 'recognize' | 'report') {
    setError('');
    const response = await fetch(`/v1/cases/${current.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const body: unknown = await response.json();
    if (!response.ok) {
      setError(parseApiError(body).error.message);
      return;
    }
    setCurrent(body as CaseView);
  }

  if (current.status === 'resolved') {
    return <p className="notice">This case is resolved.</p>;
  }

  return (
    <div className="actions">
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      <p className="status status-pending">Status: {current.status}</p>
      <button type="button" className="button button-primary" onClick={() => void update('recognize')}>
        I recognize this
      </button>
      <button type="button" className="button button-secondary" onClick={() => void update('report')}>
        Report this
      </button>
    </div>
  );
}
