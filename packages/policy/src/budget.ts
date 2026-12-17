// Budget periods and reservations (systemdesign.md section 3). Every function here takes the budget
// period lock before touching a reservation; callers keep the lock order stop, permission, budget
// period, payment.
import { and, eq, sql } from 'drizzle-orm';
import { budgetPeriods, reservations, type Db, type Tx } from '#db';
import type { Money, Period } from '#shared';
import { releaseReservation } from './cancel.ts';
import type { CurrentPermission } from './views.ts';

/** The calendar date and weekday at an instant in a time zone. */
function localDate(at: Date, timeZone: string): { year: number; month: number; day: number; weekday: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts['weekday'] ?? '');
  return { year: Number(parts['year']), month: Number(parts['month']), day: Number(parts['day']), weekday };
}

/** The instant a local midnight happens in a time zone (the first instant of that date there). */
function localMidnight(year: number, month: number, day: number, timeZone: string): Date {
  const wanted = Date.UTC(year, month - 1, day);
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  });
  let guess = wanted;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const p = Object.fromEntries(format.formatToParts(new Date(guess)).map((part) => [part.type, Number(part.value)]));
    const shown = Date.UTC(p['year'] ?? 0, (p['month'] ?? 1) - 1, p['day'] ?? 1, p['hour'] ?? 0, p['minute'] ?? 0, p['second'] ?? 0);
    if (shown === wanted) break;
    guess += wanted - shown;
  }
  return new Date(guess);
}

/**
 * The budget period containing `at`, in the permission's time zone. Days start at local midnight,
 * weeks on Monday (PLACEHOLDERS.md P-16) and months on the 1st.
 */
export function periodBounds(at: Date, period: Period, timeZone: string): { start: Date; end: Date } {
  const { year, month, day, weekday } = localDate(at, timeZone);
  // Date.UTC handles day and month overflow, so day + 7 or month + 1 roll over correctly.
  const shift = (days: number) => {
    const date = new Date(Date.UTC(year, month - 1, day + days));
    return localMidnight(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), timeZone);
  };
  switch (period) {
    case 'day':
      return { start: shift(0), end: shift(1) };
    case 'week':
      return { start: shift(-weekday), end: shift(7 - weekday) };
    case 'month': {
      const next = new Date(Date.UTC(year, month, 1));
      return {
        start: localMidnight(year, month, 1, timeZone),
        end: localMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, 1, timeZone),
      };
    }
  }
}

export type PeriodTerms = { period: Period | null; periodLimit: number | null; timezone: string; validFrom: Date; validTo: Date };

/** The current period's span. Without a period limit there is one period for the whole validity. */
function boundsFor(terms: PeriodTerms, at: Date) {
  return terms.period === null ? { start: terms.validFrom, end: terms.validTo } : periodBounds(at, terms.period, terms.timezone);
}

/**
 * Finds or creates the current budget period of a permission and locks it (FOR UPDATE), so
 * concurrent requests queue here. The limit follows the permission's current version; lowering it
 * below what is used is allowed and blocks further spending (PLACEHOLDERS.md D-02).
 */
export async function lockCurrentPeriod(
  tx: Tx,
  permissionId: string,
  terms: PeriodTerms,
  at: Date,
): Promise<{ id: string; remaining: number | null }> {
  const { start, end } = boundsFor(terms, at);
  await tx
    .insert(budgetPeriods)
    .values({ permissionId, periodStart: start, periodEnd: end, limitAmount: terms.periodLimit })
    .onConflictDoNothing({ target: [budgetPeriods.permissionId, budgetPeriods.periodStart] });
  const [row] = await tx
    .select()
    .from(budgetPeriods)
    .where(and(eq(budgetPeriods.permissionId, permissionId), eq(budgetPeriods.periodStart, start)))
    .for('update');
  if (!row) throw new Error('budget period missing after insert');
  if (row.limitAmount !== terms.periodLimit) {
    await tx.update(budgetPeriods).set({ limitAmount: terms.periodLimit }).where(eq(budgetPeriods.id, row.id));
  }
  return {
    id: row.id,
    remaining: terms.periodLimit === null ? null : Math.max(0, terms.periodLimit - row.reserved - row.settled),
  };
}

/** Holds `amount` of a locked period for a payment. The database refuses it if the limit would be passed. */
export async function reserve(tx: Tx, periodId: string, paymentId: string, amount: number): Promise<void> {
  await tx.insert(reservations).values({ budgetPeriodId: periodId, paymentId, amount });
  await tx.update(budgetPeriods).set({ reserved: sql`${budgetPeriods.reserved} + ${amount}` }).where(eq(budgetPeriods.id, periodId));
}

async function lockPeriodOf(tx: Tx, paymentId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT b.id FROM budget_periods b JOIN reservations r ON r.budget_period_id = b.id
    WHERE r.payment_id = ${paymentId} FOR UPDATE OF b`);
  return rows.length > 0;
}

/** A succeeded payment's reservation becomes spent money (RESERVED → SETTLED). Safe to call twice. */
export async function settle(tx: Tx, paymentId: string): Promise<void> {
  if (!(await lockPeriodOf(tx, paymentId))) return;
  const [held] = await tx
    .update(reservations)
    .set({ state: 'SETTLED' })
    .where(and(eq(reservations.paymentId, paymentId), eq(reservations.state, 'RESERVED')))
    .returning({ periodId: reservations.budgetPeriodId, amount: reservations.amount });
  if (!held) return;
  await tx
    .update(budgetPeriods)
    .set({ reserved: sql`${budgetPeriods.reserved} - ${held.amount}`, settled: sql`${budgetPeriods.settled} + ${held.amount}` })
    .where(eq(budgetPeriods.id, held.periodId));
}

/** A failed or cancelled payment's reservation is given back (RESERVED → RELEASED). Safe to call twice. */
export async function release(tx: Tx, paymentId: string): Promise<void> {
  if (!(await lockPeriodOf(tx, paymentId))) return;
  await releaseReservation(tx, paymentId);
}

/** What is left in the current period of an active permission with a period limit, without locking. */
export async function remainingFor(db: Db | Tx, permission: CurrentPermission, at = new Date()): Promise<Money | undefined> {
  const view = permission.view;
  if (permission.status !== 'active' || view.periodLimit === undefined || view.period === undefined) return undefined;
  const { start } = periodBounds(at, view.period, view.timezone);
  const [row] = await db
    .select({ reserved: budgetPeriods.reserved, settled: budgetPeriods.settled })
    .from(budgetPeriods)
    .where(and(eq(budgetPeriods.permissionId, permission.id), eq(budgetPeriods.periodStart, start)));
  const used = row ? row.reserved + row.settled : 0;
  return { value: Math.max(0, view.periodLimit.value - used), currency: view.periodLimit.currency };
}
