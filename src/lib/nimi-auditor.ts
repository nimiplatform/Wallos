import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk/app';
import { convertCurrency, formatMoney } from './currency';
import { describeFrequency, getPricePerMonth, getTodayIso, parseIsoDate } from './schedule';
import type { AuditRecommendation, BillingCycle, WallosWorkspace } from './types';

export interface ParsedSubscriptionDraft {
  readonly name: string;
  readonly price: number;
  readonly currencyCode: string;
  readonly cycle: BillingCycle;
  readonly frequency: number;
  readonly nextPayment: string;
  readonly categoryId: string;
  readonly payerId: string;
  readonly paymentMethodId: string;
  readonly autoRenew: boolean;
  readonly notes: string;
  readonly brandColor: string;
  readonly summary: string;
}

function extractJsonBlock(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidates: string[] = [];
  if (fenced?.[1]) {
    candidates.push(fenced[1].trim());
  }
  candidates.push(trimmed);

  // Also try extracting the outermost array or object if wrapped in prose
  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    candidates.push(trimmed.slice(firstArr, lastArr + 1));
  }
  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    candidates.push(trimmed.slice(firstObj, lastObj + 1));
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try next candidate
    }
  }
  return null;
}

/**
 * Builds grounded Wallos AI Subscription Auditor messages faithfully preserving
 * upstream Wallos's overlap, annual-savings, and unused-spend audit rules.
 */
export function buildAuditMessages(
  workspace: WallosWorkspace,
  focusNote = '',
): readonly NimiLocalAppTextMessage[] {
  const activeRecurring = workspace.subscriptions.filter(
    (s) => !s.inactive && s.cycle !== 'onetime',
  );
  const paused = workspace.subscriptions.filter((s) => s.inactive);

  const portfolio = activeRecurring.map((sub) => {
    const converted = convertCurrency(
      sub.price,
      sub.currencyCode,
      workspace.mainCurrency,
      workspace.currencies,
    );
    const monthly = getPricePerMonth(sub.cycle, sub.frequency, converted);
    const category =
      workspace.categories.find((c) => c.id === sub.categoryId)?.name ?? 'Other';
    const payer = workspace.members.find((m) => m.id === sub.payerId)?.name ?? 'Primary';
    const paymentMethod =
      workspace.paymentMethods.find((p) => p.id === sub.paymentMethodId)?.name ?? 'Default';

    return {
      name: sub.name,
      price: `${sub.price.toFixed(2)} ${sub.currencyCode}`,
      monthlyEquivalent: formatMoney(monthly, workspace.mainCurrency, workspace.currencies),
      frequency: describeFrequency(sub.cycle, sub.frequency),
      nextPayment: sub.nextPayment,
      category,
      payer,
      paymentMethod,
      autoRenew: sub.autoRenew,
      notes: sub.notes ?? '',
    };
  });

  const totalMonthly = activeRecurring.reduce((acc, sub) => {
    const converted = convertCurrency(
      sub.price,
      sub.currencyCode,
      workspace.mainCurrency,
      workspace.currencies,
    );
    return acc + getPricePerMonth(sub.cycle, sub.frequency, converted);
  }, 0);

  const systemPrompt = [
    'You are the Wallos AI Subscription Auditor, a sharp personal finance specialist who helps households trim recurring subscription costs without losing value.',
    'Analyze the user’s active subscriptions and return 3 to 6 concrete, grounded recommendations.',
    'Follow these rules:',
    '- Spot real feature overlaps (e.g., YouTube Premium includes YouTube Music so Spotify may overlap; iCloud+ and Google One duplicate cloud storage; multiple streaming services can be rotated).',
    '- Flag monthly subscriptions that typically offer 15%–25% discounts when switched to annual billing.',
    '- Highlight potentially unused or manual-renewal high-cost plans worth reviewing before the next billing date.',
    '- Only suggest family/group plan consolidation when 2+ different household members pay for similar services.',
    `- Express estimated savings in ${workspace.mainCurrency} (e.g., "${formatMoney(120, workspace.mainCurrency, workspace.currencies)}/yr" or "${formatMoney(10, workspace.mainCurrency, workspace.currencies)}/mo").`,
    'Output a brief 1-2 sentence overview followed by a ```json``` fenced block containing a JSON array of objects with keys:',
    '  - "title": string (concise recommendation headline)',
    '  - "kind": "overlap" | "annual-savings" | "unused" | "optimization"',
    '  - "description": string (specific reasoning naming exact services from the portfolio)',
    '  - "estimatedSavings": string (e.g., "$144/year" or "$12/month")',
    '  - "relatedSubscriptions": string[] (exact subscription names involved)',
  ].join('\n');

  const userLines = [
    `Main currency: ${workspace.mainCurrency}`,
    `Active recurring monthly total: ${formatMoney(totalMonthly, workspace.mainCurrency, workspace.currencies)} (${formatMoney(totalMonthly * 12, workspace.mainCurrency, workspace.currencies)}/year)`,
    workspace.monthlyBudget > 0
      ? `Monthly budget target: ${formatMoney(workspace.monthlyBudget, workspace.mainCurrency, workspace.currencies)}`
      : 'Monthly budget target: none set',
    `Paused subscriptions count: ${paused.length}`,
  ];
  if (focusNote.trim()) {
    userLines.push(`User focus request: ${focusNote.trim()}`);
  }
  userLines.push('', 'Active Subscriptions JSON:', JSON.stringify(portfolio, null, 2));

  return [
    { role: 'system', text: systemPrompt },
    { role: 'user', text: userLines.join('\n') },
  ];
}

const VALID_REC_KINDS = new Set<AuditRecommendation['kind']>([
  'overlap',
  'annual-savings',
  'unused',
  'optimization',
]);

export function parseAuditRecommendations(rawText: string): readonly AuditRecommendation[] {
  const parsed = extractJsonBlock(rawText);
  if (!parsed) return [];

  const list = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' &&
        parsed !== null &&
        Array.isArray((parsed as { recommendations?: unknown }).recommendations)
      ? ((parsed as { recommendations: unknown[] }).recommendations)
      : [];

  const results: AuditRecommendation[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const description = typeof obj.description === 'string' ? obj.description.trim() : '';
    if (!title || !description) continue;

    const rawKind = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : 'optimization';
    const kind: AuditRecommendation['kind'] = VALID_REC_KINDS.has(
      rawKind as AuditRecommendation['kind'],
    )
      ? (rawKind as AuditRecommendation['kind'])
      : /overlap|duplicat/i.test(`${title} ${description}`)
        ? 'overlap'
        : /annual|yearly/i.test(`${title} ${description}`)
          ? 'annual-savings'
          : /unused|cancel|pause/i.test(`${title} ${description}`)
            ? 'unused'
            : 'optimization';

    const savingsRaw = obj.estimatedSavings ?? obj.savings ?? '';
    const estimatedSavings = typeof savingsRaw === 'string' ? savingsRaw.trim() : '';

    const relatedRaw = Array.isArray(obj.relatedSubscriptions)
      ? obj.relatedSubscriptions
      : Array.isArray(obj.subscriptions)
        ? obj.subscriptions
        : [];
    const relatedSubscriptions = relatedRaw
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .map((s) => s.trim());

    results.push({
      id: `rec-${i + 1}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`,
      title,
      kind,
      description,
      estimatedSavings,
      relatedSubscriptions,
    });
  }

  return results;
}

/**
 * Builds messages to parse a natural-language subscription description into a
 * structured Wallos subscription draft ready to save in 1 click.
 */
export function buildSubscriptionParseMessages(
  workspace: WallosWorkspace,
  naturalText: string,
  todayIso: string = getTodayIso(),
): readonly NimiLocalAppTextMessage[] {
  const categoryList = workspace.categories.map((c) => c.name).join(', ');
  const memberList = workspace.members.map((m) => m.name).join(', ');
  const paymentList = workspace.paymentMethods.map((p) => p.name).join(', ');
  const currencyList = workspace.currencies.map((c) => c.code).join(', ');

  const systemPrompt = [
    'You are the Wallos Subscription Quick-Add parser. Extract a single structured recurring subscription or lifetime purchase from the user’s natural-language description.',
    `Today is ${todayIso}. Main currency is ${workspace.mainCurrency}.`,
    `Available categories: ${categoryList}`,
    `Available household members: ${memberList}`,
    `Available payment methods: ${paymentList}`,
    `Available currencies: ${currencyList}`,
    'Return a short 1-sentence confirmation followed by a ```json``` fenced block with keys:',
    '  - "name": string (service name)',
    '  - "price": number (positive billing amount in its original currency)',
    '  - "currencyCode": string (3-letter ISO code, default main currency)',
    '  - "cycle": "daily" | "weekly" | "monthly" | "yearly" | "onetime"',
    '  - "frequency": integer >= 1 (use cycle="monthly", frequency=3 for quarterly)',
    '  - "nextPayment": string ("YYYY-MM-DD", infer upcoming date from today if only day-of-month is mentioned)',
    '  - "category": string (closest match from available categories)',
    '  - "payer": string (closest match from available household members)',
    '  - "paymentMethod": string (closest match from available payment methods)',
    '  - "autoRenew": boolean (default true unless manual renewal mentioned)',
    '  - "notes": string (any extra plan details)',
  ].join('\n');

  return [
    { role: 'system', text: systemPrompt },
    { role: 'user', text: naturalText.trim() },
  ];
}

function matchByName<T extends { readonly id: string; readonly name: string }>(
  items: readonly T[],
  query: unknown,
  fallbackId: string,
): string {
  if (typeof query !== 'string' || !query.trim()) return fallbackId;
  const q = query.trim().toLowerCase();
  const exact = items.find((item) => item.name.toLowerCase() === q);
  if (exact) return exact.id;
  const partial = items.find(
    (item) => item.name.toLowerCase().includes(q) || q.includes(item.name.toLowerCase()),
  );
  return partial?.id ?? fallbackId;
}

const VALID_CYCLES = new Set<BillingCycle>(['daily', 'weekly', 'monthly', 'yearly', 'onetime']);

export function parseSubscriptionDraftFromAi(
  rawText: string,
  workspace: WallosWorkspace,
  todayIso: string = getTodayIso(),
): ParsedSubscriptionDraft | null {
  const parsed = extractJsonBlock(rawText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;

  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const price = Number(obj.price);
  if (!name || !Number.isFinite(price) || price <= 0) return null;

  let rawCycle = typeof obj.cycle === 'string' ? obj.cycle.trim().toLowerCase() : 'monthly';
  let frequency = Math.max(1, Math.min(365, Math.floor(Number(obj.frequency) || 1)));
  if (rawCycle === 'quarterly') {
    rawCycle = 'monthly';
    frequency = 3;
  } else if (rawCycle === 'semi-annual' || rawCycle === 'semiannual') {
    rawCycle = 'monthly';
    frequency = 6;
  } else if (rawCycle === 'annual' || rawCycle === 'annually') {
    rawCycle = 'yearly';
  } else if (rawCycle === 'lifetime' || rawCycle === 'one-time') {
    rawCycle = 'onetime';
  }
  const cycle: BillingCycle = VALID_CYCLES.has(rawCycle as BillingCycle)
    ? (rawCycle as BillingCycle)
    : 'monthly';

  const rawCurrency =
    typeof obj.currencyCode === 'string' && obj.currencyCode.trim()
      ? obj.currencyCode.trim().toUpperCase().slice(0, 8)
      : typeof obj.currency === 'string' && obj.currency.trim()
        ? obj.currency.trim().toUpperCase().slice(0, 8)
        : workspace.mainCurrency;

  const rawNext = typeof obj.nextPayment === 'string' ? obj.nextPayment.trim() : '';
  const nextPayment = parseIsoDate(rawNext) ? rawNext : todayIso;

  const categoryId = matchByName(
    workspace.categories,
    obj.category ?? obj.categoryName,
    workspace.categories.find((c) => c.id === 'cat-other')?.id ??
      workspace.categories[0]?.id ??
      'cat-other',
  );
  const payerId = matchByName(
    workspace.members,
    obj.payer ?? obj.member,
    workspace.members[0]?.id ?? 'mem-alex',
  );
  const paymentMethodId = matchByName(
    workspace.paymentMethods,
    obj.paymentMethod ?? obj.payment,
    workspace.paymentMethods[0]?.id ?? 'pay-visa',
  );

  const matchedCat = workspace.categories.find((c) => c.id === categoryId);
  const autoRenew = obj.autoRenew === false ? false : cycle !== 'onetime';
  const notes = typeof obj.notes === 'string' ? obj.notes.trim() : '';

  return {
    name,
    price: Math.round(price * 100) / 100,
    currencyCode: rawCurrency,
    cycle,
    frequency,
    nextPayment,
    categoryId,
    payerId,
    paymentMethodId,
    autoRenew,
    notes,
    brandColor: matchedCat?.color ?? '#F45A40',
    summary: `${name} · ${formatMoney(price, rawCurrency, workspace.currencies)} (${describeFrequency(cycle, frequency)})`,
  };
}
