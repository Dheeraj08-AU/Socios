import { NextResponse } from 'next/server';
import { unavailableError } from '../../../../lib/api-error.ts';
import { mocksEnabled } from '../../../../mocks/enabled.ts';

export async function POST(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(unavailableError(), { status: 503 });
  const auth = await import('../../../../mocks/auth.ts');
  const body = (await request.json()) as { email?: unknown; displayName?: unknown; response?: unknown };
  const result = auth.mockFinishRegistration(request, {
    email: body.email,
    displayName: body.displayName,
    response: body.response,
  });
  if ('error' in result) return NextResponse.json(result.error, { status: result.status });
  const response = NextResponse.json(result.me, { status: 201 });
  response.cookies.set(auth.MOCK_SESSION_COOKIE, result.token, {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    secure: false,
  });
  return response;
}
