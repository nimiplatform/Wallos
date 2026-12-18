import type { CurrencyConfig } from './types';

export const DEFAULT_CURRENCIES: readonly CurrencyConfig[] = [
  { code: 'USD', name: 'US Dollar', symbol: '$', rateToUsd: 1 },
  { code: 'EUR', name: 'Euro', symbol: '€', rateToUsd: 0.92 },
  { code: 'GBP', name: 'British Pound', symbol: '£', rateToUsd: 0.79 },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥', rateToUsd: 152, zeroDecimal: true },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'C$', rateToUsd: 1.38 },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', rateToUsd: 1.53 },
  { code: 'CHF', name: 'Swiss Franc', symbol: 'Fr', rateToUsd: 0.88 },
  { code: 'CNY', name: 'Chinese Yuan', symbol: '¥', rateToUsd: 7.24 },
  { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$', rateToUsd: 1.34 },
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', rateToUsd: 84.1 },
  { code: 'KRW', name: 'South Korean Won', symbol: '₩', rateToUsd: 1380, zeroDecimal: true },
  { code: 'BRL', name: 'Brazilian Real', symbol: 'R$', rateToUsd: 5.72 },
  { code: 'SEK', name: 'Swedish Krona', symbol: 'kr', rateToUsd: 10.65 },
];

export function findCurrency(
  code: string,
  currencies: readonly CurrencyConfig[] = DEFAULT_CURRENCIES,
): CurrencyConfig {
  const normalized = code.trim().toUpperCase();
  return (
    currencies.find((c) => c.code === normalized) ??
    DEFAULT_CURRENCIES.find((c) => c.code === normalized) ?? {
      code: normalized || 'USD',
      name: normalized || 'US Dollar',
      symbol: normalized || '$',
      rateToUsd: 1,
    }
  );
}

/**
 * Converts an amount from `fromCode` into `toCode` using the workspace's
 * USD-anchored exchange rate table.
 */
export function convertCurrency(
  amount: number,
  fromCode: string,
  toCode: string,
  currencies: readonly CurrencyConfig[] = DEFAULT_CURRENCIES,
): number {
  if (!Number.isFinite(amount)) return 0;
  const src = fromCode.trim().toUpperCase();
  const dst = toCode.trim().toUpperCase();
  if (src === dst) return amount;

  const fromCurr = findCurrency(src, currencies);
  const toCurr = findCurrency(dst, currencies);
  const fromRate = fromCurr.rateToUsd > 0 ? fromCurr.rateToUsd : 1;
  const toRate = toCurr.rateToUsd > 0 ? toCurr.rateToUsd : 1;

  return (amount / fromRate) * toRate;
}

export function formatMoney(
  amount: number,
  currencyCode: string,
  currencies: readonly CurrencyConfig[] = DEFAULT_CURRENCIES,
): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const curr = findCurrency(currencyCode, currencies);
  const digits = curr.zeroDecimal ? 0 : 2;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: curr.code,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(safe);
  } catch {
    return `${curr.symbol}${safe.toFixed(digits)}`;
  }
}

export function roundMoney(amount: number, zeroDecimal = false): number {
  if (!Number.isFinite(amount)) return 0;
  if (zeroDecimal) return Math.round(amount);
  return Math.round(amount * 100) / 100;
}
