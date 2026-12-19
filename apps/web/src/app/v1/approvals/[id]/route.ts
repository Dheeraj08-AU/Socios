import { NextResponse } from 'next/server';
import { unavailableError } from '../../../../lib/api-error.ts';
import { loadMocks } from '../../../../mocks/enabled.ts';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  const { id } = await context.params;
  const approval = mocks.mockApproval(id);
  if (!approval) return NextResponse.json(mocks.mockError('NOT_FOUND'), { status: 404 });
  return NextResponse.json(approval);
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(mocks.mockError('INVALID_INPUT'), { status: 400 });
  }
  const decision = body && typeof body === 'object' && 'decision' in body ? body.decision : undefined;
  if (decision !== 'approve' && decision !== 'reject') {
    return NextResponse.json(mocks.mockError('INVALID_INPUT'), { status: 400 });
  }
  const result = mocks.mockResolveApproval(id, decision);
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result);
}
