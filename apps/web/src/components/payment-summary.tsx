import type { PaymentView } from '#shared';
import Link from 'next/link';
import { formatMoney } from '../lib/format.ts';
import { paymentStateLabel, paymentStateTone } from '../lib/payment-state.ts';
import { LocalTime } from './local-time.tsx';

export function PaymentSummary({ payment }: { payment: PaymentView }) {
  return (
    <article className="card payment-row">
      <div className="permission-row-head">
        <h2>
          <Link href={`/payments/${payment.id}`}>{payment.merchantName}</Link>
        </h2>
        <p className={`status status-${paymentStateTone(payment.state)}`}>{paymentStateLabel(payment.state)}</p>
      </div>
      <p className="muted">
        {payment.merchantRef}
        {payment.merchantVerified ? '' : ' · unverified'}
        {' · '}
        {payment.agentName}
      </p>
      <dl className="facts-grid">
        <div>
          <dt>Amount</dt>
          <dd>{formatMoney(payment.amount)}</dd>
        </div>
        <div>
          <dt>When</dt>
          <dd>
            <LocalTime iso={payment.createdAt} />
          </dd>
        </div>
      </dl>
      <p>{payment.purpose}</p>
    </article>
  );
}
