import { NextResponse } from 'next/server';
import { permissionRequestSchema } from '#shared';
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

export async function POST(request: Request) {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(mocks.mockError('INVALID_INPUT'), { status: 400 });
  }
  const parsed = permissionRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json(mocks.mockError('INVALID_INPUT'), { status: 400 });
  const result = mocks.mockGrant(parsed.data);
  if ('error' in result) return NextResponse.json(result.error, { status: 400 });
  return NextResponse.json(result, { status: 201 });
}
