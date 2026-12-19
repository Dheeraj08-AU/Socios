import { NextResponse } from 'next/server';
import { openMocks } from '../../../../mocks/guard.ts';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const { id } = await context.params;
  const approval = opened.mocks.mockApproval(id);
  if (!approval) return NextResponse.json(opened.mocks.mockError('NOT_FOUND'), { status: 404 });
  return NextResponse.json(approval);
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(opened.mocks.mockError('INVALID_INPUT'), { status: 400 });
  }
  const decision = body && typeof body === 'object' && 'decision' in body ? body.decision : undefined;
  if (decision !== 'approve' && decision !== 'reject') {
    return NextResponse.json(opened.mocks.mockError('INVALID_INPUT'), { status: 400 });
  }
  const result = opened.mocks.mockResolveApproval(id, decision);
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result);
}
