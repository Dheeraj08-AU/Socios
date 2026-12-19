import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="notice" role="alert">
      <h1>Not found</h1>
      <p>That item was not found.</p>
      <p>
        <Link href="/payments">Back to payments</Link>
        {' · '}
        <Link href="/permissions">Back to permissions</Link>
      </p>
    </div>
  );
}
