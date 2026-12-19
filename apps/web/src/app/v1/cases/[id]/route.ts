import { NextResponse } from 'next/server';
import { openMocks } from '../../../../mocks/guard.ts';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const cases = await import('../../../../mocks/cases.ts');
  const { id } = await context.params;
  const item = cases.mockCase(id);
  if (!item) return NextResponse.json(opened.mocks.mockError('NOT_FOUND'), { status: 404 });
  return NextResponse.json(item);
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const cases = await import('../../../../mocks/cases.ts');
  const { id } = await context.params;
  const body = (await request.json()) as { action?: unknown };
  if (body.action !== 'recognize' && body.action !== 'report') {
    return NextResponse.json(opened.mocks.mockError('INVALID_INPUT'), { status: 400 });
  }
  const result = cases.mockUpdateCase(id, body.action);
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result);
}
