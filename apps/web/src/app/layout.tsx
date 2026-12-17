import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'HIAB', template: '%s · HIAB' },
  description: 'Control what your AI agents can spend.',
  applicationName: 'HIAB',
};

export const viewport: Viewport = {
  themeColor: '#14532d',
  width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page is rendered per request so each response gets a fresh CSP nonce.
  await connection();

  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <header className="app-header">
          <Link href="/" className="app-name">
            HIAB
          </Link>
          <nav aria-label="Main">
            <ul>
              <li>
                <Link href="/permissions">Permissions</Link>
              </li>
              <li>
                <Link href="/agents">Agents</Link>
              </li>
            </ul>
          </nav>
        </header>
        <main id="main">{children}</main>
      </body>
    </html>
  );
}
