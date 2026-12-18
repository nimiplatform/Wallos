import { convertCurrency, roundMoney } from './currency';
import type { BillingCycle, CurrencyConfig, Subscription, WallosWorkspace } from './types';

export interface ParsedIsoDate {
  readonly year: number;
  readonly month: number; // 1..12
  readonly day: number; // 1..31
}

export function toIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayIso(now: Date = new Date()): string {
  return toIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function parseIsoDate(iso: string): ParsedIsoDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return null;
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) return null;
  return { year, month, day };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isoToUtcDayNumber(iso: string): number {
  const parsed = parseIsoDate(iso);
  if (!parsed) return 0;
  return Math.floor(Date.UTC(parsed.year, parsed.month - 1, parsed.day) / 86_400_000);
}

export function addDaysIso(iso: string, deltaDays: number): string {
  const parsed = parseIsoDate(iso);
  if (!parsed) return iso;
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + deltaDays));
  return toIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Exact port of Wallos's `wallos_add_months`:
 * Moves a date by whole months onto `anchorDay`, clamped to the target month's length
 * so `2026-01-31` + 1m -> `2026-02-28` and + 2m -> `2026-03-31`.
 */
export function addMonthsClamped(iso: string, months: number, anchorDay?: number): string {
  const parsed = parseIsoDate(iso);
  if (!parsed) return iso;
  const targetDay = anchorDay && anchorDay >= 1 && anchorDay <= 31 ? anchorDay : parsed.day;
  const totalMonths = parsed.year * 12 + (parsed.month - 1) + months;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12 + 1;
  const clampedDay = Math.min(targetDay, daysInMonth(nextYear, nextMonth));
  return toIsoDate(nextYear, nextMonth, clampedDay);
}

export function resolveAnchorDay(subscription: Pick<Subscription, 'nextPayment' | 'anchorDay'>): number {
  const parsed = parseIsoDate(subscription.nextPayment);
  if (!parsed) return 1;
  if (
    typeof subscription.anchorDay === 'number' &&
    subscription.anchorDay >= 1 &&
    subscription.anchorDay <= 31
  ) {
    const clamped = Math.min(subscription.anchorDay, daysInMonth(parsed.year, parsed.month));
    if (clamped === parsed.day) {
      return subscription.anchorDay;
    }
  }
  return parsed.day;
}

export function shiftCyclesIso(
  baseIso: string,
  cycles: number,
  cycle: BillingCycle,
  frequency: number,
  anchorDay?: number,
): string {
  const freq = Math.max(1, Math.floor(frequency));
  const step = cycles * freq;
  if (cycle === 'monthly') {
    return addMonthsClamped(baseIso, step, anchorDay);
  }
  if (cycle === 'yearly') {
    return addMonthsClamped(baseIso, step * 12, anchorDay);
  }
  if (cycle === 'weekly') {
    return addDaysIso(baseIso, step * 7);
  }
  if (cycle === 'daily') {
    return addDaysIso(baseIso, step);
  }
  return baseIso;
}

/**
 * Exact port of Wallos's `getPricePerMonth`:
 * - daily: price * (30 / frequency)
 * - weekly: price * (4.35 / frequency)
 * - monthly: price / frequency (e.g., quarterly = frequency 3 => price / 3)
 * - yearly: price / (12 * frequency)
 * - onetime: 0
 */
export function getPricePerMonth(
  cycle: BillingCycle,
  frequency: number,
  price: number,
): number {
  if (!Number.isFinite(price) || price < 0) return 0;
  const freq = Math.max(1, Math.floor(frequency));
  switch (cycle) {
    case 'daily':
      return price * (30 / freq);
    case 'weekly':
      return price * (4.35 / freq);
    case 'monthly':
      return price / freq;
    case 'yearly':
      return price / (12 * freq);
    case 'onetime':
      return 0;
  }
}

export function getPricePerYear(
  cycle: BillingCycle,
  frequency: number,
  price: number,
): number {
  return getPricePerMonth(cycle, frequency, price) * 12;
}

export function describeFrequency(cycle: BillingCycle, frequency: number): string {
  const freq = Math.max(1, Math.floor(frequency));
  if (cycle === 'onetime') return 'Lifetime';
  if (cycle === 'monthly') {
    if (freq === 1) return 'Monthly';
    if (freq === 3) return 'Quarterly';
    if (freq === 6) return 'Semi-annual';
    return `Every ${freq} months`;
  }
  if (cycle === 'yearly') {
    return freq === 1 ? 'Yearly' : `Every ${freq} years`;
  }
  if (cycle === 'weekly') {
    if (freq === 1) return 'Weekly';
    if (freq === 2) return 'Bi-weekly';
    return `Every ${freq} weeks`;
  }
  return freq === 1 ? 'Daily' : `Every ${freq} days`;
}

export function getDaysUntil(targetIso: string, todayIso: string): number {
  return isoToUtcDayNumber(targetIso) - isoToUtcDayNumber(todayIso);
}

export function formatShortDate(iso: string): string {
  const parsed = parseIsoDate(iso);
  if (!parsed) return iso;
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatFullDate(iso: string): string {
  const parsed = parseIsoDate(iso);
  if (!parsed) return iso;
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatMonthHeading(year: number, month: number): string {
  const dt = new Date(Date.UTC(year, month - 1, 1));
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatMonthShortLabel(year: number, month: number): string {
  const dt = new Date(Date.UTC(year, month - 1, 1));
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  }).format(dt);
}

/**
 * Advances a subscription's nextPayment forward by its billing cycle until it is
 * on or after `referenceIso` (or strictly after `nextPayment` if `forceRenew` is true).
 */
export function advanceNextPayment(
  subscription: Pick<Subscription, 'nextPayment' | 'cycle' | 'frequency' | 'anchorDay'>,
  referenceIso: string,
  forceRenew = false,
): string {
  if (subscription.cycle === 'onetime') return subscription.nextPayment;
  const anchor = resolveAnchorDay(subscription);
  const original = subscription.nextPayment;
  let current = original;
  let steps = 0;

  while (
    (isoToUtcDayNumber(current) < isoToUtcDayNumber(referenceIso) ||
      (forceRenew && current === original)) &&
    steps < 2000
  ) {
    steps += 1;
    current = shiftCyclesIso(original, steps, subscription.cycle, subscription.frequency, anchor);
  }
  return current;
}

/**
 * Percentage of the current billing period elapsed (0..100, or >100 if overdue).
 */
export function getBillingCycleProgress(
  subscription: Pick<Subscription, 'nextPayment' | 'cycle' | 'frequency' | 'anchorDay'>,
  todayIso: string,
): number {
  if (subscription.cycle === 'onetime') return 100;
  const anchor = resolveAnchorDay(subscription);
  const prev = shiftCyclesIso(
    subscription.nextPayment,
    -1,
    subscription.cycle,
    subscription.frequency,
    anchor,
  );
  const startDay = isoToUtcDayNumber(prev);
  const endDay = isoToUtcDayNumber(subscription.nextPayment);
  const todayDay = isoToUtcDayNumber(todayIso);
  const total = Math.max(1, endDay - startDay);
  const elapsed = todayDay - startDay;
  return Math.max(0, Math.round((elapsed / total) * 100));
}

export interface CalendarRenewalEvent {
  readonly subscription: Subscription;
  readonly date: string;
  readonly convertedPrice: number;
  readonly originalPrice: number;
}

export interface MonthCalendarSummary {
  readonly year: number;
  readonly month: number;
  readonly eventsByDate: Readonly<Record<string, readonly CalendarRenewalEvent[]>>;
  readonly dailyTotals: Readonly<Record<string, number>>;
  readonly totalDueMonth: number;
  readonly remainingDueMonth: number;
  readonly renewalCount: number;
  readonly uniqueActiveCount: number;
}

/**
 * Projects all active recurring subscription occurrences falling within a given
 * calendar month (year, 1-based month), walking both forward and backward safely
 * from each subscription's `nextPayment` using Wallos's `anchorDay` clamping.
 */
export function getMonthRenewalEvents(
  subscriptions: readonly Subscription[],
  year: number,
  month: number,
  mainCurrency: string,
  currencies: readonly CurrencyConfig[],
  todayIso: string,
): MonthCalendarSummary {
  const monthStartIso = toIsoDate(year, month, 1);
  const monthEndIso = toIsoDate(year, month, daysInMonth(year, month));
  const startNum = isoToUtcDayNumber(monthStartIso);
  const endNum = isoToUtcDayNumber(monthEndIso);
  const todayNum = isoToUtcDayNumber(todayIso);

  const eventsByDate: Record<string, CalendarRenewalEvent[]> = {};
  const dailyTotals: Record<string, number> = {};
  let totalDueMonth = 0;
  let remainingDueMonth = 0;
  let renewalCount = 0;
  const uniqueIds = new Set<string>();

  for (const sub of subscriptions) {
    if (sub.inactive || sub.cycle === 'onetime') continue;
    const baseParsed = parseIsoDate(sub.nextPayment);
    if (!baseParsed) continue;

    const anchor = resolveAnchorDay(sub);
    const convertedPrice = convertCurrency(sub.price, sub.currencyCode, mainCurrency, currencies);
    const freq = Math.max(1, Math.floor(sub.frequency));

    // Estimate starting cycle offset near the target month
    const baseNum = isoToUtcDayNumber(sub.nextPayment);
    let approxCycles = 0;
    if (sub.cycle === 'monthly') {
      const monthDiff = (year - baseParsed.year) * 12 + (month - baseParsed.month);
      approxCycles = Math.floor(monthDiff / freq) - 1;
    } else if (sub.cycle === 'yearly') {
      const yearDiff = year - baseParsed.year;
      approxCycles = Math.floor(yearDiff / freq) - 1;
    } else if (sub.cycle === 'weekly') {
      approxCycles = Math.floor((startNum - baseNum) / (7 * freq)) - 1;
    } else if (sub.cycle === 'daily') {
      approxCycles = Math.floor((startNum - baseNum) / freq) - 1;
    }

    // Do not project before startDate if startDate is known
    const startLimitNum = sub.startDate ? isoToUtcDayNumber(sub.startDate) : -Infinity;

    for (let step = approxCycles; step < approxCycles + 40; step++) {
      const occIso = shiftCyclesIso(sub.nextPayment, step, sub.cycle, freq, anchor);
      const occNum = isoToUtcDayNumber(occIso);
      if (occNum > endNum) break;
      if (occNum < startNum) continue;
      if (occNum < startLimitNum) continue;

      const list = eventsByDate[occIso] ?? [];
      list.push({
        subscription: sub,
        date: occIso,
        convertedPrice,
        originalPrice: sub.price,
      });
      eventsByDate[occIso] = list;
      dailyTotals[occIso] = roundMoney((dailyTotals[occIso] ?? 0) + convertedPrice);
      totalDueMonth += convertedPrice;
      if (occNum >= todayNum) {
        remainingDueMonth += convertedPrice;
      }
      renewalCount += 1;
      uniqueIds.add(sub.id);
    }
  }

  return {
    year,
    month,
    eventsByDate,
    dailyTotals,
    totalDueMonth: roundMoney(totalDueMonth),
    remainingDueMonth: roundMoney(remainingDueMonth),
    renewalCount,
    uniqueActiveCount: uniqueIds.size,
  };
}

export interface MonthlyProjectionPoint {
  readonly key: string; // YYYY-MM
  readonly year: number;
  readonly month: number;
  readonly label: string;
  readonly total: number;
  readonly count: number;
}

/**
 * Builds the 12-month cashflow projection starting from `(startYear, startMonth)`,
 * summing exact renewal charges that land in each month.
 */
export function buildTwelveMonthProjection(
  subscriptions: readonly Subscription[],
  startYear: number,
  startMonth: number,
  mainCurrency: string,
  currencies: readonly CurrencyConfig[],
  todayIso: string,
): readonly MonthlyProjectionPoint[] {
  const points: MonthlyProjectionPoint[] = [];
  for (let offset = 0; offset < 12; offset++) {
    const totalMonths = startYear * 12 + (startMonth - 1) + offset;
    const year = Math.floor(totalMonths / 12);
    const month = (totalMonths % 12) + 1;
    const summary = getMonthRenewalEvents(
      subscriptions,
      year,
      month,
      mainCurrency,
      currencies,
      todayIso,
    );
    points.push({
      key: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`,
      year,
      month,
      label: formatMonthShortLabel(year, month),
      total: summary.totalDueMonth,
      count: summary.renewalCount,
    });
  }
  return points;
}

export interface BreakdownRow {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly monthlyCost: number;
  readonly yearlyCost: number;
  readonly count: number;
  readonly sharePercent: number;
}

export interface WallosAnalytics {
  readonly activeCount: number;
  readonly inactiveCount: number;
  readonly lifetimeCount: number;
  readonly manualRenewalsCount: number;
  readonly monthlyCost: number;
  readonly yearlyCost: number;
  readonly dailyCost: number;
  readonly averageMonthlyCost: number;
  readonly lifetimeTotal: number;
  readonly dueThisMonth: number;
  readonly remainingThisMonth: number;
  readonly budgetUsagePercent: number | null;
  readonly mostExpensive: { readonly subscription: Subscription; readonly monthlyCost: number } | null;
  readonly cheapest: { readonly subscription: Subscription; readonly monthlyCost: number } | null;
  readonly byCategory: readonly BreakdownRow[];
  readonly byPaymentMethod: readonly BreakdownRow[];
  readonly byMember: readonly BreakdownRow[];
  readonly byCurrency: readonly BreakdownRow[];
  readonly byCycle: readonly BreakdownRow[];
  readonly projection12Months: readonly MonthlyProjectionPoint[];
  readonly heaviestMonth: MonthlyProjectionPoint | null;
}

const CYCLE_COLORS: Record<BillingCycle, string> = {
  daily: '#F59E0B',
  weekly: '#8B5CF6',
  monthly: '#F45A40',
  yearly: '#2563EB',
  onetime: '#10B981',
};

const CURRENCY_COLORS = ['#2563EB', '#F45A40', '#10B981', '#8B5CF6', '#F59E0B', '#EC4899'];
const PAYMENT_COLORS = ['#2563EB', '#0EA5E9', '#10B981', '#F59E0B', '#8B5CF6', '#F45A40', '#64748B'];

function finalizeBreakdown(
  entries: Array<{ id: string; label: string; color: string; monthlyCost: number; count: number }>,
  totalMonthly: number,
): readonly BreakdownRow[] {
  return entries
    .filter((entry) => entry.count > 0 && entry.monthlyCost > 0)
    .sort((a, b) => b.monthlyCost - a.monthlyCost)
    .map((entry) => ({
      ...entry,
      monthlyCost: roundMoney(entry.monthlyCost),
      yearlyCost: roundMoney(entry.monthlyCost * 12),
      sharePercent: totalMonthly > 0 ? Math.round((entry.monthlyCost / totalMonthly) * 1000) / 10 : 0,
    }));
}

export function computeAnalytics(workspace: WallosWorkspace, todayIso: string): WallosAnalytics {
  const { subscriptions, mainCurrency, currencies, categories, members, paymentMethods } = workspace;
  const todayParsed = parseIsoDate(todayIso) ?? { year: 2026, month: 1, day: 1 };

  let activeCount = 0;
  let inactiveCount = 0;
  let lifetimeCount = 0;
  let manualRenewalsCount = 0;
  let monthlyCost = 0;
  let lifetimeTotal = 0;
  let mostExpensive: { subscription: Subscription; monthlyCost: number } | null = null;
  let cheapest: { subscription: Subscription; monthlyCost: number } | null = null;

  const catTotals = new Map<string, { monthlyCost: number; count: number }>();
  const payTotals = new Map<string, { monthlyCost: number; count: number }>();
  const memTotals = new Map<string, { monthlyCost: number; count: number }>();
  const curTotals = new Map<string, { monthlyCost: number; count: number }>();
  const cycTotals = new Map<BillingCycle, { monthlyCost: number; count: number }>();

  for (const sub of subscriptions) {
    const converted = convertCurrency(sub.price, sub.currencyCode, mainCurrency, currencies);
    if (sub.inactive) {
      inactiveCount += 1;
      continue;
    }
    if (sub.cycle === 'onetime') {
      lifetimeCount += 1;
      lifetimeTotal += converted;
      continue;
    }

    activeCount += 1;
    if (!sub.autoRenew) manualRenewalsCount += 1;
    const mCost = getPricePerMonth(sub.cycle, sub.frequency, converted);
    monthlyCost += mCost;

    if (!mostExpensive || mCost > mostExpensive.monthlyCost) {
      mostExpensive = { subscription: sub, monthlyCost: roundMoney(mCost) };
    }
    if (!cheapest || mCost < cheapest.monthlyCost) {
      cheapest = { subscription: sub, monthlyCost: roundMoney(mCost) };
    }

    const catEntry = catTotals.get(sub.categoryId) ?? { monthlyCost: 0, count: 0 };
    catEntry.monthlyCost += mCost;
    catEntry.count += 1;
    catTotals.set(sub.categoryId, catEntry);

    const payEntry = payTotals.get(sub.paymentMethodId) ?? { monthlyCost: 0, count: 0 };
    payEntry.monthlyCost += mCost;
    payEntry.count += 1;
    payTotals.set(sub.paymentMethodId, payEntry);

    const memEntry = memTotals.get(sub.payerId) ?? { monthlyCost: 0, count: 0 };
    memEntry.monthlyCost += mCost;
    memEntry.count += 1;
    memTotals.set(sub.payerId, memEntry);

    const curEntry = curTotals.get(sub.currencyCode) ?? { monthlyCost: 0, count: 0 };
    curEntry.monthlyCost += mCost;
    curEntry.count += 1;
    curTotals.set(sub.currencyCode, curEntry);

    const cycEntry = cycTotals.get(sub.cycle) ?? { monthlyCost: 0, count: 0 };
    cycEntry.monthlyCost += mCost;
    cycEntry.count += 1;
    cycTotals.set(sub.cycle, cycEntry);
  }

  const currentMonthSummary = getMonthRenewalEvents(
    subscriptions,
    todayParsed.year,
    todayParsed.month,
    mainCurrency,
    currencies,
    todayIso,
  );

  const projection12Months = buildTwelveMonthProjection(
    subscriptions,
    todayParsed.year,
    todayParsed.month,
    mainCurrency,
    currencies,
    todayIso,
  );

  let heaviestMonth: MonthlyProjectionPoint | null = null;
  for (const pt of projection12Months) {
    if (!heaviestMonth || pt.total > heaviestMonth.total) {
      heaviestMonth = pt;
    }
  }

  const byCategory = finalizeBreakdown(
    categories.map((c) => {
      const t = catTotals.get(c.id) ?? { monthlyCost: 0, count: 0 };
      return { id: c.id, label: c.name, color: c.color, ...t };
    }),
    monthlyCost,
  );

  const byPaymentMethod = finalizeBreakdown(
    paymentMethods.map((p, idx) => {
      const t = payTotals.get(p.id) ?? { monthlyCost: 0, count: 0 };
      return {
        id: p.id,
        label: p.name,
        color: PAYMENT_COLORS[idx % PAYMENT_COLORS.length],
        ...t,
      };
    }),
    monthlyCost,
  );

  const byMember = finalizeBreakdown(
    members.map((m) => {
      const t = memTotals.get(m.id) ?? { monthlyCost: 0, count: 0 };
      return { id: m.id, label: m.name, color: m.color, ...t };
    }),
    monthlyCost,
  );

  const byCurrency = finalizeBreakdown(
    Array.from(curTotals.entries()).map(([code, t], idx) => ({
      id: code,
      label: code,
      color: CURRENCY_COLORS[idx % CURRENCY_COLORS.length],
      ...t,
    })),
    monthlyCost,
  );

  const cycleLabelMap: Record<BillingCycle, string> = {
    daily: 'Daily',
    weekly: 'Weekly',
    monthly: 'Monthly / Quarterly',
    yearly: 'Yearly',
    onetime: 'One-time',
  };

  const byCycle = finalizeBreakdown(
    Array.from(cycTotals.entries()).map(([cycle, t]) => ({
      id: cycle,
      label: cycleLabelMap[cycle],
      color: CYCLE_COLORS[cycle],
      ...t,
    })),
    monthlyCost,
  );

  const yearlyCost = monthlyCost * 12;
  const dailyCost = yearlyCost / 365.25;
  const averageMonthlyCost = activeCount > 0 ? monthlyCost / activeCount : 0;
  const budgetUsagePercent =
    workspace.monthlyBudget > 0
      ? Math.round((monthlyCost / workspace.monthlyBudget) * 1000) / 10
      : null;

  return {
    activeCount,
    inactiveCount,
    lifetimeCount,
    manualRenewalsCount,
    monthlyCost: roundMoney(monthlyCost),
    yearlyCost: roundMoney(yearlyCost),
    dailyCost: roundMoney(dailyCost),
    averageMonthlyCost: roundMoney(averageMonthlyCost),
    lifetimeTotal: roundMoney(lifetimeTotal),
    dueThisMonth: currentMonthSummary.totalDueMonth,
    remainingThisMonth: currentMonthSummary.remainingDueMonth,
    budgetUsagePercent,
    mostExpensive,
    cheapest,
    byCategory,
    byPaymentMethod,
    byMember,
    byCurrency,
    byCycle,
    projection12Months,
    heaviestMonth,
  };
}

/**
 * Generates an RFC-5545 `.ics` calendar feed of active recurring subscriptions.
 */
export function exportToIcs(
  subscriptions: readonly Subscription[],
  currencies: readonly CurrencyConfig[],
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Wallos Nimi App//Subscription Calendar//EN',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Wallos Subscription Renewals',
  ];

  const rruleFreq: Record<Exclude<BillingCycle, 'onetime'>, string> = {
    daily: 'DAILY',
    weekly: 'WEEKLY',
    monthly: 'MONTHLY',
    yearly: 'YEARLY',
  };

  for (const sub of subscriptions) {
    if (sub.inactive || sub.cycle === 'onetime') continue;
    const dtStart = sub.nextPayment.replace(/-/g, '');
    const curr = currencies.find((c) => c.code === sub.currencyCode);
    const priceLabel = `${curr?.symbol ?? ''}${sub.price.toFixed(curr?.zeroDecimal ? 0 : 2)} ${sub.currencyCode}`;
    const safeSummary = `${sub.name} (${priceLabel})`.replace(/[,;\\]/g, '\\$&');
    const safeDesc = `${describeFrequency(sub.cycle, sub.frequency)} renewal${sub.notes ? ' — ' + sub.notes : ''}`
      .replace(/\r?\n/g, '\\n')
      .replace(/[,;\\]/g, '\\$&');

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${sub.id}@wallos.nimi`);
    lines.push(`DTSTART;VALUE=DATE:${dtStart}`);
    lines.push(`RRULE:FREQ=${rruleFreq[sub.cycle]};INTERVAL=${Math.max(1, Math.floor(sub.frequency))}`);
    lines.push(`SUMMARY:${safeSummary}`);
    lines.push(`DESCRIPTION:${safeDesc}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
