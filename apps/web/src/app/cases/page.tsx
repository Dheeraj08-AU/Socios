import type { Metadata } from 'next';
import Link from 'next/link';
import { ApiErrorView } from '../../components/api-error.tsx';
import { LocalTime } from '../../components/local-time.tsx';
import { listCases } from '../../lib/api.ts';

export const metadata: Metadata = { title: 'Cases' };

export default async function CasesPage() {
  const cases = await listCases();
  if (!cases.ok) return <ApiErrorView error={cases.error} />;

  return (
    <>
      <header className="page-header">
        <h1>Cases</h1>
        <p className="lead">Flagged payments and where each one stands.</p>
      </header>
      {cases.data.items.length === 0 ? (
        <p className="notice">No cases.</p>
      ) : (
        <ul className="stack">
          {cases.data.items.map((item) => (
            <li key={item.id}>
              <article className="card">
                <h2>
                  <Link href={`/cases/${item.id}`}>{item.payment?.merchantName ?? item.kind}</Link>
                </h2>
                <p className="status status-pending">{item.status}</p>
                <p className="muted">
                  Opened <LocalTime iso={item.openedAt} />
                </p>
              </article>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
