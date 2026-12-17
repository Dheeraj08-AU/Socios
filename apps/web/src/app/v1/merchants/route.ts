import { NextResponse } from 'next/server';
import { mockError, mocksEnabled } from '../../../mocks/api.ts';
import { mockMerchantSearch } from '../../../mocks/merchants.ts';

export function GET(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(mockError('UNAVAILABLE'), { status: 503 });
  const query = new URL(request.url).searchParams.get('q') ?? '';
  return NextResponse.json(mockMerchantSearch(query));
}
