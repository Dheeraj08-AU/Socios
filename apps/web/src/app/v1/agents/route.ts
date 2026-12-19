import { NextResponse } from 'next/server';
import { openMocks } from '../../../mocks/guard.ts';

export async function GET(request: Request) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  return NextResponse.json(opened.mocks.mockAgents());
}

export async function POST(request: Request) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const body = (await request.json()) as { name?: unknown };
  if (typeof body.name !== 'string') return NextResponse.json(opened.mocks.mockError('INVALID_INPUT'), { status: 400 });
  const result = opened.mocks.mockRegisterAgent(body.name);
  if ('error' in result) return NextResponse.json(result.error, { status: 400 });
  return NextResponse.json(result, { status: 201 });
}
