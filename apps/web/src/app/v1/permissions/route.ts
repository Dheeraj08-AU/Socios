import { NextResponse } from 'next/server';
import { isPermissionStatus } from '../../../lib/api.ts';
import type { GrantRequest } from '../../../lib/grant.ts';
import { openMocks } from '../../../mocks/guard.ts';

export async function GET(request: Request) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const status = new URL(request.url).searchParams.get('status') ?? undefined;
  if (status !== undefined && !isPermissionStatus(status)) {
    return NextResponse.json(opened.mocks.mockError('INVALID_INPUT'), { status: 400 });
  }
  return NextResponse.json(opened.mocks.mockPermissions(status));
}

export async function POST(request: Request) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const body = (await request.json()) as GrantRequest;
  const result = opened.mocks.mockGrant(body);
  if ('error' in result) return NextResponse.json(result.error, { status: 400 });
  return NextResponse.json(result, { status: 201 });
}
