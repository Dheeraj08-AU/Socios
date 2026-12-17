'use client';

import Link from 'next/link';

export function AccountMenu({ displayName }: { displayName: string }) {
  async function signOut() {
    await fetch('/v1/auth/logout', { method: 'POST' });
    window.location.assign('/signin');
  }

  return (
    <details className="account-menu">
      <summary>{displayName}</summary>
      <div className="account-menu-panel">
        <Link href="/account">Account</Link>
        <button type="button" className="button button-secondary" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </details>
  );
}
