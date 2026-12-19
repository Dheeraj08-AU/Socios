import { CATEGORIES } from '#shared';
import { NextResponse } from 'next/server';
import { openMocks } from '../../../mocks/guard.ts';

export async function GET(request: Request) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  return NextResponse.json({ items: [...CATEGORIES] });
}
