import Link from 'next/link';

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

export default function HomePage() {
  return (
    <>
      <section className="page-header" aria-labelledby="home-title">
        <p className="eyebrow">Spending control for AI agents</p>
        <h1 id="home-title">Your agents&apos; spending</h1>
        <p className="lead">Decide which agent may spend, how much, where and until when.</p>
        <div className="actions">
          <Link href="/permissions/new" className="button button-primary">
            Grant a permission
          </Link>
          <Link href="/agents" className="button button-secondary">
            Register an agent
          </Link>
        </div>
      </section>

      <section aria-labelledby="how-title">
        <h2 id="how-title" className="section-title">
          How it works
        </h2>
        <ol className="steps">
          {STEPS.map((step, index) => (
            <li key={step.href} className="card step">
              <span className="step-number" aria-hidden="true">
                {index + 1}
              </span>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
              <Link href={step.href} className="card-link">
                {step.action}
                <span aria-hidden="true"> →</span>
              </Link>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
