import { NextResponse } from 'next/server';
import { unavailableError } from '../../../../../lib/api-error.ts';
import { mocksEnabled } from '../../../../../mocks/enabled.ts';

export async function POST(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(unavailableError(), { status: 503 });
  const auth = await import('../../../../../mocks/auth.ts');
  const body = (await request.json()) as { email?: unknown; displayName?: unknown };
  const result = auth.mockRegistrationOptions(request, { email: body.email, displayName: body.displayName });
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  return NextResponse.json(result.options);
}
