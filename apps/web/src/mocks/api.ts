import type {
  AgentView,
  ApiError,
  ApprovalView,
  Page,
  PaymentView,
  PermissionStatus,
  PermissionView,
  RevokeResult,
  StopView,
} from '#shared';
import { agentsPage } from '../fixtures/agents.ts';
import { notOnAllowListPayment, paymentsPage, untrustedTextPayment } from '../fixtures/payments.ts';
import { recurringCharges } from '../fixtures/recurring.ts';
import { UPCOMING_STATES, type UpcomingView } from '../lib/upcoming.ts';
import { allPermissions } from '../fixtures/permissions.ts';
import { errors, revokeResult } from '../fixtures/responses.ts';
import type { GrantRequest } from '../lib/grant.ts';
import { mockMerchant } from './merchants.ts';

export { mocksEnabled } from './enabled.ts';

export function mockError(
  code: 'NOT_FOUND' | 'UNAVAILABLE' | 'INVALID_INPUT' | 'STATE_CONFLICT' | 'UNAUTHENTICATED',
): ApiError {
  return errors[code];
}

function createAccountMocks() {
  const granted: PermissionView[] = [];
  const overrides = new Map<string, PermissionView>();
  const registered: AgentView[] = [];
  const tokenIssued = new Set<string>();
  const paymentOverrides = new Map<string, PaymentView>();
  const resolvedApprovals = new Set<string>();
  const approvalExpiries = new Map<string, number>();
  let spendingStopped = false;

function allMockAgents(): AgentView[] {
  return [...agentsPage.items, ...registered].map((agent) =>
    tokenIssued.has(agent.id) ? { ...agent, hasActiveToken: true } : agent,
  );
}

function mockAgents(): Page<AgentView> {
  return { items: allMockAgents(), nextCursor: null };
}

function mockRegisterAgent(name: string): AgentView | { error: ApiError } {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 80) {
    return {
      error: {
        error: {
          code: 'INVALID_INPUT',
          message: 'Enter an agent name of 1 to 80 characters',
          requestId: 'req_fixture_invalid_input',
        },
      },
    };
  }
  const agent: AgentView = {
    id: `0193f5a0-0000-7000-8000-${String(registered.length + 101).padStart(12, '0')}`,
    name: trimmed,
    status: 'active',
    createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, '.000Z'),
    hasActiveToken: false,
  };
  registered.push(agent);
  return agent;
}

function mockIssueToken(id: string): { token: string } | { error: ApiError; status: number } {
  const agent = allMockAgents().find((item) => item.id === id);
  if (!agent) {
    return {
      error: {
        error: { code: 'NOT_FOUND', message: 'Agent not found', requestId: 'req_fixture_not_found' },
      },
      status: 404,
    };
  }
  if (agent.status !== 'active') {
    return {
      error: {
        error: { code: 'STATE_CONFLICT', message: 'This agent is disabled', requestId: 'req_fixture_state_conflict' },
      },
      status: 409,
    };
  }
  tokenIssued.add(id);
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const token = `hiab_${btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
  return { token };
}

function allMockPermissions(): PermissionView[] {
  return [...allPermissions, ...granted].map((permission) => overrides.get(permission.id) ?? permission);
}

function mockPermissions(status: PermissionStatus | undefined): Page<PermissionView> {
  const items = allMockPermissions();
  return {
    items: status ? items.filter((permission) => permission.status === status) : items,
    nextCursor: null,
  };
}

function mockPermission(id: string): PermissionView | undefined {
  return allMockPermissions().find((permission) => permission.id === id);
}

function mockGrant(body: GrantRequest): PermissionView | { error: ApiError } {
  if (!allMockAgents().some((agent) => agent.id === body.agentId && agent.status === 'active')) {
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

function allowListRejected(body: GrantRequest): boolean {
  return body.merchants.mode === 'allow' && body.merchants.list.some((ref) => mockMerchant(ref)?.verified !== true);
}

function mockChange(id: string, body: GrantRequest): PermissionView | { error: ApiError; status: number } {
  const current = mockPermission(id);
  if (!current) return { error: errors.NOT_FOUND, status: 404 };
  if (current.status !== 'active') return { error: errors.STATE_CONFLICT, status: 409 };
  if (body.agentId !== current.agentId) return { error: errors.INVALID_INPUT, status: 400 };
  if (allowListRejected(body)) {
    return {
      status: 400,
      error: {
        error: {
          code: 'INVALID_INPUT',
          message: 'An allow list can only hold trusted merchants',
          requestId: 'req_fixture_invalid_input',
        },
      },
    };
  }
  const next: PermissionView = {
    id: current.id,
    agentId: current.agentId,
    status: 'active',
    version: current.version + 1,
    timezone: body.timezone,
    strictMetadata: body.strictMetadata,
    perPaymentMax: body.perPaymentMax,
    ...(body.periodLimit && body.period
      ? {
          periodLimit: body.periodLimit,
          period: body.period,
          ...(current.remaining && current.periodLimit ? { remaining: current.remaining } : { remaining: body.periodLimit }),
        }
      : {}),
    validFrom: body.validFrom,
    validTo: body.validTo,
    approvalThreshold: body.approvalThreshold,
    merchants: body.merchants,
    categories: body.categories,
  };
  overrides.set(id, next);
  const grantedIndex = granted.findIndex((permission) => permission.id === id);
  if (grantedIndex >= 0) granted[grantedIndex] = next;
  return next;
}

function mockRevoke(id: string): RevokeResult | { error: ApiError; status: number } {
  const current = mockPermission(id);
  if (!current) return { error: errors.NOT_FOUND, status: 404 };
  if (current.status !== 'active') return { error: errors.STATE_CONFLICT, status: 409 };
  const agent = allMockAgents().find((item) => item.id === current.agentId);
  if (!agent) return { error: errors.NOT_FOUND, status: 404 };
  const permission: PermissionView = {
    id: current.id,
    agentId: current.agentId,
    status: 'revoked',
    version: current.version,
    timezone: current.timezone,
    strictMetadata: current.strictMetadata,
    perPaymentMax: current.perPaymentMax,
    ...(current.periodLimit && current.period ? { periodLimit: current.periodLimit, period: current.period } : {}),
    validFrom: current.validFrom,
    validTo: current.validTo,
    approvalThreshold: current.approvalThreshold,
    merchants: current.merchants,
    categories: current.categories,
  };
  overrides.set(id, permission);
  const grantedIndex = granted.findIndex((item) => item.id === id);
  if (grantedIndex >= 0) granted[grantedIndex] = permission;
  return {
    permission,
    agent,
    outstanding: id === revokeResult.permission.id ? revokeResult.outstanding : [],
  };
}

function allMockPayments(): PaymentView[] {
  return [...paymentsPage.items, untrustedTextPayment, notOnAllowListPayment].map(
    (payment) => paymentOverrides.get(payment.id) ?? payment,
  );
}

function approvalExpiry(id: string): number {
  let expiresAt = approvalExpiries.get(id);
  if (expiresAt === undefined) {
    expiresAt = Date.now() + 15 * 60 * 1000;
    approvalExpiries.set(id, expiresAt);
  }
  return expiresAt;
}

function expireApproval(payment: PaymentView): void {
  paymentOverrides.set(payment.id, { ...payment, approval: 'expired' });
  resolvedApprovals.add(payment.id);
}

function approvalFrom(payment: PaymentView, expiresAt: number): ApprovalView {
  return {
    id: payment.id,
    payment,
    expiresAt: new Date(expiresAt).toISOString(),
    challenge: 'mock-challenge',
  };
}

function mockApprovals(): Page<ApprovalView> {
  const now = Date.now();
  const items = allMockPayments().flatMap((payment) => {
    if (payment.state !== 'PENDING_APPROVAL' || resolvedApprovals.has(payment.id)) return [];
    const expiresAt = approvalExpiry(payment.id);
    if (expiresAt <= now) {
      expireApproval(payment);
      return [];
    }
    return [approvalFrom(payment, expiresAt)];
  });
  return { items, nextCursor: null };
}

function mockApproval(id: string): ApprovalView | undefined {
  return mockApprovals().items.find((approval) => approval.id === id);
}

function mockResolveApproval(
  id: string,
  decision: 'approve' | 'reject',
): PaymentView | { error: ApiError; status: number } {
  const approval = mockApproval(id);
  if (!approval) {
    const payment = allMockPayments().find((item) => item.id === id);
    if (payment?.approval === 'expired') return { error: errors.STATE_CONFLICT, status: 409 };
    return { error: errors.NOT_FOUND, status: 404 };
  }
  if (Date.parse(approval.expiresAt) <= Date.now()) {
    expireApproval(approval.payment);
    return { error: errors.STATE_CONFLICT, status: 409 };
  }
  const payment: PaymentView = {
    ...approval.payment,
    state: decision === 'approve' ? 'AUTHORIZED' : 'CANCELLED',
    approval: decision === 'approve' ? 'approved' : 'rejected',
  };
  paymentOverrides.set(id, payment);
  resolvedApprovals.add(id);
  return payment;
}

function mockPayments(): Page<PaymentView> {
  return { items: allMockPayments(), nextCursor: null };
}

function mockPayment(id: string): PaymentView | undefined {
  return allMockPayments().find((payment) => payment.id === id);
}

const IN_FLIGHT = new Set(['PENDING_APPROVAL', 'AUTHORIZED', 'SUBMITTING', 'UNKNOWN', 'NEEDS_REVIEW']);

function mockStop(): StopView {
  return {
    stopped: spendingStopped,
    inFlight: allMockPayments().filter((payment) => IN_FLIGHT.has(payment.state)),
    recurring: recurringCharges,
  };
}

function mockSetStop(stopped: boolean): StopView {
  spendingStopped = stopped;
  return mockStop();
}

function mockUpcoming(): UpcomingView {
  return {
    pending: allMockPayments().filter((payment) => UPCOMING_STATES.has(payment.state)),
    recurring: recurringCharges,
  };
}

  return {
    mockAgents,
    mockRegisterAgent,
    mockIssueToken,
    mockPermissions,
    mockPermission,
    mockGrant,
    mockChange,
    mockRevoke,
    mockApprovals,
    mockApproval,
    mockResolveApproval,
    mockPayments,
    mockPayment,
    mockStop,
    mockSetStop,
    mockUpcoming,
    mockError,
  };
}

const mocksByAccount = new Map<string, ReturnType<typeof createAccountMocks>>();

export function forAccount(accountId: string): ReturnType<typeof createAccountMocks> {
  let mocks = mocksByAccount.get(accountId);
  if (!mocks) {
    mocks = createAccountMocks();
    mocksByAccount.set(accountId, mocks);
  }
  return mocks;
}
