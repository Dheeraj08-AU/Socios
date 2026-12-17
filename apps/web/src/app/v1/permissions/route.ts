import { NextResponse } from 'next/server';
import { unavailableError } from '../../../lib/api-error.ts';
import { isPermissionStatus } from '../../../lib/api.ts';
import type { GrantRequest } from '../../../lib/grant.ts';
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

export async function POST(request: Request) {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  const body = (await request.json()) as GrantRequest;
  const result = mocks.mockGrant(body);
  if ('error' in result) return NextResponse.json(result.error, { status: 400 });
  return NextResponse.json(result, { status: 201 });
}
