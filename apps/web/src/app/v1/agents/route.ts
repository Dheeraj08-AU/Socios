import { NextResponse } from 'next/server';
import { mockAgents, mockError, mocksEnabled } from '../../../mocks/api.ts';

export function GET() {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  return NextResponse.json(mockAgents());
}
