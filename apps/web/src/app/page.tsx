import Link from 'next/link';

export default function HomePage() {
  return (
    <section aria-labelledby="home-title">
      <h1 id="home-title">Your agents&apos; spending</h1>
      <p>Decide which agent may spend, how much, where and until when.</p>
      <p>
        <Link href="/permissions/new" className="button">
          Grant a permission
        </Link>
      </p>
    </section>
  );
}
