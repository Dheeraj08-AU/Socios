import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ApiErrorView } from '../../components/api-error.tsx';
import { AskForm } from '../../components/ask-form.tsx';
import { getMe } from '../../lib/api.ts';

export const metadata: Metadata = { title: 'Ask' };

export default async function AskPage() {
  const me = await getMe();
  if (!me.ok) {
    if (me.error.error.code === 'UNAUTHENTICATED') redirect('/signin');
    return <ApiErrorView error={me.error} />;
  }

  return (
    <>
      <header className="page-header">
        <h1>Ask</h1>
        <p className="lead">Ask about your payments. A summary is labelled, and the amounts come from the records.</p>
      </header>
      <AskForm />
    </>
  );
}
