import type { AgentView, ApiError, Page, PermissionStatus, PermissionView } from '#shared';
import { agentsPage } from '../fixtures/agents.ts';
import { allPermissions, permissionsPage } from '../fixtures/permissions.ts';
import { errors } from '../fixtures/responses.ts';

/** Development stand-in for A's API. Removed once the real `/v1` routes exist. */
export function mocksEnabled(): boolean {
  return process.env.HIAB_WEB_MOCKS === '1' || process.env.NODE_ENV !== 'production';
}

export function mockAgents(): Page<AgentView> {
  return agentsPage;
}

export function mockPermissions(status: PermissionStatus | undefined): Page<PermissionView> {
  return permissionsPage(status);
}

export function mockPermission(id: string): PermissionView | undefined {
  return allPermissions.find((permission) => permission.id === id);
}

export function mockError(code: 'NOT_FOUND' | 'UNAVAILABLE' | 'INVALID_INPUT'): ApiError {
  return errors[code];
}
