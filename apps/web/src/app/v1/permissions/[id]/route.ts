import { NextResponse } from 'next/server';
import { unavailableError } from '../../../../lib/api-error.ts';
import { loadMocks } from '../../../../mocks/enabled.ts';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  const { id } = await context.params;
  const permission = mocks.mockPermission(id);
  if (!permission) return NextResponse.json(mocks.mockError('NOT_FOUND'), { status: 404 });
  return NextResponse.json(permission);
}
