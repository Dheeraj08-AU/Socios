import { CATEGORIES } from '#shared';
import { NextResponse } from 'next/server';
import { unavailableError } from '../../../lib/api-error.ts';
import { mocksEnabled } from '../../../mocks/enabled.ts';

export function GET() {
  if (!mocksEnabled()) return NextResponse.json(unavailableError(), { status: 503 });
  return NextResponse.json({ items: [...CATEGORIES] });
}
