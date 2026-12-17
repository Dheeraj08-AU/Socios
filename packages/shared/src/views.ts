// Response shapes B builds screens against (specs/integration.md section 5).
import type { PermissionStatus } from './catalog.ts';
import type { Money } from './money.ts';
import type { Reason } from './reasons.ts';
import type { PaymentState } from './states.ts';

export type Page<T> = { items: T[]; nextCursor: string | null };

/** `error.code` values (specs/api.md, Errors). Timestamps in every view are UTC ISO 8601 with `Z`. */
export const API_ERROR_CODES = {
  400: ['INVALID_INPUT'],
  401: ['UNAUTHENTICATED'],
  403: ['FORBIDDEN'],
  404: ['NOT_FOUND'],
  409: ['IDEMPOTENCY_CONFLICT', 'STATE_CONFLICT'],
  429: ['RATE_LIMITED'],
  503: ['UNAVAILABLE'],
} as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES][number];

export type ApiError = { error: { code: string; message: string; requestId: string } };

export type PaymentView = {
  id: string;
  agentName: string;
  merchantRef: string;
  merchantName: string;
  /** false means the ref and name are only what the agent claimed. */
  merchantVerified: boolean;
  category?: string;
  amount: Money;
  purpose: string;
  state: PaymentState;
  reasons: Reason[];
  createdAt: string;
  permissionId?: string;
  approval?: 'auto' | 'approved' | 'rejected' | 'expired';
};

/** Response of GET /me and of signing in. */
export type MeView = { id: string; email: string; displayName: string; memoryEnabled: boolean };

/** Response of GET /agent/scope: what the agent may spend right now. Only its own active permissions. */
export type AgentScopeView = { agentId: string; name: string; stopped: boolean; permissions: PermissionView[] };

export type ApprovalView = { id: string; payment: PaymentView; expiresAt: string; challenge: string };

export type ListMode = 'allow' | 'block' | 'any';

export type PermissionView = {
  id: string;
  agentId: string;
  status: PermissionStatus;
  version: number;
  /** IANA name; budget periods start and end in this zone. */
  timezone: string;
  /** true: deny, instead of asking, when a merchant or category cannot be confirmed. */
  strictMetadata: boolean;
  perPaymentMax: Money;
  periodLimit?: Money;
  /** Only for an active permission with a period limit. */
  remaining?: Money;
  period?: 'day' | 'week' | 'month';
  validFrom: string;
  validTo: string;
  approvalThreshold: Money;
  merchants: { mode: ListMode; list: string[] };
  categories: { mode: ListMode; list: string[] };
};

export type AgentView = {
  id: string;
  name: string;
  status: 'active' | 'disabled';
  createdAt: string;
  hasActiveToken: boolean;
};

export type MerchantView = {
  ref: string;
  name: string;
  category?: string;
  /** Only verified merchants may go on an allow list. */
  verified: boolean;
};

/** Response of POST /permissions/{id}/revoke (FR-022). */
export type RevokeResult = {
  permission: PermissionView;
  agent: AgentView;
  outstanding: PaymentView[];
};

export type RecurringView = {
  id: string;
  merchantName: string;
  amount?: Money;
  frequency?: string;
  nextChargeAt?: string;
  status: string;
  cancellationStatus: 'none' | 'requested' | 'confirmed' | 'manual_action_needed';
};

export type StopView = {
  stopped: boolean;
  agentId?: string;
  inFlight: PaymentView[];
  recurring: RecurringView[];
};

export type CaseView = {
  id: string;
  kind: string;
  status: 'open' | 'investigating' | 'resolved';
  payment?: PaymentView;
  openedAt: string;
};

export type NotificationView = {
  id: string;
  title: string;
  body: string;
  link: string;
  readAt?: string;
  createdAt: string;
};

export type AskResponse = { available: boolean; answer?: string; records: PaymentView[] };

/** Response of POST /agent/payments and GET /agent/payments/{id} (specs/api.md, agent interface). */
export type PaymentDecisionView = {
  paymentId: string;
  state: PaymentState;
  reasons: Reason[];
  /** Only while the payment waits for the person's approval. */
  approvalExpiresAt?: string;
};
