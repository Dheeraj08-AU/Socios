'use client';

import { useEffect, useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';
import { createPasskey, getPasskey, passkeysAvailable } from '../lib/webauthn.ts';

export function SignInForm() {
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    setAvailable(passkeysAvailable());
  }, []);

  async function submit() {
    setError('');
    setPending(true);
    try {
      if (mode === 'register') {
        const optionsResponse = await fetch('/v1/auth/register/options', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, displayName }),
        });
        const options: unknown = await optionsResponse.json();
        if (!optionsResponse.ok) {
          setError(parseApiError(options).error.message);
          return;
        }
        const credential = await createPasskey(options);
        const finish = await fetch('/v1/auth/register', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, displayName, response: credential }),
        });
        const body: unknown = await finish.json();
        if (!finish.ok) {
          setError(parseApiError(body).error.message);
          return;
        }
      } else {
        const optionsResponse = await fetch('/v1/auth/login/options', { method: 'POST' });
        const options: unknown = await optionsResponse.json();
        if (!optionsResponse.ok) {
          setError(parseApiError(options).error.message);
          return;
        }
        const credential = await getPasskey(options);
        const finish = await fetch('/v1/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ response: credential }),
        });
        const body: unknown = await finish.json();
        if (!finish.ok) {
          setError(parseApiError(body).error.message);
          return;
        }
      }
      window.location.assign('/');
    } catch {
      setError('The passkey check did not finish. Try again.');
    } finally {
      setPending(false);
    }
  }

  if (available === null) return <p className="muted">Checking passkey support…</p>;

  if (!available) {
    return (
      <p className="notice" role="alert">
        This browser cannot use passkeys. There is no password sign-in.
      </p>
    );
  }

  return (
    <form
      className="grant-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      {mode === 'register' ? (
        <>
          <label>
            Name
            <input value={displayName} onChange={(event) => { setDisplayName(event.target.value); }} required maxLength={100} autoComplete="name" />
          </label>
          <label>
            Email
            <input type="email" value={email} onChange={(event) => { setEmail(event.target.value); }} required maxLength={254} autoComplete="username" />
          </label>
        </>
      ) : null}
      <button type="submit" className="button button-primary" disabled={pending}>
        {pending ? 'Waiting for your passkey…' : mode === 'register' ? 'Create account with a passkey' : 'Sign in with a passkey'}
      </button>
      <button
        type="button"
        className="button button-secondary"
        onClick={() => {
          setMode(mode === 'register' ? 'signin' : 'register');
          setError('');
        }}
      >
        {mode === 'register' ? 'I already have an account' : 'Create an account'}
      </button>
      <p className="muted">HIAB uses passkeys only. The development mock starts a session after the passkey prompt and does not check the signature.</p>
    </form>
  );
}
