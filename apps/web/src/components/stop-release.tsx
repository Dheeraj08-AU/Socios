'use client';

import type { StopView } from '#shared';
import { useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';

export function StopRelease({ stopped }: { stopped: boolean }) {
  const [error, setError] = useState('');

  async function release() {
    setError('');
    const response = await fetch('/v1/stop/release', { method: 'POST' });
    const body: unknown = await response.json();
    if (!response.ok) {
      setError(parseApiError(body).error.message);
      return;
    }
    const view = body as StopView;
    if (!view.stopped) window.location.assign('/');
  }

  if (!stopped) return null;

  return (
    <div className="actions">
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" className="button button-primary" onClick={() => void release()}>
        Turn spending back on
      </button>
      <p className="muted">Turning spending back on asks for your passkey. This development mock skips that step.</p>
    </div>
  );
}
