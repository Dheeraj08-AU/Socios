'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';

export function AgentRegister() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function register() {
    setPending(true);
    setError('');
    try {
      const response = await fetch('/v1/agents', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError(parseApiError(body).error.message);
        return;
      }
      setName('');
      router.refresh();
    } catch {
      setError("We can't tell whether this finished. Reload before trying again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="grant-form"
      onSubmit={(event) => {
        event.preventDefault();
        void register();
      }}
    >
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      <label>
        Agent name
        <input value={name} onChange={(event) => { setName(event.target.value); }} required maxLength={80} />
      </label>
      <button type="submit" className="button button-primary" disabled={pending}>
        {pending ? 'Registering…' : 'Register agent'}
      </button>
    </form>
  );
}
