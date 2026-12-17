import { NextResponse } from 'next/server';
import { openMocks } from '../../../../mocks/guard.ts';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const opened = await openMocks(request);
  if (opened.response) return opened.response;
  const { id } = await context.params;
  const payment = opened.mocks.mockPayment(id);
  if (!payment) return NextResponse.json(opened.mocks.mockError('NOT_FOUND'), { status: 404 });
  return NextResponse.json(payment);
}
