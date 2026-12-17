'use client';

import { useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';

export function MemoryToggle({ enabled }: { enabled: boolean }) {
  const [memoryEnabled, setMemoryEnabled] = useState(enabled);
  const [error, setError] = useState('');

  async function setMemory(next: boolean) {
    setError('');
    const response = await fetch('/v1/me', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ memoryEnabled: next }),
    });
    const body: unknown = await response.json();
    if (!response.ok) {
      setError(parseApiError(body).error.message);
      return;
    }
    setMemoryEnabled(next);
  }

  return (
    <div className="actions">
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      <p>Memory is {memoryEnabled ? 'on' : 'off'}.</p>
      <button type="button" className="button button-secondary" onClick={() => void setMemory(!memoryEnabled)}>
        {memoryEnabled ? 'Turn memory off' : 'Turn memory on'}
      </button>
      <p className="muted">Memory is off until you turn it on. HIAB works with it off.</p>
    </div>
  );
}
