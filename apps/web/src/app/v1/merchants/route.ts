import { NextResponse } from 'next/server';
import { unavailableError } from '../../../lib/api-error.ts';
import { mocksEnabled } from '../../../mocks/enabled.ts';

export async function GET(request: Request) {
  if (!mocksEnabled()) return NextResponse.json(unavailableError(), { status: 503 });
  const { mockMerchantSearch } = await import('../../../mocks/merchants.ts');
  const query = new URL(request.url).searchParams.get('q') ?? '';
  return NextResponse.json(mockMerchantSearch(query));
}
