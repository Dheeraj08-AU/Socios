import type { AgentView, ApiError, MerchantView, Page, PermissionStatus, PermissionView } from '#shared';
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

export async function resolveMerchants(refs: string[]): Promise<MerchantView[]> {
  const merchants = await Promise.all(
    refs.map(async (ref) => {
      const result = await apiGet<Page<MerchantView>>(`/merchants?q=${encodeURIComponent(ref)}`);
      return result.ok ? result.data.items.find((merchant) => merchant.ref === ref) : undefined;
    }),
  );
  return merchants.filter((merchant): merchant is MerchantView => merchant !== undefined);
}

export function listPermissions(status: PermissionStatus): Promise<ApiResult<Page<PermissionView>>> {
  return apiGet(`/permissions?status=${status}`);
}

export function getPermission(id: string): Promise<ApiResult<PermissionView>> {
  return apiGet(`/permissions/${encodeURIComponent(id)}`);
}

export function isPermissionStatus(value: string | undefined): value is PermissionStatus {
  return value === 'active' || value === 'expired' || value === 'revoked';
}
