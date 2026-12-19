'use client';

import type { AskResponse } from '#shared';
import { useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';
import { PaymentSummary } from './payment-summary.tsx';

export function AskForm() {
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<AskResponse | null>(null);

  async function ask() {
    setError('');
    const response = await fetch('/v1/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question }),
    });
    const body: unknown = await response.json();
    if (!response.ok) {
      setError(parseApiError(body).error.message);
      return;
    }
    setResult(body as AskResponse);
  }

  return (
    <>
      <form
        className="grant-form"
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        {error ? (
          <p className="notice" role="alert">
            {error}
          </p>
        ) : null}
        <label>
          Question
          <input value={question} onChange={(event) => { setQuestion(event.target.value); }} required maxLength={500} />
        </label>
        <button type="submit" className="button button-primary">
          Ask
        </button>
      </form>
      {result ? (
        <section aria-labelledby="answer-title">
          <h2 id="answer-title">Answer</h2>
          {result.available ? (
            <>
              <p className="eyebrow">AI summary</p>
              <p>{result.answer ?? 'No summary was returned.'}</p>
              <p className="muted">Amounts below come from the payment records, not from the summary.</p>
            </>
          ) : (
            <p className="notice">Memory is off or unavailable. HIAB still works without it.</p>
          )}
          {result.records.length > 0 ? (
            <ul className="stack">
              {result.records.map((payment) => (
                <li key={payment.id}>
                  <PaymentSummary payment={payment} />
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
