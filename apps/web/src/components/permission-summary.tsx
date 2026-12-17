import type { AgentView, PermissionView } from '#shared';
import Link from 'next/link';
import { formatMoney, formatPeriod, formatWhen } from '../lib/format.ts';

export function allowanceText(permission: PermissionView): string | null {
  if (permission.status !== 'active') return null;
  if (!permission.periodLimit || !permission.period) return 'No period limit';
  if (!permission.remaining) return null;
  return `${formatMoney(permission.remaining)} left of ${formatMoney(permission.periodLimit)} this ${formatPeriod(permission.period)}`;
}

export function PermissionSummary({
  permission,
  agent,
}: {
  permission: PermissionView;
  agent: AgentView | undefined;
}) {
  const allowance = allowanceText(permission);
  return (
    <article className="card permission-row">
      <div className="permission-row-head">
        <h2>
          <Link href={`/permissions/${permission.id}`}>{agent?.name ?? 'Unknown agent'}</Link>
        </h2>
        <p className="status">{permission.status}</p>
      </div>
      <dl className="facts-grid">
        <div>
          <dt>Per payment</dt>
          <dd>{formatMoney(permission.perPaymentMax)}</dd>
        </div>
        {allowance ? (
          <div>
            <dt>Remaining</dt>
            <dd>{allowance}</dd>
          </div>
        ) : null}
        <div>
          <dt>Valid until</dt>
          <dd>
            <time dateTime={permission.validTo}>{formatWhen(permission.validTo, permission.timezone)}</time>
            <span className="muted"> ({permission.timezone})</span>
          </dd>
        </div>
        <div>
          <dt>Version</dt>
          <dd>{permission.version}</dd>
        </div>
      </dl>
    </article>
  );
}
