import { NextResponse } from 'next/server';
import { unavailableError } from '../../../lib/api-error.ts';
import { isPermissionStatus } from '../../../lib/api.ts';
import { loadMocks } from '../../../mocks/enabled.ts';

export async function GET(request: Request) {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  const status = new URL(request.url).searchParams.get('status') ?? undefined;
  if (status !== undefined && !isPermissionStatus(status)) {
    return NextResponse.json(mocks.mockError('INVALID_INPUT'), { status: 400 });
  }
  return NextResponse.json(mocks.mockPermissions(status));
}
