'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';

export function NotificationRead({ id, read }: { id: string; read: boolean }) {
  const router = useRouter();
  const [error, setError] = useState('');

  if (read) return <p className="muted">Read</p>;

  async function markRead() {
    setError('');
    const response = await fetch(`/v1/notifications/${id}/read`, { method: 'POST' });
    const body: unknown = await response.json();
    if (!response.ok) {
      setError(parseApiError(body).error.message);
      return;
    }
    router.refresh();
  }

  return (
    <div>
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" className="button button-secondary" onClick={() => void markRead()}>
        Mark as read
      </button>
    </div>
  );
}
