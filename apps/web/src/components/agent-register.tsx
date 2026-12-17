'use client';

import type { ApiError } from '#shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function AgentRegister() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  async function register() {
    setError('');
    const response = await fetch('/v1/agents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const body: unknown = await response.json();
    if (!response.ok) {
      setError((body as ApiError).error.message);
      return;
    }
    setName('');
    router.refresh();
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
      <button type="submit" className="button button-primary">
        Register agent
      </button>
    </form>
  );
}
