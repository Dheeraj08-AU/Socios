import { NextResponse } from 'next/server';
import { unavailableError } from '../lib/api-error.ts';
import { loadMocks, mocksEnabled } from './enabled.ts';

type Mocks = NonNullable<Awaited<ReturnType<typeof loadMocks>>>;

/** Opens the development mock for a signed-in request. Session helpers load only when mocks are on. */
export async function openMocks(
  request: Request,
): Promise<{ mocks: Mocks; response?: undefined } | { mocks?: undefined; response: NextResponse }> {
  if (!mocksEnabled()) return { response: NextResponse.json(unavailableError(), { status: 503 }) };
  const mocks = await loadMocks();
  if (!mocks) return { response: NextResponse.json(unavailableError(), { status: 503 }) };
  const auth = await import('./auth.ts');
  if (!auth.mockSignedIn(request)) {
    return { response: NextResponse.json(mocks.mockError('UNAUTHENTICATED'), { status: 401 }) };
  }
  return { mocks };
}
