import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ApiErrorView } from '../../components/api-error.tsx';
import { MemoryToggle } from '../../components/memory-toggle.tsx';
import { getMe } from '../../lib/api.ts';

export const metadata: Metadata = { title: 'Account' };

export default async function AccountPage() {
  const me = await getMe();
  if (!me.ok) {
    if (me.error.error.code === 'UNAUTHENTICATED') redirect('/signin');
    return <ApiErrorView error={me.error} />;
  }

  return (
    <>
      <header className="page-header">
        <h1>Account</h1>
        <p className="lead">Signed in as {me.data.displayName}.</p>
      </header>
      <dl className="card detail-list">
        <div>
          <dt>Name</dt>
          <dd>{me.data.displayName}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>{me.data.email}</dd>
        </div>
      </dl>
      <MemoryToggle enabled={me.data.memoryEnabled} />
    </>
  );
}
