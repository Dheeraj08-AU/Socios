import { NextResponse } from 'next/server';
import { isPermissionStatus } from '../../../lib/api.ts';
import type { GrantRequest } from '../../../lib/grant.ts';
import { mockError, mockGrant, mockPermissions, mocksEnabled } from '../../../mocks/api.ts';

export function GET(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  const status = new URL(request.url).searchParams.get('status') ?? undefined;
  if (status !== undefined && !isPermissionStatus(status)) {
    return NextResponse.json(mockError('INVALID_INPUT'), { status: 400 });
  }
  return NextResponse.json(mockPermissions(status));
}

export async function POST(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  const body = (await request.json()) as GrantRequest;
  const result = mockGrant(body);
  if ('error' in result) return NextResponse.json(result.error, { status: 400 });
  return NextResponse.json(result, { status: 201 });
}
