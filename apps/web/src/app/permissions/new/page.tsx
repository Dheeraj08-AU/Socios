import type { Metadata } from 'next';
import { ApiErrorView } from '../../../components/api-error.tsx';
import { GrantForm } from '../../../components/grant-form.tsx';
import { listAgents, listCategories } from '../../../lib/api.ts';
import { draftFromParams } from '../../../lib/grant.ts';

export const metadata: Metadata = { title: 'Grant a permission' };

export default async function NewPermissionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [agents, categories] = await Promise.all([listAgents(), listCategories()]);
  if (!agents.ok) return <ApiErrorView error={agents.error} />;
  if (!categories.ok) return <ApiErrorView error={categories.error} />;

  return (
    <>
      <header className="page-header">
        <h1>Grant a permission</h1>
        <p className="lead">Choose how much the agent may spend, where, and until when.</p>
      </header>
      <GrantForm
        agents={agents.data.items}
        categories={categories.data.items}
        initial={draftFromParams(await searchParams)}
      />
    </>
  );
}
