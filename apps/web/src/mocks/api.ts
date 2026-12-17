import type { AgentView, ApiError, Page, PermissionStatus, PermissionView } from '#shared';
import { agentsPage } from '../fixtures/agents.ts';
import { allPermissions, permissionsPage } from '../fixtures/permissions.ts';
import { errors } from '../fixtures/responses.ts';

export { mocksEnabled } from './enabled.ts';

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
