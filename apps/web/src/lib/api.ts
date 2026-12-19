import type {
  AgentView,
  ApiError,
  ApprovalView,
  Page,
  PaymentView,
  PermissionStatus,
  PermissionView,
  StopView,
} from '#shared';
import { headers } from 'next/headers';
import { parseApiError, unavailableError } from './api-error.ts';
import { apiOrigin } from './api-origin.ts';

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

async function apiGet<T>(path: string): Promise<ApiResult<T>> {
  const origin = apiOrigin();
  if (!origin) return { ok: false, error: unavailableError() };
  const requestHeaders = await headers();
  try {
    const response = await fetch(`${origin}/v1${path}`, {
      cache: 'no-store',
      headers: { cookie: requestHeaders.get('cookie') ?? '' },
    });
    const body: unknown = await response.json();
    if (!response.ok) return { ok: false, error: parseApiError(body) };
    return { ok: true, data: body as T };
  } catch {
    return { ok: false, error: unavailableError() };
  }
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

export function isPermissionStatus(value: string | undefined): value is PermissionStatus {
  return value === 'active' || value === 'expired' || value === 'revoked';
}
