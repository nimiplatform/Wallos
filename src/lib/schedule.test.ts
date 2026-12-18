import { describe, expect, it } from 'vitest';
import { convertCurrency, DEFAULT_CURRENCIES, formatMoney } from './currency';
import {
  addMonthsClamped,
  advanceNextPayment,
  buildTwelveMonthProjection,
  computeAnalytics,
  describeFrequency,
  exportToIcs,
  getMonthRenewalEvents,
  getPricePerMonth,
  getPricePerYear,
} from './schedule';
import { createStarterWorkspace } from './starter-data';
import { exportSubscriptionsCsv, parseWorkspaceBackupJson } from './storage';

describe('Wallos billing cycle & currency math', () => {
  it('normalizes daily, weekly, monthly, quarterly, yearly, and lifetime cycles accurately', () => {
    expect(getPricePerMonth('daily', 1, 2)).toBeCloseTo(60, 4);
    expect(getPricePerMonth('daily', 2, 2)).toBeCloseTo(30, 4);
    expect(getPricePerMonth('weekly', 1, 10)).toBeCloseTo(43.5, 4);
    expect(getPricePerMonth('monthly', 1, 15)).toBeCloseTo(15, 4);
    // Quarterly = monthly with frequency 3
    expect(getPricePerMonth('monthly', 3, 90)).toBeCloseTo(30, 4);
    expect(getPricePerMonth('yearly', 1, 120)).toBeCloseTo(10, 4);
    expect(getPricePerYear('yearly', 1, 120)).toBeCloseTo(120, 4);
    expect(getPricePerMonth('onetime', 1, 199)).toBe(0);

    expect(describeFrequency('monthly', 1)).toBe('Monthly');
    expect(describeFrequency('monthly', 3)).toBe('Quarterly');
    expect(describeFrequency('monthly', 6)).toBe('Semi-annual');
    expect(describeFrequency('yearly', 1)).toBe('Yearly');
    expect(describeFrequency('onetime', 1)).toBe('Lifetime');
  });

  it('converts across multiple currencies via USD-anchored exchange rates', () => {
    // 1 USD = 0.92 EUR => 92 EUR = 100 USD
    expect(convertCurrency(92, 'EUR', 'USD', DEFAULT_CURRENCIES)).toBeCloseTo(100, 4);
    // Same currency is identity
    expect(convertCurrency(17.99, 'USD', 'USD', DEFAULT_CURRENCIES)).toBe(17.99);
    // Cross-currency EUR -> GBP
    const eurToGbp = convertCurrency(92, 'EUR', 'GBP', DEFAULT_CURRENCIES);
    expect(eurToGbp).toBeCloseTo(79, 4);
    // JPY formatting has zero decimals
    expect(formatMoney(2400, 'JPY', DEFAULT_CURRENCIES)).toBe('¥2,400');
  });

  it('clamps end-of-month billing dates and restores anchor day in longer months (Wallos schedule fidelity)', () => {
    expect(addMonthsClamped('2026-01-31', 1, 31)).toBe('2026-02-28');
    expect(addMonthsClamped('2026-01-31', 2, 31)).toBe('2026-03-31');
    expect(addMonthsClamped('2026-01-31', 3, 31)).toBe('2026-04-30');
    // Leap year February
    expect(addMonthsClamped('2028-01-31', 1, 31)).toBe('2028-02-29');

    const advanced = advanceNextPayment(
      {
        nextPayment: '2026-01-31',
        cycle: 'monthly',
        frequency: 1,
        anchorDay: 31,
      },
      '2026-03-01',
    );
    expect(advanced).toBe('2026-03-31');
  });

  it('projects calendar month renewals, daily totals, and 12-month spending forecast', () => {
    const ws = createStarterWorkspace('2026-06-05');
    const summary = getMonthRenewalEvents(
      ws.subscriptions,
      2026,
      6,
      ws.mainCurrency,
      ws.currencies,
      '2026-06-05',
    );

    expect(summary.renewalCount).toBeGreaterThan(0);
    expect(summary.totalDueMonth).toBeGreaterThan(0);
    // Sum of daily totals matches totalDueMonth within rounding tolerance
    const sumDaily = Object.values(summary.dailyTotals).reduce((a, b) => a + b, 0);
    expect(sumDaily).toBeCloseTo(summary.totalDueMonth, 1);

    const projection = buildTwelveMonthProjection(
      ws.subscriptions,
      2026,
      6,
      ws.mainCurrency,
      ws.currencies,
      '2026-06-05',
    );
    expect(projection).toHaveLength(12);
    expect(projection.every((p) => p.total >= 0)).toBe(true);
  });

  it('computes complete analytics splits summing to active monthly total and exports ICS/CSV/JSON', () => {
    const ws = createStarterWorkspace('2026-06-05');
    const analytics = computeAnalytics(ws, '2026-06-05');

    expect(analytics.activeCount).toBe(11);
    expect(analytics.inactiveCount).toBe(1);
    expect(analytics.lifetimeCount).toBe(1);
    expect(analytics.yearlyCost).toBeCloseTo(analytics.monthlyCost * 12, 1);

    const catSum = analytics.byCategory.reduce((s, r) => s + r.monthlyCost, 0);
    const memSum = analytics.byMember.reduce((s, r) => s + r.monthlyCost, 0);
    const paySum = analytics.byPaymentMethod.reduce((s, r) => s + r.monthlyCost, 0);
    expect(catSum).toBeCloseTo(analytics.monthlyCost, 1);
    expect(memSum).toBeCloseTo(analytics.monthlyCost, 1);
    expect(paySum).toBeCloseTo(analytics.monthlyCost, 1);

    const ics = exportToIcs(ws.subscriptions, ws.currencies);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SUMMARY:Netflix Standard');
    expect(ics).not.toContain('Adobe Creative Cloud'); // inactive excluded

    const csv = exportSubscriptionsCsv(ws);
    expect(csv).toContain('Netflix Standard');
    expect(csv).toContain('Quarterly');

    const roundTripped = parseWorkspaceBackupJson(JSON.stringify(ws));
    expect(roundTripped).not.toBeNull();
    expect(roundTripped!.subscriptions).toHaveLength(ws.subscriptions.length);
  });
});
