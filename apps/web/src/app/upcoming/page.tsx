import type { RecurringView } from '#shared';
import type { Metadata } from 'next';
import { ApiErrorView } from '../../components/api-error.tsx';
import { LocalTime } from '../../components/local-time.tsx';
import { PaymentSummary } from '../../components/payment-summary.tsx';
import { getUpcoming } from '../../lib/api.ts';
import { formatMoney } from '../../lib/format.ts';

export const metadata: Metadata = { title: 'Upcoming' };

const CANCELLATION: Record<RecurringView['cancellationStatus'], string> = {
  none: 'No cancellation requested',
  requested: 'Cancellation requested',
  confirmed: 'Cancellation confirmed',
  manual_action_needed: 'You need to cancel this with the merchant',
};

export default async function UpcomingPage() {
  const upcoming = await getUpcoming();
  if (!upcoming.ok) return <ApiErrorView error={upcoming.error} />;

  return (
    <>
      <header className="page-header">
        <h1>Upcoming</h1>
        <p className="lead">These are expected or still open. They are not completed payments.</p>
      </header>
      <section aria-labelledby="pending-title">
        <h2 id="pending-title">Waiting or not yet sent</h2>
        {upcoming.data.pending.length === 0 ? (
          <p className="notice">No payments are waiting.</p>
        ) : (
          <ul className="stack">
            {upcoming.data.pending.map((payment) => (
              <li key={payment.id}>
                <PaymentSummary payment={payment} />
                <p className="muted">This is not a completed payment.</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="recurring-title">
        <h2 id="recurring-title">Recurring</h2>
        {upcoming.data.recurring.length === 0 ? (
          <p className="notice">No recurring charges are scheduled.</p>
        ) : (
          <ul className="stack">
            {upcoming.data.recurring.map((charge) => (
              <li key={charge.id}>
                <article className="card">
                  <h3>{charge.merchantName}</h3>
                  <p className="status status-pending">Scheduled, not paid</p>
                  <dl className="facts-grid">
                    {charge.amount ? (
                      <div>
                        <dt>Amount</dt>
                        <dd>{formatMoney(charge.amount)}</dd>
                      </div>
                    ) : null}
                    {charge.frequency ? (
                      <div>
                        <dt>How often</dt>
                        <dd>{charge.frequency}</dd>
                      </div>
                    ) : null}
                    {charge.nextChargeAt ? (
                      <div>
                        <dt>Next charge</dt>
                        <dd>
                          <LocalTime iso={charge.nextChargeAt} />
                        </dd>
                      </div>
                    ) : null}
                    <div>
                      <dt>Cancellation</dt>
                      <dd>{CANCELLATION[charge.cancellationStatus]}</dd>
                    </div>
                  </dl>
                </article>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
