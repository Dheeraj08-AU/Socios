import { NextResponse } from 'next/server';
import { unavailableError } from '../../../../../lib/api-error.ts';
import { mocksEnabled } from '../../../../../mocks/enabled.ts';

export async function POST(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(unavailableError(), { status: 503 });
  const auth = await import('../../../../../mocks/auth.ts');
  return NextResponse.json(auth.mockLoginOptions(request));
}
