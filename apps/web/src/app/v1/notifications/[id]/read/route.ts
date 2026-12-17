import { NextResponse } from 'next/server';
import { openMocks } from '../../../../../mocks/guard.ts';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const notifications = await import('../../../../../mocks/notifications.ts');
  const { id } = await context.params;
  const result = notifications.mockReadNotification(id);
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result);
}
