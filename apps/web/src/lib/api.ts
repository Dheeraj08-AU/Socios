import type { AgentView, ApiError, Page, PermissionStatus, PermissionView } from '#shared';
import { headers } from 'next/headers';

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

async function apiGet<T>(path: string): Promise<ApiResult<T>> {
  const requestHeaders = await headers();
  const host = requestHeaders.get('host');
  if (!host) {
    return {
      ok: false,
      error: { error: { code: 'UNAVAILABLE', message: 'Cannot reach the API', requestId: 'local' } },
    };
  }
  const proto = requestHeaders.get('x-forwarded-proto') ?? 'http';
  try {
    const response = await fetch(`${proto}://${host}/v1${path}`, {
      cache: 'no-store',
      headers: { cookie: requestHeaders.get('cookie') ?? '' },
    });
    const body: unknown = await response.json();
    if (!response.ok) return { ok: false, error: body as ApiError };
    return { ok: true, data: body as T };
  } catch {
    return {
      ok: false,
      error: {
        error: {
          code: 'UNAVAILABLE',
          message: 'Cannot reach the API',
          requestId: 'local',
        },
      },
    };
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

export function isPermissionStatus(value: string | undefined): value is PermissionStatus {
  return value === 'active' || value === 'expired' || value === 'revoked';
}
