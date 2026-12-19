import type { Money } from '#shared';

/** Display only. The amount arrives in minor units; this never does budget arithmetic. */
export function formatMoney(money: Money): string {
  const format = new Intl.NumberFormat('en-IN', { style: 'currency', currency: money.currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(money.value / 10 ** digits);
}

export function formatWhen(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export function formatPeriod(period: 'day' | 'week' | 'month'): string {
  return period === 'day' ? 'day' : period === 'week' ? 'week' : 'month';
}
