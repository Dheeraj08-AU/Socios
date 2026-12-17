import type { Metadata } from 'next';
import Link from 'next/link';
import { ApiErrorView } from '../../components/api-error.tsx';
import { LocalTime } from '../../components/local-time.tsx';
import { NotificationRead } from '../../components/notification-read.tsx';
import { listNotifications } from '../../lib/api.ts';
import { safeNotificationLink } from '../../lib/notification-link.ts';

export const metadata: Metadata = { title: 'Notifications' };

export default async function NotificationsPage() {
  const notifications = await listNotifications();
  if (!notifications.ok) return <ApiErrorView error={notifications.error} />;

  return (
    <>
      <header className="page-header">
        <h1>Notifications</h1>
        <p className="lead">Alerts stay here after you dismiss the small pop-up. They contain no payment credentials.</p>
      </header>
      {notifications.data.items.length === 0 ? (
        <p className="notice">No notifications.</p>
      ) : (
        <ul className="stack">
          {notifications.data.items.map((item) => {
            const href = safeNotificationLink(item.link);
            return (
              <li key={item.id}>
                <article className="card">
                  <h2>{item.title}</h2>
                  <p>{item.body}</p>
                  <p className="muted">
                    <LocalTime iso={item.createdAt} />
                    {item.readAt ? ' · Read' : ' · Unread'}
                  </p>
                  {href ? (
                    <p>
                      <Link href={href}>Open details</Link>
                    </p>
                  ) : (
                    <p className="muted">This alert has no details link.</p>
                  )}
                  <NotificationRead id={item.id} read={item.readAt !== undefined} />
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
