import type { Metadata } from 'next';
import { ApiErrorView } from '../../components/api-error.tsx';
import { PaymentSummary } from '../../components/payment-summary.tsx';
import { listPayments } from '../../lib/api.ts';

export const metadata: Metadata = { title: 'Payments' };

export default async function PaymentsPage() {
  const payments = await listPayments();
  if (!payments.ok) return <ApiErrorView error={payments.error} />;

  return (
    <>
      <header className="page-header">
        <h1>Payments</h1>
        <p className="lead">What each agent asked to spend, and where each payment stands.</p>
      </header>
      {payments.data.items.length === 0 ? (
        <p className="notice">No payments yet.</p>
      ) : (
        <ul className="stack">
          {payments.data.items.map((payment) => (
            <li key={payment.id}>
              <PaymentSummary payment={payment} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
