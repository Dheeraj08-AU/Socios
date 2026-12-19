import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiErrorView } from '../../../../components/api-error.tsx';
import { GrantForm } from '../../../../components/grant-form.tsx';
import { getPermission, listAgents, resolveMerchants } from '../../../../lib/api.ts';
import { apiOrigin } from '../../../../lib/api-origin.ts';
import { draftFromPermission } from '../../../../lib/grant.ts';

export const metadata: Metadata = { title: 'Change permission' };

async function loadCategories(): Promise<string[] | null> {
  const origin = apiOrigin();
  if (!origin) return null;
  const response = await fetch(`${origin}/v1/categories`, { cache: 'no-store' });
  if (!response.ok) return null;
  const body = (await response.json()) as { items: string[] };
  return body.items;
}

export default async function ChangePermissionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [permission, agents, categories] = await Promise.all([getPermission(id), listAgents(), loadCategories()]);
  if (!permission.ok) {
    if (permission.error.error.code === 'NOT_FOUND') notFound();
    return <ApiErrorView error={permission.error} />;
  }
  if (!agents.ok) return <ApiErrorView error={agents.error} />;
  if (!categories) {
    return (
      <ApiErrorView error={{ error: { code: 'UNAVAILABLE', message: 'Cannot load categories', requestId: 'local' } }} />
    );
  }
  if (permission.data.status !== 'active') {
    return <p className="notice">This permission is {permission.data.status} and cannot be changed.</p>;
  }

  const selectedMerchants = await resolveMerchants(permission.data.merchants.list);

  return (
    <>
      <p>
        <Link href={`/permissions/${id}`}>Back to permission</Link>
      </p>
      <header className="page-header">
        <h1>Change permission</h1>
        <p className="lead">Version {permission.data.version}. Saving creates the next version.</p>
      </header>
      <GrantForm
        agents={agents.data.items}
        categories={categories}
        initial={draftFromPermission(permission.data)}
        permissionId={id}
        selectedMerchants={selectedMerchants}
      />
    </>
  );
}
