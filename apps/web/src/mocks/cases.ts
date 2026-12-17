import type { ApiError, CaseView, Page } from '#shared';
import { casesPage } from '../fixtures/cases.ts';

const overrides = new Map<string, CaseView>();

function allCases(): CaseView[] {
  return casesPage.items.map((item) => overrides.get(item.id) ?? item);
}

export function mockCases(): Page<CaseView> {
  return { items: allCases(), nextCursor: null };
}

export function mockCase(id: string): CaseView | undefined {
  return allCases().find((item) => item.id === id);
}

/** Assumed actions until C publishes the case update body. */
export function mockUpdateCase(
  id: string,
  action: 'recognize' | 'report',
): CaseView | { error: ApiError; status: number } {
  const current = mockCase(id);
  if (!current) {
    return {
      status: 404,
      error: { error: { code: 'NOT_FOUND', message: 'Case not found', requestId: 'req_fixture_not_found' } },
    };
  }
  if (current.status === 'resolved') {
    return {
      status: 409,
      error: { error: { code: 'STATE_CONFLICT', message: 'This case is already resolved', requestId: 'req_fixture_state_conflict' } },
    };
  }
  const next: CaseView = {
    ...current,
    status: action === 'recognize' ? 'resolved' : 'investigating',
  };
  overrides.set(id, next);
  return next;
}
