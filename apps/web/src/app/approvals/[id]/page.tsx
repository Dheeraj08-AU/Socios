import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiErrorView } from '../../../components/api-error.tsx';
import { ApprovalActions } from '../../../components/approval-actions.tsx';
import { LocalTime } from '../../../components/local-time.tsx';
import { getApproval } from '../../../lib/api.ts';
import { formatMoney } from '../../../lib/format.ts';

export const metadata: Metadata = { title: 'Approval' };

export default async function ApprovalDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const approval = await getApproval(id);
  if (!approval.ok) {
    if (approval.error.error.code === 'NOT_FOUND') notFound();
    return <ApiErrorView error={approval.error} />;
  }

  const payment = approval.data.payment;
  return (
    <>
      <p>
        <Link href="/approvals">Back to approvals</Link>
      </p>
      <header className="page-header">
        <h1>{payment.merchantName}</h1>
        <p className="status status-pending">Waiting for your approval</p>
        <p className="lead">
          {payment.merchantRef}
          {payment.merchantVerified ? '' : ' · unverified'}
        </p>
      </header>
      <dl className="card detail-list">
        <div>
          <dt>Agent</dt>
          <dd>{payment.agentName}</dd>
        </div>
        <div>
          <dt>Amount</dt>
          <dd>{formatMoney(payment.amount)}</dd>
        </div>
        <div>
          <dt>Purpose</dt>
          <dd>{payment.purpose}</dd>
        </div>
        <div>
          <dt>Why approval is needed</dt>
          <dd>
            <ul className="plain-list">
              {payment.reasons.map((reason) => (
                <li key={reason.code}>{reason.message}</li>
              ))}
            </ul>
          </dd>
        </div>
        <div>
          <dt>Expires</dt>
          <dd>
            <LocalTime iso={approval.data.expiresAt} />
          </dd>
        </div>
      </dl>
      <ApprovalActions approvalId={approval.data.id} />
    </>
  );
}
