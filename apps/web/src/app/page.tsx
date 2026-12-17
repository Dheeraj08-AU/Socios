import Link from 'next/link';
import { Gradient, HeroAurora, Shiny, Spotlight } from '../components/effects.tsx';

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

export default function HomePage() {
  return (
    <>
      <section className="hero" aria-labelledby="home-title">
        <div className="hero-bg" aria-hidden="true">
          <HeroAurora />
        </div>
        <p className="eyebrow">
          <Shiny>Spending control for AI agents</Shiny>
        </p>
        <h1 id="home-title">
          Your agents&apos; spending, <Gradient>on your terms</Gradient>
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
