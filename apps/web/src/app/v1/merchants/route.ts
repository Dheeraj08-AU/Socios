import { NextResponse } from 'next/server';
import { openMocks } from '../../../mocks/guard.ts';

export async function GET(request: Request) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const { mockMerchantSearch } = await import('../../../mocks/merchants.ts');
  const query = new URL(request.url).searchParams.get('q') ?? '';
  return NextResponse.json(mockMerchantSearch(query));
}
