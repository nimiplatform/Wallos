import React from 'react';
import type { PaymentMethod } from '@/lib/types';

interface PaymentBadgeProps {
  readonly method: PaymentMethod | undefined;
}

const BADGE_STYLE: Record<
  PaymentMethod['kind'],
  { readonly short: string; readonly bg: string; readonly fg: string }
> = {
  visa: { short: 'VISA', bg: '#1A1F71', fg: '#FFFFFF' },
  mastercard: { short: 'MC', bg: '#EB001B', fg: '#FFFFFF' },
  amex: { short: 'AMEX', bg: '#006FCF', fg: '#FFFFFF' },
  paypal: { short: 'PayPal', bg: '#003087', fg: '#FFFFFF' },
  applepay: { short: 'Pay', bg: '#111827', fg: '#FFFFFF' },
  googlepay: { short: 'GPay', bg: '#2563EB', fg: '#FFFFFF' },
  bank: { short: 'BANK', bg: '#0F766E', fg: '#FFFFFF' },
  directdebit: { short: 'DD', bg: '#475569', fg: '#FFFFFF' },
  other: { short: 'CARD', bg: '#64748B', fg: '#FFFFFF' },
};

export const PaymentBadge: React.FC<PaymentBadgeProps> = ({ method }) => {
  const kind = method?.kind ?? 'other';
  const style = BADGE_STYLE[kind] ?? BADGE_STYLE.other;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium"
      style={{
        borderColor: 'var(--border-card)',
        backgroundColor: 'var(--bg-subtle)',
        color: 'var(--text-muted)',
      }}
      title={method?.name ?? 'Payment method'}
    >
      <span
        className="inline-flex items-center rounded px-1 py-[1px] text-[9px] font-bold tracking-wide"
        style={{ backgroundColor: style.bg, color: style.fg }}
      >
        {style.short}
      </span>
      <span className="max-w-[96px] truncate">{method?.name ?? 'Default'}</span>
    </span>
  );
};
