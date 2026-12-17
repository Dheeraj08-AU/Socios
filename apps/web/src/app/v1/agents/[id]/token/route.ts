import { NextResponse } from 'next/server';
import { mockError, mockIssueToken, mocksEnabled } from '../../../../../mocks/api.ts';

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  const { id } = await context.params;
  const result = mockIssueToken(id);
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result);
}
