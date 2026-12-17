import type { ApprovalView } from '#shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ApiErrorView } from '../../components/api-error.tsx';
import { ApprovalPoll } from '../../components/approval-poll.tsx';
import { LocalTime } from '../../components/local-time.tsx';
import { listApprovals } from '../../lib/api.ts';
import { formatMoney } from '../../lib/format.ts';

export const metadata: Metadata = { title: 'Approvals' };

export default async function ApprovalsPage() {
  const approvals = await listApprovals();
  if (!approvals.ok) return <ApiErrorView error={approvals.error} />;

  return (
    <>
      <ApprovalPoll />
      <header className="page-header">
        <h1>Approvals</h1>
        <p className="lead">Payments that wait for you before they can go ahead.</p>
      </header>
      {approvals.data.items.length === 0 ? (
        <p className="notice">No payments are waiting for approval.</p>
      ) : (
        <ul className="stack">
          {approvals.data.items.map((approval) => (
            <li key={approval.id}>
              <ApprovalCard approval={approval} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ApprovalCard({ approval }: { approval: ApprovalView }) {
  const payment = approval.payment;
  return (
    <article className="card">
      <div className="permission-row-head">
        <h2>
          <Link href={`/approvals/${approval.id}`}>{payment.merchantName}</Link>
        </h2>
        <p className="status status-pending">Waiting for your approval</p>
      </div>
      <p className="muted">
        {payment.merchantRef}
        {payment.merchantVerified ? '' : ' · unverified'}
        {' · '}
        {payment.agentName}
      </p>
      <p>
        {formatMoney(payment.amount)} · {payment.purpose}
      </p>
      <p className="muted">
        Expires <LocalTime iso={approval.expiresAt} />
      </p>
    </article>
  );
}
