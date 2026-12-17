import { NextResponse } from 'next/server';
import { unavailableError } from '../../../../lib/api-error.ts';
import { mocksEnabled } from '../../../../mocks/enabled.ts';

export async function POST(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(unavailableError(), { status: 503 });
  const auth = await import('../../../../mocks/auth.ts');
  auth.mockLogout(request);
  const response = new NextResponse(null, { status: 204 });
  response.cookies.set(auth.MOCK_SESSION_COOKIE, '', { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 0 });
  return response;
}
