import { NextResponse } from 'next/server';
import { openMocks } from '../../../../../mocks/guard.ts';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const { id } = await context.params;
  const result = opened.mocks.mockIssueToken(id);
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result);
}
