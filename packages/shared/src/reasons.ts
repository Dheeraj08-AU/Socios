/** Every reason a decision can carry (FR-020). Messages are written for the person. */
export const REASON_MESSAGES = {
  WITHIN_POLICY: 'Within your spending rules',
  INVALID_INPUT: 'The request is incomplete or invalid',
  STOPPED: 'Agent spending is stopped',
  NO_PERMISSION: 'This agent has no permission to spend',
  PERMISSION_REVOKED: 'The permission was revoked',
  PERMISSION_EXPIRED: 'The permission has expired',
  PERMISSION_NOT_YET_VALID: 'The permission has not started yet',
  MERCHANT_BLOCKED: 'This merchant is not allowed',
  MERCHANT_UNKNOWN: 'The merchant could not be identified',
  CATEGORY_BLOCKED: 'This category is not allowed',
  CATEGORY_UNKNOWN: 'The category is missing',
  CURRENCY_MISMATCH: 'The currency does not match the permission',
  OVER_PAYMENT_LIMIT: 'Above the limit for a single payment',
  OVER_BUDGET: 'Above the remaining budget',
  OVER_APPROVAL_THRESHOLD: 'Above your approval amount',
  FIRST_TIME_MERCHANT: 'First payment to this merchant',
  RECURRING_SETUP: 'This would set up a recurring payment',
  PROVIDER_REQUIRES_APPROVAL: 'The payment provider requires your approval',
  UNUSUAL_PURCHASE: 'This purchase looks unusual',
  APPROVAL_REJECTED: 'You rejected this payment',
  APPROVAL_EXPIRED: 'The approval request expired',
  CANCELLED_BY_AGENT: 'The agent cancelled this request',
} as const;

export type ReasonCode = keyof typeof REASON_MESSAGES;

export type Reason = { code: ReasonCode; message: string };

export function reason(code: ReasonCode): Reason {
  return { code, message: REASON_MESSAGES[code] };
}
