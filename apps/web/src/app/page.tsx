import type { AgentView } from '#shared';
import Link from 'next/link';
import { ApiErrorView } from '../components/api-error.tsx';
import { Gradient, Shiny, Spotlight } from '../components/effects.tsx';
import { PermissionSummary } from '../components/permission-summary.tsx';
import { listAgents, listPermissions } from '../lib/api.ts';

const STEPS = [
  {
    title: 'Register an agent',
    text: 'Add each AI agent that may ask to spend. It gets its own token, shown to you once.',
    href: '/agents',
    action: 'Go to agents',
  },
  {
    title: 'Grant a permission',
    text: 'Choose how much it may spend, where, and until when. You review every term before granting.',
    href: '/permissions/new',
    action: 'Grant a permission',
  },
  {
    title: 'Check and adjust',
    text: "See what's left of each budget, change the terms, or revoke a permission at any time.",
    href: '/permissions',
    action: 'View permissions',
  },
] as const;

const FACTS = ['Grants and changes need your passkey', 'Limits in rupees', 'Revoke at any time'] as const;

export default async function HomePage() {
  const [permissions, agents] = await Promise.all([listPermissions('active'), listAgents()]);
  const names = new Map<string, AgentView>();
  if (agents.ok) {
    for (const agent of agents.data.items) names.set(agent.id, agent);
  }

  return (
    <>
      <section className="hero" aria-labelledby="home-title">
        <p className="eyebrow">
          <Shiny>Spending control for AI agents</Shiny>
        </p>
        <h1 id="home-title">
          Your agents&apos; spending,
          <br />
          <Gradient>on your terms</Gradient>
        </h1>
        <p className="lead">Decide which agent may spend, how much, where and until when.</p>
        <div className="actions">
          <Link href="/permissions/new" className="button button-primary">
            Grant a permission
          </Link>
          <Link href="/agents" className="button button-secondary">
            Register an agent
          </Link>
        </div>
        <ul className="facts">
          {FACTS.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="active-title">
        <h2 id="active-title" className="section-title">
          Active permissions
        </h2>
        {!permissions.ok ? (
          <ApiErrorView error={permissions.error} />
        ) : !agents.ok ? (
          <ApiErrorView error={agents.error} />
        ) : permissions.data.items.length === 0 ? (
          <p className="notice">
            No active permissions. <Link href="/permissions/new">Grant a permission</Link>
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
      </section>

      <section aria-labelledby="how-title">
        <h2 id="how-title" className="section-title">
          How it works
        </h2>
        <ol className="steps">
          {STEPS.map((step, index) => (
            <li key={step.href}>
              <Spotlight className="card step">
                <span className="step-number" aria-hidden="true">
                  {index + 1}
                </span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
                <Link href={step.href} className="card-link">
                  {step.action}
                  <span aria-hidden="true"> →</span>
                </Link>
              </Spotlight>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
