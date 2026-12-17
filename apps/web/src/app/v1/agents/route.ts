import { NextResponse } from 'next/server';
import { mockAgents, mockError, mockRegisterAgent, mocksEnabled } from '../../../mocks/api.ts';

export function GET() {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  return NextResponse.json(mockAgents());
}

export async function POST(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  const body = (await request.json()) as { name?: unknown };
  if (typeof body.name !== 'string') return NextResponse.json(mockError('INVALID_INPUT'), { status: 400 });
  const result = mockRegisterAgent(body.name);
  if ('error' in result) return NextResponse.json(result.error, { status: 400 });
  return NextResponse.json(result, { status: 201 });
}
