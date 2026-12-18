import React, { useState } from 'react';
import { formatMoney } from '@/lib/currency';
import type { BreakdownRow, WallosAnalytics } from '@/lib/schedule';
import type { WallosWorkspace } from '@/lib/types';

interface AnalyticsViewProps {
  readonly workspace: WallosWorkspace;
  readonly analytics: WallosAnalytics;
}

interface BreakdownCardProps {
  readonly title: string;
  readonly testId: string;
  readonly rows: readonly BreakdownRow[];
  readonly mainCurrency: string;
  readonly currencies: WallosWorkspace['currencies'];
}

const BreakdownCard: React.FC<BreakdownCardProps> = ({
  title,
  testId,
  rows,
  mainCurrency,
  currencies,
}) => (
  <div className="wallos-card rounded-2xl p-5" data-testid={testId}>
    <h3 className="text-sm font-extrabold tracking-tight">{title}</h3>
    {rows.length === 0 ? (
      <p className="mt-4 text-xs" style={{ color: 'var(--text-muted)' }}>
        No active recurring spend in this breakdown.
      </p>
    ) : (
      <div className="mt-4 space-y-3.5">
        {rows.map((row) => (
          <div key={row.id} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: row.color }}
                />
                <span className="truncate font-semibold">{row.label}</span>
                <span style={{ color: 'var(--text-muted)' }}>
                  ({row.count})
                </span>
              </div>
              <div className="tabular-nums shrink-0 text-right">
                <span className="font-bold">
                  {formatMoney(row.monthlyCost, mainCurrency, currencies)}/mo
                </span>
                <span className="ml-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {row.sharePercent}%
                </span>
              </div>
            </div>
            <div
              className="h-2 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            >
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.max(3, Math.min(100, row.sharePercent))}%`,
                  backgroundColor: row.color,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
);

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ workspace, analytics }) => {
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(
    analytics.heaviestMonth?.key ?? analytics.projection12Months[0]?.key ?? null,
  );

  const maxProjection = Math.max(
    1,
    workspace.monthlyBudget > 0 ? workspace.monthlyBudget * 1.05 : 0,
    ...analytics.projection12Months.map((p) => p.total),
  );

  const selectedProjection =
    analytics.projection12Months.find((p) => p.key === selectedMonthKey) ??
    analytics.heaviestMonth ??
    analytics.projection12Months[0];

  const projected12MonthTotal = analytics.projection12Months.reduce((acc, p) => acc + p.total, 0);

  return (
    <div className="space-y-6" data-testid="wallos-analytics-view">
      {/* Wallos Overview Statistic Tiles */}
      <section className="space-y-3">
        <h2 className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--text-muted)' }}>
          Overview
        </h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-2xl font-extrabold wallos-accent-text">
              {analytics.activeCount}
            </div>
            <div className="mt-1 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Active Subscriptions
            </div>
          </div>
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-2xl font-extrabold wallos-accent-text">
              {formatMoney(analytics.monthlyCost, workspace.mainCurrency, workspace.currencies)}
            </div>
            <div className="mt-1 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Monthly Cost
            </div>
          </div>
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-2xl font-extrabold wallos-accent-text">
              {formatMoney(analytics.yearlyCost, workspace.mainCurrency, workspace.currencies)}
            </div>
            <div className="mt-1 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Yearly Cost
            </div>
          </div>
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-2xl font-extrabold wallos-accent-text">
              {formatMoney(analytics.dailyCost, workspace.mainCurrency, workspace.currencies)}
            </div>
            <div className="mt-1 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Cost per Day
            </div>
          </div>
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-2xl font-extrabold wallos-accent-text">
              {formatMoney(analytics.averageMonthlyCost, workspace.mainCurrency, workspace.currencies)}
            </div>
            <div className="mt-1 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Average Monthly Cost
            </div>
          </div>
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-2xl font-extrabold wallos-accent-text">
              {analytics.mostExpensive
                ? formatMoney(
                    analytics.mostExpensive.monthlyCost,
                    workspace.mainCurrency,
                    workspace.currencies,
                  )
                : '—'}
            </div>
            <div className="mt-1 truncate text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Most Expensive{analytics.mostExpensive ? ` · ${analytics.mostExpensive.subscription.name}` : ''}
            </div>
          </div>
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-2xl font-extrabold wallos-accent-text">
              {analytics.cheapest
                ? formatMoney(
                    analytics.cheapest.monthlyCost,
                    workspace.mainCurrency,
                    workspace.currencies,
                  )
                : '—'}
            </div>
            <div className="mt-1 truncate text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Cheapest{analytics.cheapest ? ` · ${analytics.cheapest.subscription.name}` : ''}
            </div>
          </div>
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-2xl font-extrabold wallos-accent-text">
              {analytics.manualRenewalsCount}
            </div>
            <div className="mt-1 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Manual Renewals
            </div>
          </div>
        </div>
      </section>

      {/* 12-Month Projected Cost Bar Chart */}
      <section className="wallos-card rounded-2xl p-5" data-testid="wallos-projection-chart">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold">Projected Cost (Next 12 Months)</h3>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              Actual cashflow by billing month including quarterly and yearly spikes · 12-month cashflow:{' '}
              <strong className="tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {formatMoney(projected12MonthTotal, workspace.mainCurrency, workspace.currencies)}
              </strong>
            </p>
          </div>
          {analytics.heaviestMonth && (
            <div
              className="rounded-xl border px-3 py-1.5 text-right"
              style={{
                borderColor: 'rgba(var(--main-color-rgb), 0.3)',
                backgroundColor: 'rgba(var(--main-color-rgb), 0.08)',
              }}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Heaviest Month ({analytics.heaviestMonth.label})
              </div>
              <div className="tabular-nums text-sm font-extrabold wallos-accent-text">
                {formatMoney(
                  analytics.heaviestMonth.total,
                  workspace.mainCurrency,
                  workspace.currencies,
                )}
              </div>
            </div>
          )}
        </div>

        <div className="relative mt-6">
          {/* Optional monthly budget dashed reference line */}
          {workspace.monthlyBudget > 0 && (
            <div
              className="pointer-events-none absolute left-0 right-0 z-10 border-t border-dashed"
              style={{
                bottom: `${Math.min(96, Math.round((workspace.monthlyBudget / maxProjection) * 100))}%`,
                borderColor: 'rgba(var(--main-color-rgb), 0.5)',
              }}
            >
              <span
                className="tabular-nums absolute -top-4 right-0 rounded px-1.5 py-0.5 text-[10px] font-bold"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--main-color)',
                }}
              >
                Budget {formatMoney(workspace.monthlyBudget, workspace.mainCurrency, workspace.currencies)}
              </span>
            </div>
          )}

          <div className="grid h-52 grid-cols-12 items-end gap-1.5 pt-4 sm:gap-2.5">
            {analytics.projection12Months.map((pt) => {
              const heightPct = Math.max(4, Math.round((pt.total / maxProjection) * 100));
              const isHeaviest = analytics.heaviestMonth?.key === pt.key;
              const isSelected = selectedProjection?.key === pt.key;
              return (
                <button
                  key={pt.key}
                  type="button"
                  onClick={() => setSelectedMonthKey(pt.key)}
                  className="group flex h-full flex-col items-center justify-end gap-1.5"
                  title={`${pt.label}: ${formatMoney(pt.total, workspace.mainCurrency, workspace.currencies)} (${pt.count} renewals)`}
                >
                  <div className="flex w-full flex-1 items-end justify-center">
                    <div
                      className="w-full max-w-[36px] rounded-t-lg transition-all"
                      style={{
                        height: `${heightPct}%`,
                        backgroundColor:
                          isSelected || isHeaviest ? 'var(--main-color)' : 'var(--accent-color)',
                        opacity: isSelected ? 1 : 0.85,
                      }}
                    />
                  </div>
                  <span
                    className="tabular-nums text-[10px] font-semibold"
                    style={{
                      color: isSelected ? 'var(--main-color)' : 'var(--text-muted)',
                    }}
                  >
                    {pt.label.split(' ')[0]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {selectedProjection && (
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
          >
            <span className="font-semibold">
              {selectedProjection.label}: <strong>{selectedProjection.count}</strong> scheduled renewals
            </span>
            <span className="tabular-nums font-extrabold wallos-accent-text">
              {formatMoney(selectedProjection.total, workspace.mainCurrency, workspace.currencies)} due
            </span>
          </div>
        )}
      </section>

      {/* Breakdowns: Category, Payment Method, Household Member, Currency */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <BreakdownCard
          title="Spending by Category"
          testId="wallos-breakdown-category"
          rows={analytics.byCategory}
          mainCurrency={workspace.mainCurrency}
          currencies={workspace.currencies}
        />
        <BreakdownCard
          title="Spending by Payment Method"
          testId="wallos-breakdown-payment"
          rows={analytics.byPaymentMethod}
          mainCurrency={workspace.mainCurrency}
          currencies={workspace.currencies}
        />
        <BreakdownCard
          title="Spending by Household Member"
          testId="wallos-breakdown-member"
          rows={analytics.byMember}
          mainCurrency={workspace.mainCurrency}
          currencies={workspace.currencies}
        />
        <BreakdownCard
          title="Currency Exposure"
          testId="wallos-breakdown-currency"
          rows={analytics.byCurrency}
          mainCurrency={workspace.mainCurrency}
          currencies={workspace.currencies}
        />
      </section>
    </div>
  );
};
