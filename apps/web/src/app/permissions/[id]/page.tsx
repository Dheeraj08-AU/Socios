import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiErrorView } from '../../../components/api-error.tsx';
import { PermissionActions } from '../../../components/permission-actions.tsx';
import { allowanceText } from '../../../components/permission-summary.tsx';
import { getPermission, listAgents } from '../../../lib/api.ts';
import { formatMoney, formatWhen } from '../../../lib/format.ts';

export const metadata: Metadata = { title: 'Permission' };

function ruleText(mode: 'any' | 'allow' | 'block', list: string[], noun: string): string {
  if (mode === 'any') return `Any ${noun}`;
  const label = mode === 'allow' ? 'Only' : 'All except';
  return `${label} ${list.join(', ')}`;
}

export default async function PermissionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [permission, agents] = await Promise.all([getPermission(id), listAgents()]);
  if (!permission.ok) {
    if (permission.error.error.code === 'NOT_FOUND') notFound();
    return <ApiErrorView error={permission.error} />;
  }
  if (!agents.ok) return <ApiErrorView error={agents.error} />;

  const view = permission.data;
  const agent = agents.data.items.find((item) => item.id === view.agentId);
  const allowance = allowanceText(view);
  const readOnly = view.status !== 'active';

  return (
    <>
      <p>
        <Link href="/permissions">Back to permissions</Link>
      </p>
      <header className="page-header">
        <h1>{agent?.name ?? 'Permission'}</h1>
        <p className="status">{view.status}</p>
        <p className="lead">Version {view.version}</p>
      </header>
      <dl className="card detail-list">
        <div>
          <dt>Per-payment maximum</dt>
          <dd>{formatMoney(view.perPaymentMax)}</dd>
        </div>
        {allowance ? (
          <div>
            <dt>Remaining allowance</dt>
            <dd>{allowance}</dd>
          </div>
        ) : null}
        <div>
          <dt>Approval threshold</dt>
          <dd>Payments above {formatMoney(view.approvalThreshold)} need your approval</dd>
        </div>
        <div>
          <dt>Valid from</dt>
          <dd>
            <time dateTime={view.validFrom}>{formatWhen(view.validFrom, view.timezone)}</time>
            <span className="muted"> ({view.timezone})</span>
          </dd>
        </div>
        <div>
          <dt>Valid until</dt>
          <dd>
            <time dateTime={view.validTo}>{formatWhen(view.validTo, view.timezone)}</time>
            <span className="muted"> ({view.timezone})</span>
          </dd>
        </div>
        <div>
          <dt>Merchants</dt>
          <dd>{ruleText(view.merchants.mode, view.merchants.list, 'merchant')}</dd>
        </div>
        <div>
          <dt>Categories</dt>
          <dd>{ruleText(view.categories.mode, view.categories.list, 'category')}</dd>
        </div>
        <div>
          <dt>Strict mode</dt>
          <dd>{view.strictMetadata ? 'On. Unconfirmed merchants and categories are denied.' : 'Off. Unconfirmed merchants and categories ask you first.'}</dd>
        </div>
      </dl>
      {readOnly ? (
        <p className="notice">This permission is {view.status} and cannot be changed.</p>
      ) : (
        <PermissionActions permissionId={view.id} />
      )}
    </>
  );
}
