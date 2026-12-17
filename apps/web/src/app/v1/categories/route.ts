import { CATEGORIES } from '#shared';
import { NextResponse } from 'next/server';
import { mockError, mocksEnabled } from '../../../mocks/api.ts';

export function GET() {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  return NextResponse.json({ items: [...CATEGORIES] });
}
