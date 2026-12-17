// The payment decision (systemdesign.md section 2). A pure function: no database, network or clock.
// Memory can only add an approval step through `unusual`; nothing here can turn a denial into an allow.
import { reason, type PaymentIntent, type Reason, type ReasonCode } from '#shared';

export type Decision = 'ALLOW' | 'DENY' | 'APPROVAL_REQUIRED';

/** The terms of one permission version, as stored. Amounts are minor units. */
export type PolicyTerms = {
  versionId: string;
  status: 'active' | 'revoked';
  currency: string;
  perPaymentMax: number;
  periodLimit: number | null;
  validFrom: Date;
  validTo: Date;
  merchantMode: 'allow' | 'block' | 'any';
  merchants: readonly string[];
  categoryMode: 'allow' | 'block' | 'any';
  categories: readonly string[];
  /** Payments above this need approval; 0 means every payment does. */
  approvalThreshold: number;
  /** Deny, instead of asking, when a merchant or category cannot be confirmed. */
  strictMetadata: boolean;
};

/** A merchant on the trusted list. Its name and category replace what the agent claimed. */
export type TrustedMerchant = { ref: string; name: string; category: string };

export type PolicyInput = {
  intent: PaymentIntent;
  now: Date;
  stopped: { person: boolean; agent: boolean };
  /** The permission being tried, or null when the agent has none. */
  permission: PolicyTerms | null;
  /** Limit − settled − reserved for the current period; null when the permission has no period limit. */
  remaining: number | null;
  /** The trusted list entry for the intent's merchant ref, or null if it is not trusted. */
  merchant: TrustedMerchant | null;
  /** No completed payment by this person to this merchant ref before. */
  firstTimeMerchant: boolean;
  /** The request would set up a recurring payment. */
  recurring?: boolean;
  /** The payment provider says this payment needs the person's approval. */
  providerRequiresApproval?: boolean;
  /** Memory hinted that the request looks unusual (off by default). */
  unusual?: boolean;
};

export type PolicyResult = {
  decision: Decision;
  /** Why, in rule order: every denial when denied, every approval reason when approval is needed. */
  reasons: Reason[];
  permissionVersionId: string | null;
  /** The merchant as HIAB records it: trusted values when verified, the agent's claim otherwise. */
  merchant: { ref: string; name: string; category?: string; verified: boolean };
};

const deny = (code: ReasonCode, input: PolicyInput, merchant: PolicyResult['merchant']): PolicyResult => ({
  decision: 'DENY',
  reasons: [reason(code)],
  permissionVersionId: input.permission?.versionId ?? null,
  merchant,
});

export function evaluate(input: PolicyInput): PolicyResult {
  const { intent, permission } = input;
  const verified = input.merchant !== null && input.merchant.ref === intent.merchant.ref;
  const category = verified ? input.merchant?.category : intent.category;
  const merchant: PolicyResult['merchant'] = verified && input.merchant
    ? { ref: input.merchant.ref, name: input.merchant.name, category: input.merchant.category, verified: true }
    : { ref: intent.merchant.ref, name: intent.merchant.name, ...(intent.category !== undefined && { category: intent.category }), verified: false };

  // 2. Stop state, person then agent.
  if (input.stopped.person || input.stopped.agent) return deny('STOPPED', input, merchant);

  // 3. A permission that covers this agent, is active and is inside its validity window.
  if (!permission) return deny('NO_PERMISSION', input, merchant);
  if (permission.status === 'revoked') return deny('PERMISSION_REVOKED', input, merchant);
  if (input.now.getTime() >= permission.validTo.getTime()) return deny('PERMISSION_EXPIRED', input, merchant);
  if (input.now.getTime() < permission.validFrom.getTime()) return deny('PERMISSION_NOT_YET_VALID', input, merchant);

  const denials: ReasonCode[] = [];
  const approvals: ReasonCode[] = [];
  const unconfirmed = (code: 'MERCHANT_UNKNOWN' | 'CATEGORY_UNKNOWN') => {
    (permission.strictMetadata ? denials : approvals).push(code);
  };

  // 4. Merchant rule. Only trusted merchants can be on an allow list, so an unverified one never matches.
  const listed = permission.merchants.includes(intent.merchant.ref);
  if (permission.merchantMode === 'allow' && (!verified || !listed)) denials.push('MERCHANT_BLOCKED');
  if (permission.merchantMode === 'block') {
    if (listed) denials.push('MERCHANT_BLOCKED');
    // An unverified merchant could be a blocked shop using another ref.
    else if (!verified) unconfirmed('MERCHANT_UNKNOWN');
  }

  // 4. Category rule. An unverified merchant's category is only the agent's claim.
  if (permission.categoryMode !== 'any') {
    if (category === undefined) unconfirmed('CATEGORY_UNKNOWN');
    else {
      const inList = permission.categories.includes(category);
      const blocked = permission.categoryMode === 'allow' ? !inList : inList;
      if (blocked) denials.push('CATEGORY_BLOCKED');
      else if (!verified) unconfirmed('CATEGORY_UNKNOWN');
    }
  }

  // 5. Currency and per-payment limit.
  if (intent.amount.currency !== permission.currency) denials.push('CURRENCY_MISMATCH');
  else if (intent.amount.value > permission.perPaymentMax) denials.push('OVER_PAYMENT_LIMIT');

  // 6. Remaining period budget.
  if (input.remaining !== null && intent.amount.currency === permission.currency && intent.amount.value > input.remaining) {
    denials.push('OVER_BUDGET');
  }

  if (denials.length > 0) {
    return { decision: 'DENY', reasons: unique(denials).map(reason), permissionVersionId: permission.versionId, merchant };
  }

  // 7. Approval rules.
  if (intent.amount.value > permission.approvalThreshold) approvals.push('OVER_APPROVAL_THRESHOLD');
  // Only for merchants HIAB cannot vouch for (PLACEHOLDERS.md D-15).
  if (input.firstTimeMerchant && !verified) approvals.push('FIRST_TIME_MERCHANT');
  if (input.recurring === true) approvals.push('RECURRING_SETUP');
  if (input.providerRequiresApproval === true) approvals.push('PROVIDER_REQUIRES_APPROVAL');
  if (input.unusual === true) approvals.push('UNUSUAL_PURCHASE');

  if (approvals.length > 0) {
    return { decision: 'APPROVAL_REQUIRED', reasons: unique(approvals).map(reason), permissionVersionId: permission.versionId, merchant };
  }
  return { decision: 'ALLOW', reasons: [reason('WITHIN_POLICY')], permissionVersionId: permission.versionId, merchant };
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

const RANK: Record<Decision, number> = { ALLOW: 0, APPROVAL_REQUIRED: 1, DENY: 2 };

/**
 * When an agent has several permissions, the request is decided under the one that lets it go
 * furthest: allow, then approval, then deny. Ties go to the first candidate, so pass the newest first.
 * With no candidates, the result is a NO_PERMISSION denial.
 */
export function decide(base: Omit<PolicyInput, 'permission' | 'remaining'>, candidates: { permission: PolicyTerms; remaining: number | null }[]): PolicyResult {
  if (candidates.length === 0) return evaluate({ ...base, permission: null, remaining: null });
  let best: PolicyResult | undefined;
  for (const candidate of candidates) {
    const result = evaluate({ ...base, ...candidate });
    if (!best || RANK[result.decision] < RANK[best.decision]) best = result;
  }
  if (!best) throw new Error('unreachable');
  return best;
}
