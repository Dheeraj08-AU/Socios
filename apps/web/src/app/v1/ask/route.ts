import { NextResponse } from 'next/server';
import { openMocks } from '../../../mocks/guard.ts';

export async function POST(request: Request) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const auth = await import('../../../mocks/auth.ts');
  const me = auth.mockMe(request);
  const body = (await request.json()) as { question?: unknown };
  if (typeof body.question !== 'string' || body.question.trim().length < 1 || body.question.trim().length > 500) {
    return NextResponse.json(opened.mocks.mockError('INVALID_INPUT'), { status: 400 });
  }
  if (!me?.memoryEnabled) {
    return NextResponse.json({ available: false, records: [] });
  }
  const paid = opened.mocks.mockPayments().items.filter((payment) => payment.state === 'SUCCEEDED');
  return NextResponse.json({
    available: true,
    answer: 'Recent paid purchases include a grocery refill. This summary is not a payment decision.',
    records: paid,
  });
}
