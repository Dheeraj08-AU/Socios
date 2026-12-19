'use client';

import type { AgentView, MerchantView } from '#shared';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { parseApiError } from '../lib/api-error.ts';
import { draftParams, draftToRequest, type GrantDraft, type ListMode, type Period } from '../lib/grant.ts';

const MODES: { value: ListMode; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'allow', label: 'Allow list' },
  { value: 'block', label: 'Block list' },
];

export function GrantForm({
  agents,
  categories,
  initial,
  permissionId,
  selectedMerchants,
}: {
  agents: AgentView[];
  categories: string[];
  initial: GrantDraft;
  permissionId?: string;
  selectedMerchants: MerchantView[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<GrantDraft>(initial);
  const zones = useMemo(() => {
    const listed = Intl.supportedValuesOf('timeZone');
    return listed.includes(draft.timezone) || !draft.timezone ? listed : [draft.timezone, ...listed];
  }, [draft.timezone]);

  useEffect(() => {
    if (initial.timezone) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setDraft((current) => (current.timezone ? current : { ...current, timezone: zone }));
  }, [initial.timezone]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MerchantView[]>([]);
  const [picked, setPicked] = useState<MerchantView[]>(selectedMerchants);
  const [error, setError] = useState('');

  function update(patch: Partial<GrantDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function search() {
    try {
      const response = await fetch(`/v1/merchants?q=${encodeURIComponent(query)}`);
      if (!response.ok) {
        setResults([]);
        setError('Cannot search merchants right now.');
        return;
      }
      const body: unknown = await response.json();
      if (typeof body !== 'object' || body === null || !('items' in body) || !Array.isArray(body.items)) {
        setResults([]);
        setError('Cannot search merchants right now.');
        return;
      }
      setResults(body.items as MerchantView[]);
      setError('');
    } catch {
      setResults([]);
      setError('Cannot search merchants right now.');
    }
  }

  function addMerchant(merchant: MerchantView) {
    if (draft.merchantMode === 'allow' && !merchant.verified) return;
    if (draft.merchantRefs.includes(merchant.ref)) return;
    setPicked((current) => [...current, merchant]);
    update({ merchantRefs: [...draft.merchantRefs, merchant.ref] });
  }

  function removeMerchant(ref: string) {
    setPicked((current) => current.filter((merchant) => merchant.ref !== ref));
    update({ merchantRefs: draft.merchantRefs.filter((item) => item !== ref) });
  }

  async function review() {
    const checked = draftToRequest(draft);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    if (!permissionId) {
      router.push(`/permissions/new/review?${draftParams(draft)}`);
      return;
    }
    const response = await fetch(`/v1/permissions/${permissionId}/versions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(checked.request),
    });
    if (!response.ok) {
      setError(parseApiError(await response.json()).error.message);
      return;
    }
    router.push(`/permissions/${permissionId}`);
    router.refresh();
  }

  return (
    <form
      className="grant-form"
      onSubmit={(event) => {
        event.preventDefault();
        void review();
      }}
    >
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}

      <label>
        Agent
        <select
          value={draft.agentId}
          disabled={Boolean(permissionId)}
          onChange={(event) => { update({ agentId: event.target.value }); }}
          required
        >
          <option value="">Choose an agent</option>
          {agents
            .filter((agent) => agent.status === 'active')
            .map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
        </select>
      </label>

      <label>
        Per-payment maximum (INR)
        <input
          inputMode="decimal"
          value={draft.perPaymentRupees}
          onChange={(event) => { update({ perPaymentRupees: event.target.value }); }}
          required
        />
      </label>

      <label>
        Period limit (INR, optional)
        <input
          inputMode="decimal"
          value={draft.periodLimitRupees}
          onChange={(event) => { update({ periodLimitRupees: event.target.value }); }}
        />
      </label>

      <label>
        Period
        <select
          value={draft.period}
          onChange={(event) => { update({ period: event.target.value as '' | Period }); }}
        >
          <option value="">No period limit</option>
          <option value="day">Day</option>
          <option value="week">Week</option>
          <option value="month">Month</option>
        </select>
      </label>

      <label>
        Valid from
        <input
          type="datetime-local"
          value={draft.validFrom}
          onChange={(event) => { update({ validFrom: event.target.value }); }}
          required
        />
      </label>

      <label>
        Valid to
        <input
          type="datetime-local"
          value={draft.validTo}
          onChange={(event) => { update({ validTo: event.target.value }); }}
          required
        />
      </label>

      <label>
        Approval threshold (INR)
        <input
          inputMode="decimal"
          value={draft.approvalRupees}
          onChange={(event) => { update({ approvalRupees: event.target.value }); }}
          required
        />
        <span className="muted">Payments above this amount ask you first.</span>
      </label>

      <fieldset>
        <legend>Merchants</legend>
        <div className="mode-row">
          {MODES.map((mode) => (
            <label key={mode.value}>
              <input
                type="radio"
                name="merchantMode"
                checked={draft.merchantMode === mode.value}
                onChange={() => { update({ merchantMode: mode.value }); }}
              />
              {mode.label}
            </label>
          ))}
        </div>
        {draft.merchantMode !== 'any' ? (
          <>
            <p className="muted">
              {draft.merchantMode === 'allow'
                ? 'Only trusted merchants can go on an allow list. A merchant that is not on the list is denied.'
                : 'A block list may include unverified merchants. They are labelled.'}
            </p>
            <div className="search-row">
              <label>
                Search merchants by name
                <input value={query} onChange={(event) => { setQuery(event.target.value); }} />
              </label>
              <button type="button" className="button button-secondary" onClick={() => void search()}>
                Search
              </button>
            </div>
            <ul className="plain-list">
              {results.map((merchant) => {
                const blocked = draft.merchantMode === 'allow' && !merchant.verified;
                return (
                  <li key={merchant.ref}>
                    <button type="button" className="button button-secondary" disabled={blocked} onClick={() => { addMerchant(merchant); }}>
                      {merchant.name} · {merchant.ref}
                      {merchant.verified ? '' : ' · unverified'}
                    </button>
                  </li>
                );
              })}
            </ul>
            <ul className="plain-list">
              {draft.merchantRefs.map((ref) => {
                const merchant = picked.find((item) => item.ref === ref);
                return (
                  <li key={ref}>
                    {merchant ? `${merchant.name} · ${merchant.ref}` : 'Unknown merchant · unverified'}
                    {merchant && !merchant.verified ? ' · unverified' : ''}{' '}
                    <button type="button" className="text-button" onClick={() => { removeMerchant(ref); }}>
                      Remove
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
      </fieldset>

      <fieldset>
        <legend>Categories</legend>
        <div className="mode-row">
          {MODES.map((mode) => (
            <label key={mode.value}>
              <input
                type="radio"
                name="categoryMode"
                checked={draft.categoryMode === mode.value}
                onChange={() => { update({ categoryMode: mode.value }); }}
              />
              {mode.label}
            </label>
          ))}
        </div>
        {draft.categoryMode !== 'any' ? (
          <ul className="check-list">
            {categories.map((category) => (
              <li key={category}>
                <label>
                  <input
                    type="checkbox"
                    checked={draft.categories.includes(category)}
                    onChange={(event) => {
                      update({
                        categories: event.target.checked
                          ? [...draft.categories, category]
                          : draft.categories.filter((item) => item !== category),
                      });
                    }}
                  />
                  {category}
                </label>
              </li>
            ))}
          </ul>
        ) : null}
      </fieldset>

      <label>
        Time zone
        <select value={draft.timezone} onChange={(event) => { update({ timezone: event.target.value }); }}>
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </select>
        <span className="muted">Day, week and month periods start at midnight in this zone.</span>
      </label>

      <label className="check">
        <input
          type="checkbox"
          checked={draft.strictMetadata}
          onChange={(event) => { update({ strictMetadata: event.target.checked }); }}
        />
        Strict mode. When a block list or category rule cannot be confirmed, deny instead of asking you.
      </label>

      <button type="submit" className="button button-primary">
        {permissionId ? 'Save change' : 'Review'}
      </button>
      {permissionId ? (
        <p className="muted">The real save asks for your passkey. This development mock skips that step.</p>
      ) : null}
    </form>
  );
}
