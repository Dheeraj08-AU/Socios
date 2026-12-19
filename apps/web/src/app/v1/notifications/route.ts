import { NextResponse } from 'next/server';
import { openMocks } from '../../../mocks/guard.ts';

export async function GET(request: Request) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const notifications = await import('../../../mocks/notifications.ts');
  return NextResponse.json(notifications.mockNotifications());
}
