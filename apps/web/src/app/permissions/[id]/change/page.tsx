import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiErrorView } from '../../../../components/api-error.tsx';
import { GrantForm } from '../../../../components/grant-form.tsx';
import { getPermission, listAgents, listCategories } from '../../../../lib/api.ts';
import { draftFromPermission } from '../../../../lib/grant.ts';

export const metadata: Metadata = { title: 'Change permission' };

export default async function ChangePermissionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [permission, agents, categories] = await Promise.all([getPermission(id), listAgents(), listCategories()]);
  if (!permission.ok) {
    if (permission.error.error.code === 'NOT_FOUND') notFound();
    return <ApiErrorView error={permission.error} />;
  }
  if (!agents.ok) return <ApiErrorView error={agents.error} />;
  if (!categories.ok) return <ApiErrorView error={categories.error} />;
  if (permission.data.status !== 'active') {
    return <p className="notice">This permission is {permission.data.status} and cannot be changed.</p>;
  }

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
        categories={categories.data.items}
        initial={draftFromPermission(permission.data)}
        permissionId={id}
      />
    </>
  );
}
