import { convertCurrency } from './currency';
import { describeFrequency, getPricePerMonth } from './schedule';
import { createStarterWorkspace } from './starter-data';
import type { BillingCycle, Subscription, WallosWorkspace } from './types';

export const WALLOS_STORAGE_KEY = 'wallos.nimi.workspace.v1';

const VALID_CYCLES = new Set<BillingCycle>(['daily', 'weekly', 'monthly', 'yearly', 'onetime']);

function sanitizeSubscription(raw: unknown, fallback: WallosWorkspace): Subscription | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const price = Number(obj.price);
  const nextPayment = typeof obj.nextPayment === 'string' ? obj.nextPayment.trim() : '';
  if (!name || !Number.isFinite(price) || price < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(nextPayment)) {
    return null;
  }
  const cycle = VALID_CYCLES.has(obj.cycle as BillingCycle)
    ? (obj.cycle as BillingCycle)
    : 'monthly';
  const frequency = Math.max(1, Math.min(365, Math.floor(Number(obj.frequency) || 1)));
  const currencyCode =
    typeof obj.currencyCode === 'string' && obj.currencyCode.trim()
      ? obj.currencyCode.trim().toUpperCase().slice(0, 8)
      : fallback.mainCurrency;

  return {
    id:
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : `sub-${Math.random().toString(36).slice(2, 10)}`,
    name,
    price,
    currencyCode,
    cycle,
    frequency,
    nextPayment,
    startDate:
      typeof obj.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.startDate)
        ? obj.startDate
        : undefined,
    anchorDay:
      typeof obj.anchorDay === 'number' && obj.anchorDay >= 1 && obj.anchorDay <= 31
        ? Math.floor(obj.anchorDay)
        : Number(nextPayment.slice(8, 10)),
    categoryId:
      typeof obj.categoryId === 'string' && obj.categoryId
        ? obj.categoryId
        : fallback.categories[0]?.id ?? 'cat-other',
    payerId:
      typeof obj.payerId === 'string' && obj.payerId
        ? obj.payerId
        : fallback.members[0]?.id ?? 'mem-alex',
    paymentMethodId:
      typeof obj.paymentMethodId === 'string' && obj.paymentMethodId
        ? obj.paymentMethodId
        : fallback.paymentMethods[0]?.id ?? 'pay-visa',
    autoRenew: obj.autoRenew !== false,
    inactive: Boolean(obj.inactive),
    url: typeof obj.url === 'string' && obj.url.trim() ? obj.url.trim() : undefined,
    notes: typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes.trim() : undefined,
    brandColor:
      typeof obj.brandColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(obj.brandColor)
        ? obj.brandColor
        : '#F45A40',
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
  };
}

export function hydrateWorkspace(raw: unknown, todayIso?: string): WallosWorkspace {
  const starter = createStarterWorkspace(todayIso);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return starter;
  const obj = raw as Record<string, unknown>;

  const currencies =
    Array.isArray(obj.currencies) && obj.currencies.length > 0
      ? obj.currencies.filter(
          (c): c is WallosWorkspace['currencies'][number] =>
            Boolean(c && typeof c === 'object' && typeof (c as { code?: unknown }).code === 'string'),
        )
      : starter.currencies;

  const categories =
    Array.isArray(obj.categories) && obj.categories.length > 0
      ? obj.categories.filter(
          (c): c is WallosWorkspace['categories'][number] =>
            Boolean(c && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string'),
        )
      : starter.categories;

  const members =
    Array.isArray(obj.members) && obj.members.length > 0
      ? obj.members.filter(
          (m): m is WallosWorkspace['members'][number] =>
            Boolean(m && typeof m === 'object' && typeof (m as { id?: unknown }).id === 'string'),
        )
      : starter.members;

  const paymentMethods =
    Array.isArray(obj.paymentMethods) && obj.paymentMethods.length > 0
      ? obj.paymentMethods.filter(
          (p): p is WallosWorkspace['paymentMethods'][number] =>
            Boolean(p && typeof p === 'object' && typeof (p as { id?: unknown }).id === 'string'),
        )
      : starter.paymentMethods;

  const base: WallosWorkspace = {
    ...starter,
    mainCurrency:
      typeof obj.mainCurrency === 'string' && obj.mainCurrency.trim()
        ? obj.mainCurrency.trim().toUpperCase()
        : starter.mainCurrency,
    monthlyBudget:
      typeof obj.monthlyBudget === 'number' && Number.isFinite(obj.monthlyBudget) && obj.monthlyBudget >= 0
        ? obj.monthlyBudget
        : starter.monthlyBudget,
    showMonthlyEquivalent:
      typeof obj.showMonthlyEquivalent === 'boolean'
        ? obj.showMonthlyEquivalent
        : starter.showMonthlyEquivalent,
    showOriginalPrice:
      typeof obj.showOriginalPrice === 'boolean'
        ? obj.showOriginalPrice
        : starter.showOriginalPrice,
    disabledToBottom:
      typeof obj.disabledToBottom === 'boolean'
        ? obj.disabledToBottom
        : starter.disabledToBottom,
    weekStartsSunday:
      typeof obj.weekStartsSunday === 'boolean'
        ? obj.weekStartsSunday
        : starter.weekStartsSunday,
    accentTheme:
      obj.accentTheme === 'coral' ||
      obj.accentTheme === 'blue' ||
      obj.accentTheme === 'green' ||
      obj.accentTheme === 'purple' ||
      obj.accentTheme === 'yellow'
        ? obj.accentTheme
        : starter.accentTheme,
    appearance:
      obj.appearance === 'system' || obj.appearance === 'light' || obj.appearance === 'dark'
        ? obj.appearance
        : starter.appearance,
    currencies,
    categories,
    members,
    paymentMethods,
    subscriptions: starter.subscriptions,
    savedAuditRecommendations: Array.isArray(obj.savedAuditRecommendations)
      ? obj.savedAuditRecommendations
      : [],
  };

  if (Array.isArray(obj.subscriptions)) {
    const cleaned = obj.subscriptions
      .map((item) => sanitizeSubscription(item, base))
      .filter((item): item is Subscription => item !== null);
    return { ...base, subscriptions: cleaned };
  }

  return base;
}

export function loadWorkspaceFromStorage(todayIso?: string): WallosWorkspace {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createStarterWorkspace(todayIso);
  }
  try {
    const raw = window.localStorage.getItem(WALLOS_STORAGE_KEY);
    if (!raw) return createStarterWorkspace(todayIso);
    const parsed: unknown = JSON.parse(raw);
    return hydrateWorkspace(parsed, todayIso);
  } catch {
    return createStarterWorkspace(todayIso);
  }
}

export function saveWorkspaceToStorage(workspace: WallosWorkspace): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(WALLOS_STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore storage quota errors gracefully.
  }
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function exportSubscriptionsCsv(workspace: WallosWorkspace): string {
  const header = [
    'Name',
    'Price',
    'Currency',
    `Monthly (${workspace.mainCurrency})`,
    'Cycle',
    'Next Payment',
    'Category',
    'Member',
    'Payment Method',
    'Auto Renew',
    'Status',
    'Notes',
  ];

  const rows = workspace.subscriptions.map((sub) => {
    const converted = convertCurrency(
      sub.price,
      sub.currencyCode,
      workspace.mainCurrency,
      workspace.currencies,
    );
    const monthly = getPricePerMonth(sub.cycle, sub.frequency, converted);
    const cat = workspace.categories.find((c) => c.id === sub.categoryId)?.name ?? 'Other';
    const member = workspace.members.find((m) => m.id === sub.payerId)?.name ?? '';
    const pay = workspace.paymentMethods.find((p) => p.id === sub.paymentMethodId)?.name ?? '';

    return [
      sub.name,
      sub.price.toFixed(2),
      sub.currencyCode,
      monthly.toFixed(2),
      describeFrequency(sub.cycle, sub.frequency),
      sub.nextPayment,
      cat,
      member,
      pay,
      sub.autoRenew ? 'Yes' : 'No',
      sub.inactive ? 'Inactive' : 'Active',
      sub.notes ?? '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [header.join(','), ...rows].join('\n');
}

export function parseWorkspaceBackupJson(jsonText: string): WallosWorkspace | null {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (!Array.isArray((parsed as { subscriptions?: unknown }).subscriptions)) return null;
    return hydrateWorkspace(parsed);
  } catch {
    return null;
  }
}
