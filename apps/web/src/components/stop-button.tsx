'use client';

import type { StopView } from '#shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';

export function StopButton() {
  const [stopped, setStopped] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void fetch('/v1/stop')
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as StopView;
        setStopped(body.stopped);
      })
      .catch(() => undefined);
  }, []);

  async function stop() {
    setError('');
    const response = await fetch('/v1/stop', { method: 'POST' });
    const body: unknown = await response.json();
    if (!response.ok) {
      setError(parseApiError(body).error.message);
      return;
    }
    setStopped(true);
  }

  return (
    <div className="stop-control">
      {stopped ? (
        <Link href="/stop" className="button button-secondary">
          Spending stopped
        </Link>
      ) : (
        <button type="button" className="button button-primary" onClick={() => void stop()}>
          Stop spending
        </button>
      )}
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
