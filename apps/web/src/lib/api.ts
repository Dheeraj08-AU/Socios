import type {
  AgentView,
  ApiError,
  ApprovalView,
  CaseView,
  NotificationView,
  Page,
  PaymentView,
  PermissionStatus,
  PermissionView,
  StopView,
} from '#shared';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { parseApiError, unavailableError } from './api-error.ts';
import { apiOrigin } from './api-origin.ts';
import type { MeView } from './me.ts';
import type { UpcomingView } from './upcoming.ts';

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

async function apiGet<T>(path: string, redirectOnUnauthenticated = true): Promise<ApiResult<T>> {
  const origin = apiOrigin();
  if (!origin) return { ok: false, error: unavailableError() };
  const requestHeaders = await headers();
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(`${origin}/v1${path}`, {
      cache: 'no-store',
      headers: { cookie: requestHeaders.get('cookie') ?? '' },
    });
    body = await response.json();
  } catch {
    return { ok: false, error: unavailableError() };
  }
  if (!response.ok) {
    // redirect() throws, so it must stay outside the fetch catch.
    if (response.status === 401 && redirectOnUnauthenticated) redirect('/signin');
    return { ok: false, error: parseApiError(body) };
  }
  return { ok: true, data: body as T };
}

export function listAgents(): Promise<ApiResult<Page<AgentView>>> {
  return apiGet('/agents');
}

export function listPermissions(status: PermissionStatus): Promise<ApiResult<Page<PermissionView>>> {
  return apiGet(`/permissions?status=${status}`);
}

export function getPermission(id: string): Promise<ApiResult<PermissionView>> {
  return apiGet(`/permissions/${encodeURIComponent(id)}`);
}

export function listPayments(): Promise<ApiResult<Page<PaymentView>>> {
  return apiGet('/payments');
}

export function getPayment(id: string): Promise<ApiResult<PaymentView>> {
  return apiGet(`/payments/${encodeURIComponent(id)}`);
}

export function listApprovals(): Promise<ApiResult<Page<ApprovalView>>> {
  return apiGet('/approvals');
}

export function getApproval(id: string): Promise<ApiResult<ApprovalView>> {
  return apiGet(`/approvals/${encodeURIComponent(id)}`);
}

export function getStop(): Promise<ApiResult<StopView>> {
  return apiGet('/stop');
}

export function getMe(): Promise<ApiResult<MeView>> {
  return apiGet('/me', false);
}

export function listCategories(): Promise<ApiResult<{ items: string[] }>> {
  return apiGet('/categories');
}

export function getUpcoming(): Promise<ApiResult<UpcomingView>> {
  return apiGet('/upcoming');
}

export function listNotifications(): Promise<ApiResult<Page<NotificationView>>> {
  return apiGet('/notifications');
}

export function listCases(): Promise<ApiResult<Page<CaseView>>> {
  return apiGet('/cases');
}

export function getCase(id: string): Promise<ApiResult<CaseView>> {
  return apiGet(`/cases/${encodeURIComponent(id)}`);
}

export function isPermissionStatus(value: string | undefined): value is PermissionStatus {
  return value === 'active' || value === 'expired' || value === 'revoked';
}
