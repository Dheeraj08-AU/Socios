import { NextResponse } from 'next/server';
import { mockError, mockRevoke, mocksEnabled } from '../../../../../mocks/api.ts';

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  const { id } = await context.params;
  const result = mockRevoke(id);
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result);
}
