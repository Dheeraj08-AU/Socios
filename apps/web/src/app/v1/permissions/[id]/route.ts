import { NextResponse } from 'next/server';
import { mockError, mockPermission, mocksEnabled } from '../../../../mocks/api.ts';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  const { id } = await context.params;
  const permission = mockPermission(id);
  if (!permission) return NextResponse.json(mockError('NOT_FOUND'), { status: 404 });
  return NextResponse.json(permission);
}
