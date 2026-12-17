import type { ApiError, NotificationView, Page } from '#shared';
import { notificationsPage } from '../fixtures/notifications.ts';

const readAt = new Map<string, string>();

function view(item: NotificationView): NotificationView {
  const read = readAt.get(item.id);
  return read ? { ...item, readAt: read } : item;
}

export function mockNotifications(): Page<NotificationView> {
  return { items: notificationsPage.items.map(view), nextCursor: null };
}

export function mockReadNotification(id: string): NotificationView | { error: ApiError; status: number } {
  const item = notificationsPage.items.find((notice) => notice.id === id);
  if (!item) {
    return {
      status: 404,
      error: { error: { code: 'NOT_FOUND', message: 'Notification not found', requestId: 'req_fixture_not_found' } },
    };
  }
  if (!readAt.has(id)) readAt.set(id, new Date().toISOString().replace(/\.\d{3}Z$/, '.000Z'));
  return view(item);
}
