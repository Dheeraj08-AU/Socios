'use client';

import Link from 'next/link';
import { useState } from 'react';

export function AccountMenu({ displayName }: { displayName: string }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function signOut() {
    setError('');
    setPending(true);
    try {
      const response = await fetch('/v1/auth/logout', { method: 'POST' });
      if (!response.ok) {
        setError("We couldn't sign you out. Please try again.");
        return;
      }
      window.location.assign('/signin');
    } catch {
      setError("We couldn't sign you out. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="account-menu">
      <summary>{displayName}</summary>
      <div className="account-menu-panel">
        <Link href="/account">Account</Link>
        {error ? (
          <p className="notice" role="alert">
            {error}
          </p>
        ) : null}
        <button type="button" className="button button-secondary" disabled={pending} onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </details>
  );
}
