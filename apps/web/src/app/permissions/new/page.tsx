import type { Metadata } from 'next';
import { ApiErrorView } from '../../../components/api-error.tsx';
import { GrantForm } from '../../../components/grant-form.tsx';
import { listAgents } from '../../../lib/api.ts';
import { draftFromParams } from '../../../lib/grant.ts';
import { headers } from 'next/headers';

export const metadata: Metadata = { title: 'Grant a permission' };

async function loadCategories(): Promise<string[] | null> {
  const requestHeaders = await headers();
  const host = requestHeaders.get('host');
  if (!host) return null;
  const proto = requestHeaders.get('x-forwarded-proto') ?? 'http';
  const response = await fetch(`${proto}://${host}/v1/categories`, { cache: 'no-store' });
  if (!response.ok) return null;
  const body = (await response.json()) as { items: string[] };
  return body.items;
}

export default async function NewPermissionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [agents, categories] = await Promise.all([listAgents(), loadCategories()]);
  if (!agents.ok) return <ApiErrorView error={agents.error} />;
  if (!categories) {
    return (
      <ApiErrorView
        error={{ error: { code: 'UNAVAILABLE', message: 'Cannot load categories', requestId: 'local' } }}
      />
    );
  }

  return (
    <>
      <header className="page-header">
        <h1>Grant a permission</h1>
        <p className="lead">Choose how much the agent may spend, where, and until when.</p>
      </header>
      <GrantForm
        agents={agents.data.items}
        categories={categories}
        initial={draftFromParams(await searchParams)}
      />
    </>
  );
}
