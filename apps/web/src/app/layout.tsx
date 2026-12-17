import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { AccountMenu } from '../components/account-menu.tsx';
import { PageBackdrop } from '../components/effects.tsx';
import { NotificationAlerts } from '../components/notification-alerts.tsx';
import { OfflineNotice } from '../components/offline-notice.tsx';
import { StopButton } from '../components/stop-button.tsx';
import { getMe } from '../lib/api.ts';
import { MainNav } from './main-nav.tsx';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'HIAB', template: '%s · HIAB' },
  description: 'Control what your AI agents can spend.',
  applicationName: 'HIAB',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0b1210' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page is rendered per request so each response gets a fresh CSP nonce.
  await connection();
  const me = await getMe();

  return (
    <html lang="en">
      <body>
        <div className="backdrop" aria-hidden="true">
          <PageBackdrop />
        </div>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <header className="topbar">
          <div className="topbar-inner">
            <Link href="/" className="brand" aria-label="HIAB home">
              <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
                <rect width="32" height="32" rx="8" />
                <path d="M16 7 9 10v5c0 4 3 7.4 7 8.5 4-1.1 7-4.5 7-8.5v-5l-7-3Z" />
              </svg>
              <span>HIAB</span>
            </Link>
            {me.ok ? <MainNav /> : null}
            {me.ok ? <StopButton /> : null}
            {me.ok ? (
              <Link href="/notifications" className="button button-secondary">
                Alerts
              </Link>
            ) : null}
            {me.ok ? (
              <Link href="/cases" className="button button-secondary">
                Cases
              </Link>
            ) : null}
            {me.ok ? (
              <Link href="/ask" className="button button-secondary">
                Ask
              </Link>
            ) : null}
            {me.ok ? (
              <AccountMenu displayName={me.data.displayName} />
            ) : (
              <Link href="/signin" className="button button-secondary sign-in-link">
                Sign in
              </Link>
            )}
          </div>
        </header>
        <main id="main" className="content" tabIndex={-1}>
          <OfflineNotice />
          {me.ok ? <NotificationAlerts /> : null}
          {children}
        </main>
      </body>
    </html>
  );
}
