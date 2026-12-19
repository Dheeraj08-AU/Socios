'use client';

import { useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';
import { LocalTime } from './local-time.tsx';

export function AgentToken({
  agentId,
  createdAt,
  disabled,
  hasActiveToken,
}: {
  agentId: string;
  createdAt: string;
  disabled: boolean;
  hasActiveToken: boolean;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [issued, setIssued] = useState(hasActiveToken);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function issue() {
    setPending(true);
    setError('');
    setCopied(false);
    try {
      const response = await fetch(`/v1/agents/${agentId}/token`, { method: 'POST' });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError(parseApiError(body).error.message);
        return;
      }
      setToken((body as { token: string }).token);
      setIssued(true);
    } catch {
      setError("We can't check this safely right now. Reload before trying again.");
    } finally {
      setPending(false);
    }
  }

  async function copy() {
    if (!token) return;
    await navigator.clipboard.writeText(token);
    setCopied(true);
  }

  return (
    <div className="token-box">
      <p className="muted">
        Registered <LocalTime iso={createdAt} />
        {issued ? ' · Has an active token' : ' · No active token'}
      </p>
      {disabled ? null : error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      {disabled ? null : token ? (
        <>
          <p>Copy this token now. It will not be shown again, and this app does not keep it.</p>
          <p>
            <code>{token}</code>
          </p>
          <button type="button" className="button button-secondary" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy token'}
          </button>
        </>
      ) : (
        <>
          <button type="button" className="button button-secondary" disabled={pending} onClick={() => void issue()}>
            Issue token
          </button>
          <p className="muted">The real issue asks for your passkey. This development mock skips that step.</p>
        </>
      )}
    </div>
  );
}
