import type { Metadata } from 'next';
import { ApiErrorView } from '../../components/api-error.tsx';
import { PaymentSummary } from '../../components/payment-summary.tsx';
import { StopRelease } from '../../components/stop-release.tsx';
import { getStop } from '../../lib/api.ts';

export const metadata: Metadata = { title: 'Stop spending' };

export default async function StopPage() {
  const stop = await getStop();
  if (!stop.ok) return <ApiErrorView error={stop.error} />;

  return (
    <>
      <header className="page-header">
        <h1>Stop spending</h1>
        <p className="lead">
          {stop.data.stopped
            ? 'New agent payments are stopped. Payments already sent to the provider may still complete.'
            : 'Agent spending is on. Stop it if you need new payments to halt.'}
        </p>
      </header>
      <StopRelease stopped={stop.data.stopped} />
      <h2>In flight</h2>
      {stop.data.inFlight.length === 0 ? (
        <p className="notice">No payments are in flight.</p>
      ) : (
        <ul className="stack">
          {stop.data.inFlight.map((payment) => (
            <li key={payment.id}>
              <PaymentSummary payment={payment} />
              {payment.state === 'SUBMITTING' || payment.state === 'UNKNOWN' || payment.state === 'NEEDS_REVIEW' ? (
                <p className="muted">This payment may still complete.</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
