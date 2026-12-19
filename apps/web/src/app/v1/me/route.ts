import { NextResponse } from 'next/server';
import { unavailableError } from '../../../lib/api-error.ts';
import { mocksEnabled } from '../../../mocks/enabled.ts';

export async function GET(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(unavailableError(), { status: 503 });
  const auth = await import('../../../mocks/auth.ts');
  const me = auth.mockMe(request);
  if (!me) {
    return NextResponse.json(
      { error: { code: 'UNAUTHENTICATED', message: 'Sign in again', requestId: 'req_fixture_unauthenticated' } },
      { status: 401 },
    );
  }
  return NextResponse.json(me);
}

export async function PATCH(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(unavailableError(), { status: 503 });
  const auth = await import('../../../mocks/auth.ts');
  const body = (await request.json()) as { memoryEnabled?: unknown };
  const result = auth.mockSetMemory(request, body.memoryEnabled);
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result);
}
