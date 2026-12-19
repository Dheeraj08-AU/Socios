import type { Metadata } from 'next';
import Link from 'next/link';
import { AgentRegister } from '../../components/agent-register.tsx';
import { AgentToken } from '../../components/agent-token.tsx';
import { ApiErrorView } from '../../components/api-error.tsx';
import { listAgents, listPermissions } from '../../lib/api.ts';
import { formatMoney } from '../../lib/format.ts';

export const metadata: Metadata = { title: 'Agents' };

export default async function AgentsPage() {
  const [agents, permissions] = await Promise.all([listAgents(), listPermissions('active')]);
  if (!agents.ok) return <ApiErrorView error={agents.error} />;
  if (!permissions.ok) return <ApiErrorView error={permissions.error} />;

  return (
    <>
      <header className="page-header">
        <h1>Agents</h1>
        <p className="lead">Each agent that may ask to spend, and the permissions it holds.</p>
      </header>
      <AgentRegister />
      {agents.data.items.length === 0 ? (
        <p className="notice">No agents yet.</p>
      ) : (
        <ul className="stack">
          {agents.data.items.map((agent) => {
            const held = permissions.data.items.filter((permission) => permission.agentId === agent.id);
            return (
              <li key={agent.id} className="card agent-card">
                <div className="permission-row-head">
                  <h2>{agent.name}</h2>
                  <p className="status">{agent.status}</p>
                </div>
                <AgentToken
                  agentId={agent.id}
                  createdAt={agent.createdAt}
                  disabled={agent.status !== 'active'}
                  hasActiveToken={agent.hasActiveToken}
                />
                {held.length === 0 ? (
                  <p>No active permissions.</p>
                ) : (
                  <ul className="plain-list">
                    {held.map((permission) => (
                      <li key={permission.id}>
                        <Link href={`/permissions/${permission.id}`}>
                          Up to {formatMoney(permission.perPaymentMax)} per payment · version {permission.version}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
