'use client';

import type { NotificationView, Page } from '#shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { safeNotificationLink } from '../lib/notification-link.ts';
import { LocalTime } from './local-time.tsx';

/** Small alerts for unread notifications. Dismissing one leaves it in the list. */
export function NotificationAlerts() {
  const [items, setItems] = useState<NotificationView[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch('/v1/notifications');
        if (!response.ok) return;
        const body = (await response.json()) as Page<NotificationView>;
        if (!cancelled) setItems(body.items.filter((item) => !item.readAt));
      } catch {
        // The list page shows the error. A missed poll leaves the last alerts on screen.
      }
    }
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const visible = items.filter((item) => !dismissed.includes(item.id)).slice(0, 3);
  if (visible.length === 0) return null;

  return (
    <div className="notification-alerts" aria-live="polite">
      {visible.map((item) => {
        const href = safeNotificationLink(item.link);
        return (
          <article key={item.id} className="card notification-alert">
            <h2>{item.title}</h2>
            <p>{item.body}</p>
            <p className="muted">
              <LocalTime iso={item.createdAt} />
            </p>
            <div className="actions">
              {href ? (
                <Link href={href} className="button button-secondary">
                  Open details
                </Link>
              ) : (
                <p className="muted">This alert has no details link.</p>
              )}
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  setDismissed((current) => [...current, item.id]);
                }}
              >
                Dismiss
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
}
