import type { Money } from '#shared';

/** Display only. The amount arrives in minor units; this never does budget arithmetic. */
export function formatMoney(money: Money): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: money.currency }).format(money.value / 100);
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
