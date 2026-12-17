import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiErrorView } from '../../../components/api-error.tsx';
import { CaseActions } from '../../../components/case-actions.tsx';
import { LocalTime } from '../../../components/local-time.tsx';
import { PaymentSummary } from '../../../components/payment-summary.tsx';
import { getCase } from '../../../lib/api.ts';

export const metadata: Metadata = { title: 'Case' };

export default async function CaseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const item = await getCase(id);
  if (!item.ok) {
    if (item.error.error.code === 'NOT_FOUND') notFound();
    return <ApiErrorView error={item.error} />;
  }

  const view = item.data;
  return (
    <>
      <p>
        <Link href="/cases">Back to cases</Link>
      </p>
      <header className="page-header">
        <h1>{view.payment?.merchantName ?? 'Case'}</h1>
        <p className="lead">
          {view.kind}. Opened <LocalTime iso={view.openedAt} />.
        </p>
      </header>
      {view.payment ? (
        <section aria-labelledby="trail-title">
          <h2 id="trail-title">Payment trail</h2>
          <PaymentSummary payment={view.payment} />
          <p>
            <Link href={`/payments/${view.payment.id}`}>Open the payment</Link>
          </p>
          {view.payment.reasons.length > 0 ? (
            <ul className="plain-list">
              {view.payment.reasons.map((reason) => (
                <li key={reason.code}>{reason.message}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : (
        <p className="notice">No payment is attached to this case.</p>
      )}
      <CaseActions item={view} />
      <p>
        <Link href="/stop">Stop further spending</Link>
      </p>
    </>
  );
}
