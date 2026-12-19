import type { Metadata } from 'next';
import { ApiErrorView } from '../../../components/api-error.tsx';
import { GrantForm } from '../../../components/grant-form.tsx';
import { listAgents, resolveMerchants } from '../../../lib/api.ts';
import { apiOrigin } from '../../../lib/api-origin.ts';
import { draftFromParams } from '../../../lib/grant.ts';

export const metadata: Metadata = { title: 'Grant a permission' };

async function loadCategories(): Promise<string[] | null> {
  const origin = apiOrigin();
  if (!origin) return null;
  try {
    const response = await fetch(`${origin}/v1/categories`, { cache: 'no-store' });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (
      typeof body !== 'object' ||
      body === null ||
      !('items' in body) ||
      !Array.isArray(body.items) ||
      !body.items.every((item) => typeof item === 'string')
    ) {
      return null;
    }
    return body.items;
  } catch {
    return null;
  }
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

  const initial = draftFromParams(await searchParams);
  const selectedMerchants = await resolveMerchants(initial.merchantRefs);

  return (
    <>
      <header className="page-header">
        <h1>Grant a permission</h1>
        <p className="lead">Choose how much the agent may spend, where, and until when.</p>
      </header>
      <GrantForm
        agents={agents.data.items}
        categories={categories}
        initial={initial}
        selectedMerchants={selectedMerchants}
      />
    </>
  );
}
