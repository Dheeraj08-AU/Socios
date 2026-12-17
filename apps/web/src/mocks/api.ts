import type { AgentView, ApiError, Page, PermissionStatus, PermissionView } from '#shared';
import { agentsPage } from '../fixtures/agents.ts';
import { allPermissions } from '../fixtures/permissions.ts';
import { errors } from '../fixtures/responses.ts';
import type { GrantRequest } from '../lib/grant.ts';
import { mockMerchant } from './merchants.ts';

const granted: PermissionView[] = [];

/** Development stand-in for A's API. Removed once the real `/v1` routes exist. */
export function mocksEnabled(): boolean {
  return process.env.HIAB_WEB_MOCKS === '1' || process.env.NODE_ENV !== 'production';
}

export function mockAgents(): Page<AgentView> {
  return agentsPage;
}

function allMockPermissions(): PermissionView[] {
  return [...allPermissions, ...granted];
}

export function mockPermissions(status: PermissionStatus | undefined): Page<PermissionView> {
  const items = allMockPermissions();
  return {
    items: status ? items.filter((permission) => permission.status === status) : items,
    nextCursor: null,
  };
}

export function mockPermission(id: string): PermissionView | undefined {
  return allMockPermissions().find((permission) => permission.id === id);
}

export function mockGrant(body: GrantRequest): PermissionView | { error: ApiError } {
  if (!agentsPage.items.some((agent) => agent.id === body.agentId && agent.status === 'active')) {
    return { error: errors.INVALID_INPUT };
  }
  if (body.merchants.mode === 'allow') {
    const untrusted = body.merchants.list.some((ref) => mockMerchant(ref)?.verified !== true);
    if (untrusted) {
      return {
        error: {
          error: {
            code: 'INVALID_INPUT',
            message: 'An allow list can only hold trusted merchants',
            requestId: 'req_fixture_invalid_input',
          },
        },
      };
    }
  }
  const permission: PermissionView = {
    id: `0193f5a0-0000-7000-8000-${String(granted.length + 1).padStart(12, '0')}`,
    agentId: body.agentId,
    status: 'active',
    version: 1,
    timezone: body.timezone,
    strictMetadata: body.strictMetadata,
    perPaymentMax: body.perPaymentMax,
    ...(body.periodLimit && body.period
      ? { periodLimit: body.periodLimit, period: body.period, remaining: body.periodLimit }
      : {}),
    validFrom: body.validFrom,
    validTo: body.validTo,
    approvalThreshold: body.approvalThreshold,
    merchants: body.merchants,
    categories: body.categories,
  };
  granted.push(permission);
  return permission;
}

export function mockError(code: 'NOT_FOUND' | 'UNAVAILABLE' | 'INVALID_INPUT'): ApiError {
  return errors[code];
}
