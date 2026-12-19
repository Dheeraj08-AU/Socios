'use client';

import type { PermissionView } from '#shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';
import type { GrantRequest } from '../lib/grant.ts';

export function GrantButton({ request }: { request: GrantRequest }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function grant() {
    setPending(true);
    setError('');
    try {
      const response = await fetch('/v1/permissions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError(parseApiError(body).error.message);
        return;
      }
      const permission = body as PermissionView;
      router.push(`/permissions/${permission.id}`);
    } catch {
      setError("We can't check this safely right now. Reload before trying again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="actions">
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" className="button button-primary" disabled={pending} onClick={() => void grant()}>
        {pending ? 'Granting…' : 'Grant'}
      </button>
    </div>
  );
}
