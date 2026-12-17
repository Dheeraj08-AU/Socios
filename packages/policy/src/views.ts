// Read models for the API (specs/integration.md section 5). Raw SQL with table aliases written out,
// because the query builder leaves columns unqualified inside sql`` fragments.
import { sql, type SQL } from 'drizzle-orm';
import type { Db, Tx } from '#db';
import type { ListMode, PaymentState, PaymentView, PermissionStatus, PermissionView, Reason } from '#shared';

type PaymentRow = {
  id: string;
  agent_name: string;
  merchant_ref: string;
  merchant_name: string;
  merchant_verified: boolean;
  category: string | null;
  amount: string;
  currency: string;
  purpose: string;
  state: PaymentState;
  reasons: Reason[];
  /** Raw queries return timestamps as text. */
  created_at: string | Date;
  permission_id: string | null;
  approval_state: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED' | null;
};

const PAYMENT_SELECT = sql`
  SELECT p.id, a.name AS agent_name, p.merchant_ref, p.merchant_name, p.merchant_verified, p.category,
         p.amount, p.currency, p.purpose, p.state, p.reasons, p.created_at, pv.permission_id,
         (SELECT ap.state FROM approvals ap WHERE ap.payment_id = p.id ORDER BY ap.created_at DESC, ap.id DESC LIMIT 1) AS approval_state
  FROM payments p
  JOIN agents a ON a.id = p.agent_id
  LEFT JOIN permission_versions pv ON pv.id = p.permission_version_id`;

/** States that only happen after HIAB authorized a payment. */
const AFTER_AUTHORIZATION = new Set<PaymentState>(['AUTHORIZED', 'SUBMITTING', 'SUCCEEDED', 'FAILED', 'UNKNOWN', 'NEEDS_REVIEW', 'REFUND_PENDING', 'REFUNDED']);

function approvalOf(row: PaymentRow): PaymentView['approval'] {
  switch (row.approval_state) {
    case 'APPROVED':
      return 'approved';
    case 'REJECTED':
      return 'rejected';
    case 'EXPIRED':
      return 'expired';
    case null:
      return AFTER_AUTHORIZATION.has(row.state) ? 'auto' : undefined;
    default:
      return undefined;
  }
}

function toPaymentView(row: PaymentRow): PaymentView {
  const approval = approvalOf(row);
  return {
    id: row.id,
    agentName: row.agent_name,
    merchantRef: row.merchant_ref,
    merchantName: row.merchant_name,
    merchantVerified: row.merchant_verified,
    ...(row.category !== null && { category: row.category }),
    amount: { value: Number(row.amount), currency: row.currency },
    purpose: row.purpose,
    state: row.state,
    reasons: row.reasons,
    createdAt: new Date(row.created_at).toISOString(),
    ...(row.permission_id !== null && { permissionId: row.permission_id }),
    ...(approval !== undefined && { approval }),
  };
}

/** Payment views matching `where` (written against alias `p`), newest first. */
export async function paymentViews(db: Db | Tx, where: SQL, limit = 100): Promise<PaymentView[]> {
  const { rows } = await db.execute<PaymentRow>(sql`${PAYMENT_SELECT} WHERE ${where} ORDER BY p.id DESC LIMIT ${limit}`);
  return rows.map(toPaymentView);
}

type PermissionRow = {
  id: string;
  agent_id: string;
  status: 'active' | 'revoked';
  version_id: string;
  version: number;
  currency: string;
  per_payment_max: string;
  period: 'day' | 'week' | 'month' | null;
  period_limit: string | null;
  timezone: string;
  valid_from: string | Date;
  valid_to: string | Date;
  merchant_mode: ListMode;
  merchants: string[];
  category_mode: ListMode;
  categories: string[];
  approval_threshold: string;
  strict_metadata: boolean;
};

/** A permission with its current (highest) version. */
export type CurrentPermission = {
  id: string;
  agentId: string;
  status: PermissionStatus;
  versionId: string;
  view: PermissionView;
};

const PERMISSION_SELECT = sql`
  SELECT p.id, p.agent_id, p.status, v.id AS version_id, v.version, v.currency, v.per_payment_max, v.period,
         v.period_limit, v.timezone, v.valid_from, v.valid_to, v.merchant_mode, v.merchants, v.category_mode,
         v.categories, v.approval_threshold, v.strict_metadata
  FROM permissions p
  JOIN LATERAL (
    SELECT * FROM permission_versions pv WHERE pv.permission_id = p.id ORDER BY pv.version DESC LIMIT 1
  ) v ON true`;

export function permissionStatus(status: 'active' | 'revoked', validTo: Date, now = new Date()): PermissionStatus {
  if (status === 'revoked') return 'revoked';
  return validTo.getTime() <= now.getTime() ? 'expired' : 'active';
}

function toCurrent(row: PermissionRow): CurrentPermission {
  const money = (value: string) => ({ value: Number(value), currency: row.currency });
  const status = permissionStatus(row.status, new Date(row.valid_to));
  return {
    id: row.id,
    agentId: row.agent_id,
    status,
    versionId: row.version_id,
    view: {
      id: row.id,
      agentId: row.agent_id,
      status,
      version: row.version,
      timezone: row.timezone,
      strictMetadata: row.strict_metadata,
      perPaymentMax: money(row.per_payment_max),
      ...(row.period !== null && row.period_limit !== null && { period: row.period, periodLimit: money(row.period_limit) }),
      validFrom: new Date(row.valid_from).toISOString(),
      validTo: new Date(row.valid_to).toISOString(),
      approvalThreshold: money(row.approval_threshold),
      merchants: { mode: row.merchant_mode, list: row.merchants },
      categories: { mode: row.category_mode, list: row.categories },
    },
  };
}

/** Permissions matching `where` (written against alias `p`, or `v` for the current version), newest first. */
export async function currentPermissions(db: Db | Tx, where: SQL, limit = 100): Promise<CurrentPermission[]> {
  const { rows } = await db.execute<PermissionRow>(sql`${PERMISSION_SELECT} WHERE ${where} ORDER BY p.id DESC LIMIT ${limit}`);
  return rows.map(toCurrent);
}
