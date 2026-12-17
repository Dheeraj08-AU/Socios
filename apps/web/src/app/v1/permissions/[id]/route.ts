import { NextResponse } from 'next/server';
import { openMocks } from '../../../../mocks/guard.ts';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const { id } = await context.params;
  const permission = opened.mocks.mockPermission(id);
  if (!permission) return NextResponse.json(opened.mocks.mockError('NOT_FOUND'), { status: 404 });
  return NextResponse.json(permission);
}
