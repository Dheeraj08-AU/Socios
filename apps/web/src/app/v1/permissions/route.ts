import { NextResponse } from 'next/server';
import { isPermissionStatus } from '../../../lib/api.ts';
import { mockError, mockPermissions, mocksEnabled } from '../../../mocks/api.ts';

export function GET(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  const status = new URL(request.url).searchParams.get('status') ?? undefined;
  if (status !== undefined && !isPermissionStatus(status)) {
    return NextResponse.json(mockError('INVALID_INPUT'), { status: 400 });
  }
  return NextResponse.json(mockPermissions(status));
}
