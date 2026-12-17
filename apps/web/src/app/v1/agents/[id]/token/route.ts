import { NextResponse } from 'next/server';
import { unavailableError } from '../../../../../lib/api-error.ts';
import { loadMocks } from '../../../../../mocks/enabled.ts';

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  const { id } = await context.params;
  const result = mocks.mockIssueToken(id);
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result);
}
