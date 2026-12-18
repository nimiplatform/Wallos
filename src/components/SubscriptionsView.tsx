import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  BookOpenCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  Edit3,
  LayoutGrid,
  List,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { PaymentBadge } from './PaymentBadge';
import { convertCurrency, formatMoney } from '@/lib/currency';
import {
  describeFrequency,
  formatShortDate,
  getBillingCycleProgress,
  getDaysUntil,
  getPricePerMonth,
  type WallosAnalytics,
} from '@/lib/schedule';
import type {
  SortOption,
  Subscription,
  SubscriptionViewMode,
  WallosWorkspace,
} from '@/lib/types';

export interface LedgerCardFeedback {
  readonly state: 'sending' | 'completed' | 'notice' | 'error';
  readonly message: string;
}

interface SubscriptionsViewProps {
  readonly workspace: WallosWorkspace;
  readonly analytics: WallosAnalytics;
  readonly todayIso: string;
  readonly viewMode: SubscriptionViewMode;
  readonly onViewModeChange: (mode: SubscriptionViewMode) => void;
  readonly onToggleMonthlyEquivalent: () => void;
  readonly onAddClick: () => void;
  readonly onEditSubscription: (sub: Subscription) => void;
  readonly onToggleInactive: (id: string) => void;
  readonly onDeleteSubscription: (id: string) => void;
  readonly onAdvanceCycle: (id: string) => void;
  readonly onRecordInEzBookkeeping: (sub: Subscription) => void;
  readonly ledgerFeedbackById: Readonly<Record<string, LedgerCardFeedback | undefined>>;
}

function getServiceMonogram(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'S';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
}

function formatDueBadge(daysUntil: number): { readonly label: string; readonly urgent: boolean } {
  if (daysUntil < 0) {
    return { label: `${Math.abs(daysUntil)}d overdue`, urgent: true };
  }
  if (daysUntil === 0) return { label: 'Due today', urgent: true };
  if (daysUntil === 1) return { label: 'Tomorrow', urgent: true };
  if (daysUntil <= 7) return { label: `In ${daysUntil}d`, urgent: true };
  return { label: `In ${daysUntil}d`, urgent: false };
}

export const SubscriptionsView: React.FC<SubscriptionsViewProps> = ({
  workspace,
  analytics,
  todayIso,
  viewMode,
  onViewModeChange,
  onToggleMonthlyEquivalent,
  onAddClick,
  onEditSubscription,
  onToggleInactive,
  onDeleteSubscription,
  onAdvanceCycle,
  onRecordInEzBookkeeping,
  ledgerFeedbackById,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [memberFilter, setMemberFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [sortBy, setSortBy] = useState<SortOption>('next_payment');

  const categoryMap = useMemo(
    () => new Map(workspace.categories.map((c) => [c.id, c])),
    [workspace.categories],
  );
  const memberMap = useMemo(
    () => new Map(workspace.members.map((m) => [m.id, m])),
    [workspace.members],
  );
  const paymentMap = useMemo(
    () => new Map(workspace.paymentMethods.map((p) => [p.id, p])),
    [workspace.paymentMethods],
  );

  const upcomingRenewals = useMemo(() => {
    return workspace.subscriptions
      .filter((sub) => !sub.inactive && sub.cycle !== 'onetime')
      .map((sub) => ({
        sub,
        daysUntil: getDaysUntil(sub.nextPayment, todayIso),
        convertedPrice: convertCurrency(
          sub.price,
          sub.currencyCode,
          workspace.mainCurrency,
          workspace.currencies,
        ),
      }))
      .filter((item) => item.daysUntil <= 14)
      .sort((a, b) => a.daysUntil - b.daysUntil)
      .slice(0, 6);
  }, [workspace.subscriptions, workspace.mainCurrency, workspace.currencies, todayIso]);

  const { recurringList, lifetimeList } = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = workspace.subscriptions.filter((sub) => {
      if (categoryFilter !== 'all' && sub.categoryId !== categoryFilter) return false;
      if (memberFilter !== 'all' && sub.payerId !== memberFilter) return false;
      if (paymentFilter !== 'all' && sub.paymentMethodId !== paymentFilter) return false;
      if (statusFilter === 'active' && sub.inactive) return false;
      if (statusFilter === 'inactive' && !sub.inactive) return false;
      if (query) {
        const catName = categoryMap.get(sub.categoryId)?.name.toLowerCase() ?? '';
        const memName = memberMap.get(sub.payerId)?.name.toLowerCase() ?? '';
        const payName = paymentMap.get(sub.paymentMethodId)?.name.toLowerCase() ?? '';
        const hay = `${sub.name} ${sub.notes ?? ''} ${catName} ${memName} ${payName} ${sub.currencyCode}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const normalizedMonthly = (sub: Subscription) => {
      const converted = convertCurrency(
        sub.price,
        sub.currencyCode,
        workspace.mainCurrency,
        workspace.currencies,
      );
      return sub.cycle === 'onetime'
        ? converted
        : getPricePerMonth(sub.cycle, sub.frequency, converted);
    };

    const sorted = [...filtered].sort((a, b) => {
      if (workspace.disabledToBottom && a.inactive !== b.inactive) {
        return a.inactive ? 1 : -1;
      }
      switch (sortBy) {
        case 'price_desc':
          return normalizedMonthly(b) - normalizedMonthly(a);
        case 'price_asc':
          return normalizedMonthly(a) - normalizedMonthly(b);
        case 'name':
          return a.name.localeCompare(b.name);
        case 'cycle':
          return a.cycle.localeCompare(b.cycle) || a.frequency - b.frequency;
        case 'next_payment':
        default:
          return a.nextPayment.localeCompare(b.nextPayment);
      }
    });

    return {
      recurringList: sorted.filter((s) => s.cycle !== 'onetime'),
      lifetimeList: sorted.filter((s) => s.cycle === 'onetime'),
    };
  }, [
    workspace.subscriptions,
    workspace.disabledToBottom,
    workspace.mainCurrency,
    workspace.currencies,
    categoryFilter,
    memberFilter,
    paymentFilter,
    statusFilter,
    search,
    sortBy,
    categoryMap,
    memberMap,
    paymentMap,
  ]);

  const hasActiveFilters =
    search.trim() !== '' ||
    categoryFilter !== 'all' ||
    memberFilter !== 'all' ||
    paymentFilter !== 'all' ||
    statusFilter !== 'all';

  const clearAllFilters = () => {
    setSearch('');
    setCategoryFilter('all');
    setMemberFilter('all');
    setPaymentFilter('all');
    setStatusFilter('all');
  };

  const renderSubscriptionItem = (sub: Subscription) => {
    const category = categoryMap.get(sub.categoryId);
    const member = memberMap.get(sub.payerId);
    const payment = paymentMap.get(sub.paymentMethodId);
    const convertedBilling = convertCurrency(
      sub.price,
      sub.currencyCode,
      workspace.mainCurrency,
      workspace.currencies,
    );
    const monthlyNormalized = getPricePerMonth(sub.cycle, sub.frequency, convertedBilling);
    const displayAmount =
      sub.cycle !== 'onetime' && workspace.showMonthlyEquivalent
        ? monthlyNormalized
        : convertedBilling;
    const isForeign = sub.currencyCode !== workspace.mainCurrency;
    const daysUntil = getDaysUntil(sub.nextPayment, todayIso);
    const dueBadge = formatDueBadge(daysUntil);
    const progress = getBillingCycleProgress(sub, todayIso);
    const feedback = ledgerFeedbackById[sub.id];

    const isGrid = viewMode === 'grid';

    return (
      <article
        key={sub.id}
        data-testid="wallos-subscription-card"
        data-subscription-id={sub.id}
        data-inactive={sub.inactive ? 'true' : 'false'}
        className={`wallos-card group relative flex flex-col justify-between rounded-2xl transition-all ${
          isGrid ? 'p-4' : 'px-4 py-3'
        } ${sub.inactive ? 'opacity-65' : ''}`}
        style={{
          borderColor:
            !sub.inactive && sub.cycle !== 'onetime' && daysUntil <= 3
              ? 'rgba(var(--main-color-rgb), 0.42)'
              : 'var(--border-card)',
        }}
      >
        <div
          className={
            isGrid
              ? 'flex flex-col gap-3'
              : 'flex flex-wrap items-center justify-between gap-3'
          }
        >
          {/* Top / Left identity */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold tracking-tight text-white shadow-xs"
                style={{
                  backgroundColor: sub.inactive ? '#64748B' : sub.brandColor,
                }}
                aria-hidden="true"
              >
                {getServiceMonogram(sub.name)}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3
                    className={`truncate text-[15px] font-bold ${
                      sub.inactive ? 'line-through' : ''
                    }`}
                  >
                    {sub.name}
                  </h3>
                  {sub.inactive && (
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      Paused
                    </span>
                  )}
                </div>
                <div
                  className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: category?.color ?? '#94A3B8' }}
                    />
                    {category?.name ?? 'Other'}
                  </span>
                  <span>·</span>
                  <span>{member?.name ?? 'Household'}</span>
                </div>
              </div>
            </div>

            {isGrid && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="wallos-edit-subscription-btn"
                  onClick={() => onEditSubscription(sub)}
                  className="rounded-lg p-1.5 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                  style={{ color: 'var(--text-muted)' }}
                  title={`Edit ${sub.name}`}
                  aria-label={`Edit ${sub.name}`}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="wallos-toggle-inactive-btn"
                  onClick={() => onToggleInactive(sub.id)}
                  className="rounded-lg p-1.5 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                  style={{ color: 'var(--text-muted)' }}
                  title={sub.inactive ? `Reactivate ${sub.name}` : `Pause ${sub.name}`}
                  aria-label={sub.inactive ? `Reactivate ${sub.name}` : `Pause ${sub.name}`}
                >
                  {sub.inactive ? (
                    <PlayCircle className="h-3.5 w-3.5" />
                  ) : (
                    <PauseCircle className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  data-testid="wallos-delete-subscription-btn"
                  onClick={() => onDeleteSubscription(sub.id)}
                  className="rounded-lg p-1.5 transition-colors hover:bg-red-500/10 hover:text-red-500"
                  style={{ color: 'var(--text-muted)' }}
                  title={`Delete ${sub.name}`}
                  aria-label={`Delete ${sub.name}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Price + cycle block */}
          <div className={isGrid ? 'flex items-baseline justify-between gap-2' : 'flex items-center gap-5'}>
            <div>
              <div className="flex items-baseline gap-1.5">
                <span
                  className={`tabular-nums text-xl font-extrabold tracking-tight ${
                    sub.inactive ? 'line-through' : ''
                  }`}
                >
                  {formatMoney(displayAmount, workspace.mainCurrency, workspace.currencies)}
                </span>
                {sub.cycle !== 'onetime' && workspace.showMonthlyEquivalent && (
                  <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                    /mo
                  </span>
                )}
              </div>
              <div
                className="tabular-nums text-[11px]"
                style={{ color: 'var(--text-muted)' }}
              >
                {workspace.showOriginalPrice && isForeign
                  ? `Billed ${formatMoney(sub.price, sub.currencyCode, workspace.currencies)}`
                  : sub.cycle !== 'onetime' && !workspace.showMonthlyEquivalent && (sub.cycle !== 'monthly' || sub.frequency > 1)
                    ? `${formatMoney(monthlyNormalized, workspace.mainCurrency, workspace.currencies)}/mo normalized`
                    : describeFrequency(sub.cycle, sub.frequency)}
              </div>
            </div>

            {!isGrid && (
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
                >
                  <RefreshCw className="h-3 w-3" />
                  {describeFrequency(sub.cycle, sub.frequency)}
                </span>
                {sub.cycle !== 'onetime' && (
                  <span
                    className="tabular-nums inline-flex items-center gap-1 font-medium"
                    style={{
                      color: dueBadge.urgent && !sub.inactive ? 'var(--main-color)' : 'var(--text-muted)',
                    }}
                  >
                    <CalendarClock className="h-3.5 w-3.5" />
                    {formatShortDate(sub.nextPayment)} ({dueBadge.label})
                  </span>
                )}
                <PaymentBadge method={payment} />
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    data-testid="wallos-send-ezbookkeeping-btn"
                    onClick={() => onRecordInEzBookkeeping(sub)}
                    disabled={feedback?.state === 'sending'}
                    className="wallos-btn-secondary inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold"
                    title="Record this subscription renewal in ezBookkeeping"
                  >
                    {feedback?.state === 'sending' ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <BookOpenCheck className="h-3 w-3 wallos-accent-text" />
                    )}
                    <span>Record in ezBookkeeping</span>
                  </button>
                  <button
                    type="button"
                    data-testid="wallos-edit-subscription-btn"
                    onClick={() => onEditSubscription(sub)}
                    className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label={`Edit ${sub.name}`}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="wallos-toggle-inactive-btn"
                    onClick={() => onToggleInactive(sub.id)}
                    className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label={sub.inactive ? `Reactivate ${sub.name}` : `Pause ${sub.name}`}
                  >
                    {sub.inactive ? (
                      <PlayCircle className="h-3.5 w-3.5" />
                    ) : (
                      <PauseCircle className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="wallos-delete-subscription-btn"
                    onClick={() => onDeleteSubscription(sub.id)}
                    className="rounded-lg p-1.5 hover:bg-red-500/10 hover:text-red-500"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label={`Delete ${sub.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {isGrid && (
            <>
              {/* Cycle progress bar (Wallos subscription_progress) */}
              {sub.cycle !== 'onetime' && !sub.inactive && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                      <RefreshCw className="h-3 w-3" />
                      {describeFrequency(sub.cycle, sub.frequency)}
                      {!sub.autoRenew && (
                        <span className="ml-1 rounded bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                          Manual
                        </span>
                      )}
                    </span>
                    <span
                      className="tabular-nums font-semibold"
                      style={{
                        color: dueBadge.urgent ? 'var(--main-color)' : 'var(--text-muted)',
                      }}
                    >
                      {formatShortDate(sub.nextPayment)} · {dueBadge.label}
                    </span>
                  </div>
                  <div
                    className="h-1.5 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.min(100, Math.max(6, progress))}%`,
                        backgroundColor:
                          daysUntil <= 3 ? 'var(--main-color)' : 'var(--accent-color)',
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Footer: payment badge + subtle ezBookkeeping action */}
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
                style={{ borderColor: 'var(--border-card)' }}
              >
                <PaymentBadge method={payment} />
                <button
                  type="button"
                  data-testid="wallos-send-ezbookkeeping-btn"
                  onClick={() => onRecordInEzBookkeeping(sub)}
                  disabled={feedback?.state === 'sending'}
                  className="wallos-focus-ring inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                  style={{ color: 'var(--text-muted)' }}
                  title="Send this renewal as an expense to ezBookkeeping"
                >
                  {feedback?.state === 'sending' ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <BookOpenCheck className="h-3 w-3 wallos-accent-text" />
                  )}
                  <span>Record in ezBookkeeping</span>
                </button>
              </div>
            </>
          )}
        </div>

        {/* Inline per-subscription ezBookkeeping outcome feedback */}
        {feedback && feedback.state !== 'sending' && (
          <div
            data-testid="wallos-ezbookkeeping-feedback"
            className="mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium"
            style={
              feedback.state === 'completed'
                ? { backgroundColor: 'rgba(22, 163, 74, 0.12)', color: '#15803D' }
                : feedback.state === 'notice'
                  ? { backgroundColor: 'rgba(var(--main-color-rgb), 0.1)', color: 'var(--main-color)' }
                  : { backgroundColor: 'rgba(239, 68, 68, 0.12)', color: '#DC2626' }
            }
          >
            {feedback.state === 'completed' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
            <span>{feedback.message}</span>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="space-y-6" data-testid="wallos-subscriptions-view">
      {/* KPI Spend Summary Strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="wallos-card rounded-2xl p-4" data-testid="wallos-kpi-monthly">
          <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Monthly Spend
          </div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold wallos-accent-text">
            {formatMoney(analytics.monthlyCost, workspace.mainCurrency, workspace.currencies)}
          </div>
          {workspace.monthlyBudget > 0 && analytics.budgetUsagePercent !== null ? (
            <div className="mt-2">
              <div className="flex justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <span>
                  {analytics.budgetUsagePercent}% of{' '}
                  {formatMoney(workspace.monthlyBudget, workspace.mainCurrency, workspace.currencies)} budget
                </span>
              </div>
              <div
                className="mt-1 h-1.5 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.min(100, analytics.budgetUsagePercent)}%`,
                    backgroundColor:
                      analytics.budgetUsagePercent > 100 ? '#EF4444' : 'var(--main-color)',
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="tabular-nums mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
              {formatMoney(analytics.dailyCost, workspace.mainCurrency, workspace.currencies)} / day
            </div>
          )}
        </div>

        <div className="wallos-card rounded-2xl p-4" data-testid="wallos-kpi-yearly">
          <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Yearly Normalized
          </div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold">
            {formatMoney(analytics.yearlyCost, workspace.mainCurrency, workspace.currencies)}
          </div>
          <div className="tabular-nums mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
            Avg {formatMoney(analytics.averageMonthlyCost, workspace.mainCurrency, workspace.currencies)} / sub / mo
          </div>
        </div>

        <div className="wallos-card rounded-2xl p-4" data-testid="wallos-kpi-due-month">
          <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Due This Month
          </div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold">
            {formatMoney(analytics.remainingThisMonth, workspace.mainCurrency, workspace.currencies)}
          </div>
          <div className="tabular-nums mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
            {formatMoney(analytics.dueThisMonth, workspace.mainCurrency, workspace.currencies)} total in current month
          </div>
        </div>

        <div className="wallos-card rounded-2xl p-4" data-testid="wallos-kpi-active-count">
          <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Active Subscriptions
          </div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold">
            {analytics.activeCount}
          </div>
          <div className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
            {analytics.inactiveCount} paused · {analytics.lifetimeCount} lifetime
          </div>
        </div>
      </section>

      {/* Upcoming Renewals Strip (Wallos Dashboard) */}
      {upcomingRenewals.length > 0 && (
        <section className="space-y-2.5" data-testid="wallos-upcoming-strip">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              Upcoming Renewals (Next 14 Days)
            </h2>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Click check to mark cycle paid
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {upcomingRenewals.map(({ sub, daysUntil, convertedPrice }) => {
              const badge = formatDueBadge(daysUntil);
              return (
                <div
                  key={sub.id}
                  className="wallos-card flex flex-col justify-between rounded-xl p-3 transition-transform hover:-translate-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[11px] font-extrabold text-white"
                      style={{ backgroundColor: sub.brandColor }}
                    >
                      {getServiceMonogram(sub.name)}
                    </div>
                    <button
                      type="button"
                      onClick={() => onAdvanceCycle(sub.id)}
                      className="wallos-focus-ring rounded-md border p-1 transition-colors hover:bg-emerald-500/10 hover:text-emerald-600"
                      style={{ borderColor: 'var(--border-card)', color: 'var(--text-muted)' }}
                      title={`Mark ${sub.name} paid and advance to next billing date`}
                      aria-label={`Mark ${sub.name} paid`}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-2.5">
                    <div className="truncate text-xs font-bold">{sub.name}</div>
                    <div
                      className="tabular-nums text-[11px] font-medium"
                      style={{ color: badge.urgent ? 'var(--main-color)' : 'var(--text-muted)' }}
                    >
                      {formatShortDate(sub.nextPayment)} · {badge.label}
                    </div>
                    <div className="tabular-nums mt-1 text-sm font-extrabold">
                      {formatMoney(convertedPrice, workspace.mainCurrency, workspace.currencies)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Wallos Main Actions & Filter Toolbar */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="wallos-add-subscription-btn"
              onClick={onAddClick}
              className="wallos-btn-primary wallos-focus-ring inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold shadow-sm"
            >
              <Plus className="h-4 w-4" />
              <span>New Subscription</span>
            </button>

            <button
              type="button"
              data-testid="wallos-monthly-equiv-toggle"
              onClick={onToggleMonthlyEquivalent}
              className="wallos-btn-secondary wallos-focus-ring inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
              style={
                workspace.showMonthlyEquivalent
                  ? {
                      borderColor: 'var(--main-color)',
                      color: 'var(--main-color)',
                      backgroundColor: 'rgba(var(--main-color-rgb), 0.08)',
                    }
                  : undefined
              }
              title="Display all prices normalized to monthly cost"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              <span>{workspace.showMonthlyEquivalent ? 'Monthly Equiv: On' : 'Monthly Equiv'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: 'var(--text-muted)' }}
              />
              <input
                type="text"
                data-testid="wallos-search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search subscriptions..."
                className="wallos-input w-48 rounded-xl py-2 pl-9 pr-8 text-sm sm:w-56"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              data-testid="wallos-sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="wallos-input rounded-xl px-3 py-2 text-xs font-semibold"
              aria-label="Sort subscriptions"
            >
              <option value="next_payment">Sort: Next Payment</option>
              <option value="price_desc">Sort: Price (High → Low)</option>
              <option value="price_asc">Sort: Price (Low → High)</option>
              <option value="name">Sort: Name (A → Z)</option>
              <option value="cycle">Sort: Billing Cycle</option>
            </select>

            <div
              className="inline-flex rounded-xl border p-0.5"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-input)',
              }}
            >
              <button
                type="button"
                data-testid="wallos-view-list"
                onClick={() => onViewModeChange('list')}
                className="rounded-lg p-1.5 transition-colors"
                style={
                  viewMode === 'list'
                    ? {
                        backgroundColor: 'rgba(var(--main-color-rgb), 0.14)',
                        color: 'var(--main-color)',
                      }
                    : { color: 'var(--text-muted)' }
                }
                aria-label="List view"
                title="List view"
              >
                <List className="h-4 w-4" />
              </button>
              <button
                type="button"
                data-testid="wallos-view-grid"
                onClick={() => onViewModeChange('grid')}
                className="rounded-lg p-1.5 transition-colors"
                style={
                  viewMode === 'grid'
                    ? {
                        backgroundColor: 'rgba(var(--main-color-rgb), 0.14)',
                        color: 'var(--main-color)',
                      }
                    : { color: 'var(--text-muted)' }
                }
                aria-label="Grid view"
                title="Grid view"
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Category / Member / Payment Method / State filter bar */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            data-testid="wallos-filter-category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="wallos-input rounded-lg px-2.5 py-1.5 text-xs font-medium"
            aria-label="Filter by category"
          >
            <option value="all">All Categories</option>
            {workspace.categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>

          <select
            data-testid="wallos-filter-member"
            value={memberFilter}
            onChange={(e) => setMemberFilter(e.target.value)}
            className="wallos-input rounded-lg px-2.5 py-1.5 text-xs font-medium"
            aria-label="Filter by household member"
          >
            <option value="all">All Members</option>
            {workspace.members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>

          <select
            data-testid="wallos-filter-payment"
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
            className="wallos-input rounded-lg px-2.5 py-1.5 text-xs font-medium"
            aria-label="Filter by payment method"
          >
            <option value="all">All Payment Methods</option>
            {workspace.paymentMethods.map((method) => (
              <option key={method.id} value={method.id}>
                {method.name}
              </option>
            ))}
          </select>

          <select
            data-testid="wallos-filter-status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
            className="wallos-input rounded-lg px-2.5 py-1.5 text-xs font-medium"
            aria-label="Filter by status"
          >
            <option value="all">All States</option>
            <option value="active">Active Only</option>
            <option value="inactive">Paused / Inactive</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold wallos-accent-text hover:underline"
            >
              <X className="h-3 w-3" />
              Clear filters
            </button>
          )}
        </div>
      </section>

      {/* Recurring Subscriptions Grid / List */}
      {recurringList.length === 0 && lifetimeList.length === 0 ? (
        <div className="wallos-card rounded-2xl px-6 py-12 text-center">
          <p className="text-base font-bold">No matching subscriptions</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            {hasActiveFilters
              ? 'Try clearing your search or filters to see your full portfolio.'
              : 'Add your first subscription to start tracking renewals and costs.'}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="wallos-btn-secondary rounded-xl px-4 py-2 text-sm font-semibold"
              >
                Reset Filters
              </button>
            )}
            <button
              type="button"
              onClick={onAddClick}
              className="wallos-btn-primary rounded-xl px-4 py-2 text-sm font-bold"
            >
              + Add Subscription
            </button>
          </div>
        </div>
      ) : (
        <>
          {recurringList.length > 0 && (
            <section
              className={
                viewMode === 'grid'
                  ? 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3'
                  : 'flex flex-col gap-2.5'
              }
            >
              {recurringList.map(renderSubscriptionItem)}
            </section>
          )}

          {/* Lifetime Purchases (Wallos authentic section) */}
          {lifetimeList.length > 0 && (
            <section className="space-y-3 pt-2">
              <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: 'var(--border-card)' }}>
                <h2 className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--text-muted)' }}>
                  Lifetime Purchases
                </h2>
                <span className="tabular-nums text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                  {formatMoney(analytics.lifetimeTotal, workspace.mainCurrency, workspace.currencies)} one-time
                </span>
              </div>
              <div
                className={
                  viewMode === 'grid'
                    ? 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3'
                    : 'flex flex-col gap-2.5'
                }
              >
                {lifetimeList.map(renderSubscriptionItem)}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};
