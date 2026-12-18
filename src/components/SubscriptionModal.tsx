import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { convertCurrency, formatMoney } from '@/lib/currency';
import { describeFrequency, getPricePerMonth, getTodayIso, parseIsoDate } from '@/lib/schedule';
import type { BillingCycle, Subscription, WallosWorkspace } from '@/lib/types';

export interface SubscriptionFormValues {
  readonly id?: string;
  readonly name: string;
  readonly price: number;
  readonly currencyCode: string;
  readonly cycle: BillingCycle;
  readonly frequency: number;
  readonly nextPayment: string;
  readonly startDate?: string;
  readonly categoryId: string;
  readonly payerId: string;
  readonly paymentMethodId: string;
  readonly autoRenew: boolean;
  readonly inactive: boolean;
  readonly url?: string;
  readonly notes?: string;
  readonly brandColor: string;
}

interface SubscriptionModalProps {
  readonly open: boolean;
  readonly workspace: WallosWorkspace;
  readonly initial: Partial<SubscriptionFormValues> | null;
  readonly onClose: () => void;
  readonly onSave: (values: SubscriptionFormValues) => void;
}

const BRAND_SWATCHES = [
  '#F45A40',
  '#2563EB',
  '#E50914',
  '#1DB954',
  '#7C3AED',
  '#0D9488',
  '#F38020',
  '#0A84FF',
  '#EC4899',
  '#1F2937',
];

export const SubscriptionModal: React.FC<SubscriptionModalProps> = ({
  open,
  workspace,
  initial,
  onClose,
  onSave,
}) => {
  const defaultCategoryId = workspace.categories[0]?.id ?? 'cat-other';
  const defaultMemberId = workspace.members[0]?.id ?? 'mem-alex';
  const defaultPaymentId = workspace.paymentMethods[0]?.id ?? 'pay-visa';
  const today = getTodayIso();

  const [name, setName] = useState('');
  const [priceText, setPriceText] = useState('');
  const [currencyCode, setCurrencyCode] = useState(workspace.mainCurrency);
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [frequency, setFrequency] = useState('1');
  const [nextPayment, setNextPayment] = useState(today);
  const [startDate, setStartDate] = useState('');
  const [categoryId, setCategoryId] = useState(defaultCategoryId);
  const [payerId, setPayerId] = useState(defaultMemberId);
  const [paymentMethodId, setPaymentMethodId] = useState(defaultPaymentId);
  const [autoRenew, setAutoRenew] = useState(true);
  const [inactive, setInactive] = useState(false);
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [brandColor, setBrandColor] = useState('#F45A40');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? '');
    setPriceText(initial?.price !== undefined ? String(initial.price) : '');
    setCurrencyCode(initial?.currencyCode ?? workspace.mainCurrency);
    setCycle(initial?.cycle ?? 'monthly');
    setFrequency(String(initial?.frequency ?? 1));
    setNextPayment(initial?.nextPayment ?? today);
    setStartDate(initial?.startDate ?? '');
    setCategoryId(initial?.categoryId ?? defaultCategoryId);
    setPayerId(initial?.payerId ?? defaultMemberId);
    setPaymentMethodId(initial?.paymentMethodId ?? defaultPaymentId);
    setAutoRenew(initial?.autoRenew ?? true);
    setInactive(initial?.inactive ?? false);
    setUrl(initial?.url ?? '');
    setNotes(initial?.notes ?? '');
    setBrandColor(initial?.brandColor ?? '#F45A40');
    setError(null);
  }, [open, initial, workspace.mainCurrency, defaultCategoryId, defaultMemberId, defaultPaymentId, today]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const parsedPrice = Number(priceText);
  const parsedFreq = Math.max(1, Math.floor(Number(frequency) || 1));
  const convertedPreview =
    Number.isFinite(parsedPrice) && parsedPrice > 0
      ? convertCurrency(parsedPrice, currencyCode, workspace.mainCurrency, workspace.currencies)
      : 0;
  const monthlyPreview = getPricePerMonth(cycle, parsedFreq, convertedPreview);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Please enter a subscription name.');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setError('Please enter a valid positive price.');
      return;
    }
    if (!parseIsoDate(nextPayment)) {
      setError('Please choose a valid next payment date (YYYY-MM-DD).');
      return;
    }

    onSave({
      id: initial?.id,
      name: trimmedName,
      price: Math.round(parsedPrice * 100) / 100,
      currencyCode,
      cycle,
      frequency: cycle === 'onetime' ? 1 : parsedFreq,
      nextPayment,
      startDate: startDate && parseIsoDate(startDate) ? startDate : undefined,
      categoryId,
      payerId,
      paymentMethodId,
      autoRenew: cycle === 'onetime' ? false : autoRenew,
      inactive,
      url: url.trim() || undefined,
      notes: notes.trim() || undefined,
      brandColor,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallos-sub-modal-title"
      data-testid="wallos-subscription-modal"
    >
      <div className="wallos-card max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl p-6">
        <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--border-card)' }}>
          <h2 id="wallos-sub-modal-title" className="text-lg font-extrabold">
            {initial?.id ? 'Edit Subscription' : 'New Subscription'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
            style={{ color: 'var(--text-muted)' }}
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400">
              {error}
            </div>
          )}

          {/* Name + Color */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-name">
                Subscription Name
              </label>
              <input
                id="wallos-sub-name"
                data-testid="wallos-sub-name-input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Spotify Premium, GitHub Pro"
                className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
                required
              />
            </div>
            <div>
              <span className="mb-1 block text-xs font-semibold">Badge Color</span>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {BRAND_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => setBrandColor(swatch)}
                    className="h-5 w-5 rounded-full transition-transform hover:scale-110"
                    style={{
                      backgroundColor: swatch,
                      boxShadow:
                        brandColor === swatch ? '0 0 0 2px var(--bg-card), 0 0 0 4px ' + swatch : undefined,
                    }}
                    aria-label={`Select color ${swatch}`}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Price + Currency */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-price">
                Price
              </label>
              <input
                id="wallos-sub-price"
                data-testid="wallos-sub-price-input"
                type="number"
                step="0.01"
                min="0.01"
                value={priceText}
                onChange={(e) => setPriceText(e.target.value)}
                placeholder="14.99"
                className="wallos-input tabular-nums w-full rounded-xl px-3 py-2 text-sm"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-currency">
                Currency
              </label>
              <select
                id="wallos-sub-currency"
                data-testid="wallos-sub-currency-select"
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
              >
                {workspace.currencies.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {c.name} ({c.symbol})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Billing Cycle + Frequency + Next Payment */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-cycle">
                Billing Cycle
              </label>
              <select
                id="wallos-sub-cycle"
                data-testid="wallos-sub-cycle-select"
                value={cycle}
                onChange={(e) => setCycle(e.target.value as BillingCycle)}
                className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
              >
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
                <option value="weekly">Weekly</option>
                <option value="daily">Daily</option>
                <option value="onetime">One-time / Lifetime</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-freq">
                Every (Interval)
              </label>
              <input
                id="wallos-sub-freq"
                data-testid="wallos-sub-frequency-input"
                type="number"
                min="1"
                max="365"
                value={frequency}
                disabled={cycle === 'onetime'}
                onChange={(e) => setFrequency(e.target.value)}
                className="wallos-input tabular-nums w-full rounded-xl px-3 py-2 text-sm disabled:opacity-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-next">
                {cycle === 'onetime' ? 'Purchase Date' : 'Next Payment'}
              </label>
              <input
                id="wallos-sub-next"
                data-testid="wallos-sub-next-payment-input"
                type="date"
                value={nextPayment}
                onChange={(e) => setNextPayment(e.target.value)}
                className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
                required
              />
            </div>
          </div>

          {/* Live normalized preview */}
          {convertedPreview > 0 && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
            >
              <span>
                Schedule: <strong style={{ color: 'var(--text-primary)' }}>{describeFrequency(cycle, parsedFreq)}</strong>
              </span>
              {cycle !== 'onetime' && (
                <span className="tabular-nums">
                  Normalized:{' '}
                  <strong className="wallos-accent-text">
                    {formatMoney(monthlyPreview, workspace.mainCurrency, workspace.currencies)}/mo
                  </strong>{' '}
                  ({formatMoney(monthlyPreview * 12, workspace.mainCurrency, workspace.currencies)}/yr)
                </span>
              )}
            </div>
          )}

          {/* Category + Payer + Payment Method */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-category">
                Category
              </label>
              <select
                id="wallos-sub-category"
                data-testid="wallos-sub-category-select"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
              >
                {workspace.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-member">
                Paid By
              </label>
              <select
                id="wallos-sub-member"
                data-testid="wallos-sub-member-select"
                value={payerId}
                onChange={(e) => setPayerId(e.target.value)}
                className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
              >
                {workspace.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-payment">
                Payment Method
              </label>
              <select
                id="wallos-sub-payment"
                data-testid="wallos-sub-payment-select"
                value={paymentMethodId}
                onChange={(e) => setPaymentMethodId(e.target.value)}
                className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
              >
                {workspace.paymentMethods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Start date + URL */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-start">
                Start Date (optional)
              </label>
              <input
                id="wallos-sub-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-url">
                Website URL (optional)
              </label>
              <input
                id="wallos-sub-url"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://service.example"
                className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-sub-notes">
              Notes
            </label>
            <textarea
              id="wallos-sub-notes"
              data-testid="wallos-sub-notes-input"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Plan tier, renewal terms, cancellation reminders..."
              className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
            />
          </div>

          {/* Toggles */}
          <div className="flex flex-wrap items-center gap-6 pt-1">
            {cycle !== 'onetime' && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={autoRenew}
                  onChange={(e) => setAutoRenew(e.target.checked)}
                  className="h-4 w-4 accent-[var(--main-color)]"
                />
                <span>Auto-renews automatically</span>
              </label>
            )}
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                data-testid="wallos-sub-inactive-checkbox"
                checked={inactive}
                onChange={(e) => setInactive(e.target.checked)}
                className="h-4 w-4 accent-[var(--main-color)]"
              />
              <span>Mark as Inactive / Paused</span>
            </label>
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-2 border-t pt-4" style={{ borderColor: 'var(--border-card)' }}>
            <button
              type="button"
              onClick={onClose}
              className="wallos-btn-secondary rounded-xl px-4 py-2 text-sm font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="wallos-sub-save-btn"
              className="wallos-btn-primary rounded-xl px-5 py-2 text-sm font-bold"
            >
              {initial?.id ? 'Save Changes' : 'Add Subscription'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
