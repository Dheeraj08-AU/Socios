import { NextResponse } from 'next/server';
import { unavailableError } from '../../../lib/api-error.ts';
import { loadMocks } from '../../../mocks/enabled.ts';

export async function GET() {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  return NextResponse.json(mocks.mockAgents());
}

export async function POST(request: Request) {
  const mocks = await loadMocks();
  if (!mocks) return NextResponse.json(unavailableError(), { status: 503 });
  const body = (await request.json()) as { name?: unknown };
  if (typeof body.name !== 'string') return NextResponse.json(mocks.mockError('INVALID_INPUT'), { status: 400 });
  const result = mocks.mockRegisterAgent(body.name);
  if ('error' in result) return NextResponse.json(result.error, { status: 400 });
  return NextResponse.json(result, { status: 201 });
}
