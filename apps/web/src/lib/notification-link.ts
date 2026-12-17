/** Notification links are app paths only. Anything else is dropped. */
export function safeNotificationLink(link: string): string | undefined {
  if (!link.startsWith('/') || link.startsWith('//') || link.includes('\\') || link.includes('://')) return undefined;
  return link;
}
