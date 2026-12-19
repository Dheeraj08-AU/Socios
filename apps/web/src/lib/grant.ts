import type { Money } from '#shared';

export type ListMode = 'any' | 'allow' | 'block';
type DraftListMode = ListMode | 'invalid';
export type Period = 'day' | 'week' | 'month';

export type GrantDraft = {
  agentId: string;
  perPaymentRupees: string;
  periodLimitRupees: string;
  period: '' | Period;
  validFrom: string;
  validTo: string;
  approvalRupees: string;
  merchantMode: DraftListMode;
  merchantRefs: string[];
  categoryMode: DraftListMode;
  categories: string[];
  timezone: string;
  strictMetadata: boolean;
};

export type GrantRequest = {
  agentId: string;
  timezone: string;
  strictMetadata: boolean;
  perPaymentMax: Money;
  periodLimit?: Money;
  period?: Period;
  validFrom: string;
  validTo: string;
  approvalThreshold: Money;
  merchants: { mode: ListMode; list: string[] };
  categories: { mode: ListMode; list: string[] };
};

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Rupee text to minor units. Display input only; the server still validates the amount. */
export function rupeesToMoney(input: string, allowZero = false): Money | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [rupees = '0', paise = ''] = trimmed.split('.');
  const value = Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
  if (!Number.isSafeInteger(value) || value < 0 || (!allowZero && value === 0)) return null;
  return { value, currency: 'INR' };
}

/** Interpret a datetime-local value in an IANA zone and return UTC with a Z suffix. */
export function zonedLocalToUtc(local: string, timeZone: string): string | null {
  const match = LOCAL.exec(local);
  if (!match) return null;
  const wanted = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    return null;
  }
  let utc = wanted;
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(utc)).map((part) => [part.type, part.value]));
    const shown = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
    );
    utc += wanted - shown;
  }
  return new Date(utc).toISOString();
}

export function draftToRequest(draft: GrantDraft): { ok: true; request: GrantRequest } | { ok: false; message: string } {
  const perPaymentMax = rupeesToMoney(draft.perPaymentRupees);
  const approvalThreshold = rupeesToMoney(draft.approvalRupees, true);
  if (!draft.agentId) return { ok: false, message: 'Choose an agent.' };
  if (draft.merchantMode === 'invalid') return { ok: false, message: 'Choose a valid merchant mode.' };
  if (draft.categoryMode === 'invalid') return { ok: false, message: 'Choose a valid category mode.' };
  if (!perPaymentMax) return { ok: false, message: 'Enter a per-payment maximum above zero.' };
  if (!approvalThreshold) return { ok: false, message: 'Enter a non-negative approval threshold.' };
  const hasLimit = draft.periodLimitRupees.trim() !== '';
  const hasPeriod = draft.period !== '';
  if (hasLimit !== hasPeriod) return { ok: false, message: 'Set both a period limit and a period, or neither.' };
  const periodLimit = hasLimit ? rupeesToMoney(draft.periodLimitRupees) : undefined;
  if (hasLimit && !periodLimit) return { ok: false, message: 'Enter a period limit above zero.' };
  if (!draft.timezone) return { ok: false, message: 'Choose a time zone.' };
  const validFrom = zonedLocalToUtc(draft.validFrom, draft.timezone);
  const validTo = zonedLocalToUtc(draft.validTo, draft.timezone);
  if (!validFrom || !validTo) return { ok: false, message: 'Enter when the permission starts and ends.' };
  if (validTo <= validFrom) return { ok: false, message: 'The end must be after the start.' };
  if (draft.merchantMode !== 'any' && draft.merchantRefs.length === 0) {
    return { ok: false, message: 'Add at least one merchant, or choose Any.' };
  }
  if (draft.categoryMode !== 'any' && draft.categories.length === 0) {
    return { ok: false, message: 'Add at least one category, or choose Any.' };
  }
  return {
    ok: true,
    request: {
      agentId: draft.agentId,
      timezone: draft.timezone,
      strictMetadata: draft.strictMetadata,
      perPaymentMax,
      ...(periodLimit && draft.period ? { periodLimit, period: draft.period } : {}),
      validFrom,
      validTo,
      approvalThreshold,
      merchants: { mode: draft.merchantMode, list: draft.merchantMode === 'any' ? [] : draft.merchantRefs },
      categories: { mode: draft.categoryMode, list: draft.categoryMode === 'any' ? [] : draft.categories },
    },
  };
}

export function moneyToRupees(money: Money): string {
  return (money.value / 100).toFixed(2);
}

export function utcToZonedLocal(iso: string, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function draftFromPermission(permission: {
  agentId: string;
  perPaymentMax: Money;
  periodLimit?: Money;
  period?: Period;
  validFrom: string;
  validTo: string;
  approvalThreshold: Money;
  merchants: { mode: ListMode; list: string[] };
  categories: { mode: ListMode; list: string[] };
  timezone: string;
  strictMetadata: boolean;
}): GrantDraft {
  return {
    agentId: permission.agentId,
    perPaymentRupees: moneyToRupees(permission.perPaymentMax),
    periodLimitRupees: permission.periodLimit ? moneyToRupees(permission.periodLimit) : '',
    period: permission.period ?? '',
    validFrom: utcToZonedLocal(permission.validFrom, permission.timezone),
    validTo: utcToZonedLocal(permission.validTo, permission.timezone),
    approvalRupees: moneyToRupees(permission.approvalThreshold),
    merchantMode: permission.merchants.mode,
    merchantRefs: permission.merchants.list,
    categoryMode: permission.categories.mode,
    categories: permission.categories.list,
    timezone: permission.timezone,
    strictMetadata: permission.strictMetadata,
  };
}

export function draftParams(draft: GrantDraft): string {
  const params = new URLSearchParams();
  params.set('agentId', draft.agentId);
  params.set('perPaymentRupees', draft.perPaymentRupees);
  params.set('periodLimitRupees', draft.periodLimitRupees);
  params.set('period', draft.period);
  params.set('validFrom', draft.validFrom);
  params.set('validTo', draft.validTo);
  params.set('approvalRupees', draft.approvalRupees);
  params.set('merchantMode', draft.merchantMode);
  params.set('merchantRefs', draft.merchantRefs.join(','));
  params.set('categoryMode', draft.categoryMode);
  params.set('categories', draft.categories.join(','));
  params.set('timezone', draft.timezone);
  params.set('strictMetadata', draft.strictMetadata ? '1' : '0');
  return params.toString();
}

function listMode(value: string | string[] | undefined): DraftListMode {
  if (value === undefined) return 'any';
  return value === 'any' || value === 'allow' || value === 'block' ? value : 'invalid';
}

export function draftFromParams(params: Record<string, string | string[] | undefined>): GrantDraft {
  const one = (key: string) => {
    const value = params[key];
    return typeof value === 'string' ? value : '';
  };
  const period = one('period');
  return {
    agentId: one('agentId'),
    perPaymentRupees: one('perPaymentRupees'),
    periodLimitRupees: one('periodLimitRupees'),
    period: period === 'day' || period === 'week' || period === 'month' ? period : '',
    validFrom: one('validFrom'),
    validTo: one('validTo'),
    approvalRupees: one('approvalRupees'),
    merchantMode: listMode(params.merchantMode),
    merchantRefs: one('merchantRefs').split(',').filter(Boolean),
    categoryMode: listMode(params.categoryMode),
    categories: one('categories').split(',').filter(Boolean),
    timezone: one('timezone'),
    strictMetadata: one('strictMetadata') === '1',
  };
}
