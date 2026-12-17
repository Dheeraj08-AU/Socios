import { NextResponse } from 'next/server';
import type { GrantRequest } from '../../../../../lib/grant.ts';
import { mockChange, mockError, mocksEnabled } from '../../../../../mocks/api.ts';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  const { id } = await context.params;
  const body = (await request.json()) as GrantRequest;
  const result = mockChange(id, body);
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result);
}
