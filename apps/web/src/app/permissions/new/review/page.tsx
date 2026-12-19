import type { Metadata } from 'next';
import Link from 'next/link';
import { ApiErrorView } from '../../../../components/api-error.tsx';
import { GrantButton } from '../../../../components/grant-button.tsx';
import { listAgents, resolveMerchants } from '../../../../lib/api.ts';
import { formatMoney, formatPeriod, formatWhen } from '../../../../lib/format.ts';
import { draftFromParams, draftParams, draftToRequest } from '../../../../lib/grant.ts';

export const metadata: Metadata = { title: 'Review permission' };

function scopeText(mode: 'any' | 'allow' | 'block', list: string[], noun: string): string {
  if (mode === 'any') return `any ${noun}`;
  if (mode === 'allow') return `${list.join(', ')} only`;
  return `any ${noun} except ${list.join(', ')}`;
}

export default async function ReviewPermissionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const draft = draftFromParams(await searchParams);
  const checked = draftToRequest(draft);
  const agents = await listAgents();
  if (!agents.ok) return <ApiErrorView error={agents.error} />;
  const agent = agents.data.items.find((item) => item.id === draft.agentId);

  if (!checked.ok) {
    return (
      <div className="notice" role="alert">
        <p>{checked.message}</p>
        <p>
          <Link href={`/permissions/new?${draftParams(draft)}`}>Back to the form</Link>
        </p>
      </div>
    );
  }

  const request = checked.request;
  const period =
    request.periodLimit && request.period
      ? ` and ${formatMoney(request.periodLimit)} per ${formatPeriod(request.period)}`
      : '';
  const merchantNames = new Map(
    (await resolveMerchants(request.merchants.list)).map((merchant) => [merchant.ref, merchant.name]),
  );
  const merchantLabels = request.merchants.list.map((ref) => merchantNames.get(ref) ?? 'Unknown merchant');

  return (
    <>
      <header className="page-header">
        <h1>Review before granting</h1>
        <p className="lead">
          Agent {agent?.name ?? 'unknown'} may spend up to {formatMoney(request.perPaymentMax)} per payment
          {period} at {scopeText(request.merchants.mode, merchantLabels, 'merchant')}, until{' '}
          {formatWhen(request.validTo, request.timezone)}. Payments above {formatMoney(request.approvalThreshold)}{' '}
          need your approval.
        </p>
      </header>
      <dl className="card detail-list">
        <div>
          <dt>Categories</dt>
          <dd>{scopeText(request.categories.mode, request.categories.list, 'category')}</dd>
        </div>
        <div>
          <dt>Starts</dt>
          <dd>
            {formatWhen(request.validFrom, request.timezone)} ({request.timezone})
          </dd>
        </div>
        <div>
          <dt>Strict mode</dt>
          <dd>{request.strictMetadata ? 'On' : 'Off'}</dd>
        </div>
      </dl>
      <p className="notice">
        The real grant asks for your passkey. This development mock skips that step until the sign-in API exists.
      </p>
      <div className="actions">
        <Link href={`/permissions/new?${draftParams(draft)}`} className="button button-secondary">
          Back
        </Link>
        <GrantButton request={request} />
      </div>
    </>
  );
}
