import { NextResponse } from 'next/server';
import { openMocks } from '../../../mocks/guard.ts';

export async function GET(request: Request) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  return NextResponse.json(opened.mocks.mockStop());
}

export async function POST(request: Request) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  return NextResponse.json(opened.mocks.mockSetStop(true));
}
