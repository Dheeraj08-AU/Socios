import type { PermissionStatus } from '#shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ApiErrorView } from '../../components/api-error.tsx';
import { PermissionSummary } from '../../components/permission-summary.tsx';
import { isPermissionStatus, listAgents, listPermissions } from '../../lib/api.ts';

export const metadata: Metadata = { title: 'Permissions' };

const TABS: { status: PermissionStatus; label: string }[] = [
  { status: 'active', label: 'Active' },
  { status: 'expired', label: 'Expired' },
  { status: 'revoked', label: 'Revoked' },
];

export default async function PermissionsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const requested = (await searchParams).status;
  const status: PermissionStatus = isPermissionStatus(requested) ? requested : 'active';
  const [permissions, agents] = await Promise.all([listPermissions(status), listAgents()]);
  if (!permissions.ok) return <ApiErrorView error={permissions.error} />;
  if (!agents.ok) return <ApiErrorView error={agents.error} />;

  const names = new Map(agents.data.items.map((agent) => [agent.id, agent]));

  return (
    <>
      <header className="page-header">
        <h1>Permissions</h1>
        <p className="lead">What each agent may spend, and how much is left.</p>
      </header>
      <nav aria-label="Permission status" className="tabs">
        {TABS.map((tab) => (
          <Link
            key={tab.status}
            href={`/permissions?status=${tab.status}`}
            aria-current={tab.status === status ? 'page' : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {permissions.data.items.length === 0 ? (
        <p className="notice">
          No {status} permissions.
          {status === 'active' ? (
            <>
              {' '}
              <Link href="/permissions/new">Grant a permission</Link>
            </>
          ) : null}
        </p>
      ) : (
        <ul className="stack">
          {permissions.data.items.map((permission) => (
            <li key={permission.id}>
              <PermissionSummary permission={permission} agent={names.get(permission.agentId)} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
