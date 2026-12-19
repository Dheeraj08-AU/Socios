import type { PaymentView } from '#shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiErrorView } from '../../../components/api-error.tsx';
import { LocalTime } from '../../../components/local-time.tsx';
import { getPayment } from '../../../lib/api.ts';
import { formatMoney } from '../../../lib/format.ts';
import { paymentStateLabel, paymentStateTone } from '../../../lib/payment-state.ts';

export const metadata: Metadata = { title: 'Payment' };

const APPROVAL: Record<NonNullable<PaymentView['approval']>, string> = {
  auto: 'Allowed by the permission',
  approved: 'You approved this payment',
  rejected: 'You rejected this payment',
  expired: 'The approval request expired',
};

export default async function PaymentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const payment = await getPayment(id);
  if (!payment.ok) {
    if (payment.error.error.code === 'NOT_FOUND') notFound();
    return <ApiErrorView error={payment.error} />;
  }

  const view = payment.data;
  return (
    <>
      <p>
        <Link href="/payments">Back to payments</Link>
      </p>
      <header className="page-header">
        <h1>{view.merchantName}</h1>
        <p className={`status status-${paymentStateTone(view.state)}`}>{paymentStateLabel(view.state)}</p>
        <p className="lead">
          {view.merchantRef}
          {view.merchantVerified ? '' : ' · unverified'}
        </p>
      </header>
      <dl className="card detail-list">
        <div>
          <dt>Agent</dt>
          <dd>{view.agentName}</dd>
        </div>
        <div>
          <dt>Amount</dt>
          <dd>{formatMoney(view.amount)}</dd>
        </div>
        <div>
          <dt>When</dt>
          <dd>
            <LocalTime iso={view.createdAt} />
          </dd>
        </div>
        <div>
          <dt>Purpose</dt>
          <dd>{view.purpose}</dd>
        </div>
        {view.category ? (
          <div>
            <dt>Category</dt>
            <dd>{view.category}</dd>
          </div>
        ) : null}
        <div>
          <dt>Approval</dt>
          <dd>{view.approval ? APPROVAL[view.approval] : view.state === 'PENDING_APPROVAL' ? 'Waiting for your approval' : 'Not required'}</dd>
        </div>
        <div>
          <dt>Why</dt>
          <dd>
            {view.reasons.length === 0 ? (
              'No reason was recorded.'
            ) : (
              <ul className="plain-list">
                {view.reasons.map((reason) => (
                  <li key={reason.code}>{reason.message}</li>
                ))}
              </ul>
            )}
          </dd>
        </div>
      </dl>
      {view.permissionId ? (
        <p>
          <Link href={`/permissions/${view.permissionId}`}>Open the permission</Link>
        </p>
      ) : null}
    </>
  );
}
