import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SignInForm } from '../../components/sign-in-form.tsx';
import { getMe } from '../../lib/api.ts';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage() {
  const me = await getMe();
  if (me.ok) redirect('/');

  return (
    <>
      <header className="page-header">
        <h1>Sign in</h1>
        <p className="lead">Use a passkey. HIAB does not have a password.</p>
      </header>
      <SignInForm />
    </>
  );
}
