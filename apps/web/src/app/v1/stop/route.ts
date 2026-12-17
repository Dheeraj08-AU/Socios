import { NextResponse } from 'next/server';
import { unavailableError } from '../../../lib/api-error.ts';
import { loadMocks } from '../../../mocks/enabled.ts';

export async function GET() {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  return NextResponse.json(mocks.mockStop());
}

export async function POST() {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  return NextResponse.json(mocks.mockSetStop(true));
}
