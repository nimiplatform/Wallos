import React, { useMemo, useState } from 'react';
import {
  BookOpenCheck,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import type { LedgerCardFeedback } from './SubscriptionsView';
import { formatMoney } from '@/lib/currency';
import {
  daysInMonth,
  describeFrequency,
  exportToIcs,
  formatFullDate,
  formatMonthHeading,
  getMonthRenewalEvents,
  parseIsoDate,
  toIsoDate,
} from '@/lib/schedule';
import type { Subscription, WallosWorkspace } from '@/lib/types';

interface CalendarViewProps {
  readonly workspace: WallosWorkspace;
  readonly todayIso: string;
  readonly onToggleWeekStart: () => void;
  readonly onEditSubscription: (sub: Subscription) => void;
  readonly onRecordInEzBookkeeping: (sub: Subscription, dateOverride?: string) => void;
  readonly ledgerFeedbackById: Readonly<Record<string, LedgerCardFeedback | undefined>>;
}

const WEEKDAYS_SUN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const WEEKDAYS_MON = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

export const CalendarView: React.FC<CalendarViewProps> = ({
  workspace,
  todayIso,
  onToggleWeekStart,
  onEditSubscription,
  onRecordInEzBookkeeping,
  ledgerFeedbackById,
}) => {
  const todayParsed = parseIsoDate(todayIso) ?? { year: 2026, month: 1, day: 1 };
  const [viewYear, setViewYear] = useState(todayParsed.year);
  const [viewMonth, setViewMonth] = useState(todayParsed.month);
  const [selectedIso, setSelectedIso] = useState<string | null>(todayIso);

  const monthSummary = useMemo(
    () =>
      getMonthRenewalEvents(
        workspace.subscriptions,
        viewYear,
        viewMonth,
        workspace.mainCurrency,
        workspace.currencies,
        todayIso,
      ),
    [workspace.subscriptions, viewYear, viewMonth, workspace.mainCurrency, workspace.currencies, todayIso],
  );

  const isCurrentMonth = viewYear === todayParsed.year && viewMonth === todayParsed.month;

  const calendarCells = useMemo(() => {
    const firstDow = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
    const leadingBlanks = workspace.weekStartsSunday ? firstDow : (firstDow + 6) % 7;
    const totalDays = daysInMonth(viewYear, viewMonth);
    const cells: Array<{ readonly iso: string | null; readonly day: number | null }> = [];
    for (let i = 0; i < leadingBlanks; i++) cells.push({ iso: null, day: null });
    for (let d = 1; d <= totalDays; d++) {
      cells.push({ iso: toIsoDate(viewYear, viewMonth, d), day: d });
    }
    while (cells.length % 7 !== 0) cells.push({ iso: null, day: null });
    return cells;
  }, [viewYear, viewMonth, workspace.weekStartsSunday]);

  const goPrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
    setSelectedIso(null);
  };

  const goNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
    setSelectedIso(null);
  };

  const goToday = () => {
    setViewYear(todayParsed.year);
    setViewMonth(todayParsed.month);
    setSelectedIso(todayIso);
  };

  const handleExportIcs = () => {
    const ics = exportToIcs(workspace.subscriptions, workspace.currencies);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wallos-renewals-${viewYear}-${String(viewMonth).padStart(2, '0')}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const selectedEvents = selectedIso ? monthSummary.eventsByDate[selectedIso] ?? [] : [];
  const weekdayLabels = workspace.weekStartsSunday ? WEEKDAYS_SUN : WEEKDAYS_MON;

  return (
    <div className="space-y-6" data-testid="wallos-calendar-view">
      {/* Calendar Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-extrabold tracking-tight" data-testid="wallos-calendar-heading">
            {formatMonthHeading(viewYear, viewMonth)}
          </h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="wallos-calendar-prev"
              onClick={goPrevMonth}
              className="wallos-btn-secondary inline-flex h-8 w-8 items-center justify-center rounded-lg"
              aria-label="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="wallos-calendar-next"
              onClick={goNextMonth}
              className="wallos-btn-secondary inline-flex h-8 w-8 items-center justify-center rounded-lg"
              aria-label="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            {!isCurrentMonth && (
              <button
                type="button"
                data-testid="wallos-calendar-today"
                onClick={goToday}
                className="wallos-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Today
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleWeekStart}
            className="wallos-btn-secondary rounded-lg px-3 py-1.5 text-xs font-semibold"
          >
            Week starts: {workspace.weekStartsSunday ? 'Sun' : 'Mon'}
          </button>
          <button
            type="button"
            data-testid="wallos-export-ics-btn"
            onClick={handleExportIcs}
            className="wallos-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
            title="Export active subscription renewals as an iCalendar (.ics) file"
          >
            <Download className="h-3.5 w-3.5 wallos-accent-text" />
            <span>Export .ics</span>
          </button>
        </div>
      </div>

      {/* Authentic Wallos Month Calendar Grid */}
      <div className="wallos-card overflow-hidden rounded-2xl">
        <div
          className="grid grid-cols-7 border-b text-center text-[11px] font-bold tracking-wider"
          style={{
            borderColor: 'var(--border-card)',
            backgroundColor: 'var(--bg-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          {weekdayLabels.map((label) => (
            <div key={label} className="py-2.5">
              {label}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7">
          {calendarCells.map((cell, index) => {
            if (!cell.iso || cell.day === null) {
              return (
                <div
                  key={`blank-${index}`}
                  className="min-h-[96px] border-b border-r p-2 sm:min-h-[112px]"
                  style={{
                    borderColor: 'var(--border-card)',
                    backgroundColor: 'var(--bg-subtle)',
                    opacity: 0.45,
                  }}
                />
              );
            }

            const events = monthSummary.eventsByDate[cell.iso] ?? [];
            const dayTotal = monthSummary.dailyTotals[cell.iso] ?? 0;
            const isToday = cell.iso === todayIso;
            const isSelected = cell.iso === selectedIso;

            return (
              <button
                key={cell.iso}
                type="button"
                data-testid="wallos-calendar-day"
                data-date={cell.iso}
                onClick={() => setSelectedIso(cell.iso)}
                className="flex min-h-[96px] flex-col justify-between border-b border-r p-2 text-left transition-colors sm:min-h-[112px]"
                style={{
                  borderColor: 'var(--border-card)',
                  backgroundColor: isSelected
                    ? 'rgba(var(--main-color-rgb), 0.07)'
                    : 'var(--bg-card)',
                }}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span
                    className={`tabular-nums inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                      isToday ? 'text-white' : ''
                    }`}
                    style={
                      isToday
                        ? { backgroundColor: 'var(--main-color)' }
                        : { color: 'var(--text-primary)' }
                    }
                  >
                    {cell.day}
                  </span>
                  {dayTotal > 0 && (
                    <span
                      className="tabular-nums truncate text-[10px] font-bold"
                      style={{ color: 'var(--main-color)' }}
                    >
                      {formatMoney(dayTotal, workspace.mainCurrency, workspace.currencies)}
                    </span>
                  )}
                </div>

                <div className="mt-1.5 flex w-full flex-col gap-1">
                  {events.slice(0, 3).map((ev) => (
                    <span
                      key={`${ev.subscription.id}-${ev.date}`}
                      className="truncate rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'rgba(var(--main-color-rgb), 0.13)',
                        color: 'var(--main-color)',
                      }}
                      title={`${ev.subscription.name}: ${formatMoney(ev.convertedPrice, workspace.mainCurrency, workspace.currencies)}`}
                    >
                      {ev.subscription.name}
                    </span>
                  ))}
                  {events.length > 3 && (
                    <span className="px-1 text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                      +{events.length - 3} more
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Day Renewal Inspector */}
      {selectedIso && (
        <section className="wallos-card rounded-2xl p-4" data-testid="wallos-calendar-day-detail">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarIcon className="h-4 w-4 wallos-accent-text" />
              <h3 className="text-sm font-bold">{formatFullDate(selectedIso)}</h3>
            </div>
            <span className="tabular-nums text-sm font-extrabold wallos-accent-text">
              {selectedEvents.length > 0
                ? `${formatMoney(monthSummary.dailyTotals[selectedIso] ?? 0, workspace.mainCurrency, workspace.currencies)} due`
                : 'No renewals scheduled'}
            </span>
          </div>

          {selectedEvents.length > 0 && (
            <div className="mt-3 divide-y" style={{ borderColor: 'var(--border-card)' }}>
              {selectedEvents.map((ev) => {
                const feedback = ledgerFeedbackById[ev.subscription.id];
                return (
                  <div
                    key={`${ev.subscription.id}-${ev.date}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                    style={{ borderColor: 'var(--border-card)' }}
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: ev.subscription.brandColor }}
                      />
                      <div>
                        <div className="text-sm font-bold">{ev.subscription.name}</div>
                        <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          {describeFrequency(ev.subscription.cycle, ev.subscription.frequency)}
                          {ev.subscription.currencyCode !== workspace.mainCurrency &&
                            ` · Billed ${formatMoney(ev.originalPrice, ev.subscription.currencyCode, workspace.currencies)}`}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="tabular-nums text-sm font-extrabold">
                        {formatMoney(ev.convertedPrice, workspace.mainCurrency, workspace.currencies)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRecordInEzBookkeeping(ev.subscription, ev.date)}
                        disabled={feedback?.state === 'sending'}
                        className="wallos-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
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
                        onClick={() => onEditSubscription(ev.subscription)}
                        className="wallos-btn-secondary rounded-lg p-1.5"
                        aria-label={`Edit ${ev.subscription.name}`}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Wallos Bottom Calendar Statistics */}
      <section className="space-y-3">
        <h3 className="text-base font-bold">Statistics</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-3xl font-extrabold wallos-accent-text">
              {monthSummary.renewalCount}
            </div>
            <div className="mt-1 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Renewals This Month
            </div>
          </div>
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-3xl font-extrabold wallos-accent-text" data-testid="wallos-calendar-month-total">
              {formatMoney(monthSummary.totalDueMonth, workspace.mainCurrency, workspace.currencies)}
            </div>
            <div className="mt-1 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Total Due ({formatMonthHeading(viewYear, viewMonth)})
            </div>
          </div>
          <div className="wallos-card rounded-2xl p-5 text-center">
            <div className="tabular-nums text-3xl font-extrabold wallos-accent-text">
              {formatMoney(monthSummary.remainingDueMonth, workspace.mainCurrency, workspace.currencies)}
            </div>
            <div className="mt-1 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Remaining Due From Today
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
