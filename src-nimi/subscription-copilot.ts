import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeBlockedResult,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
} from '@nimiplatform/app-shell';
import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk';

export const AUDITOR_SLOT_ID = 'auditor';
export const EZBOOKKEEPING_LEDGER_INTEGRATION_ID =
  'io.github.nimiplatform.ezbookkeeping.ledger.v1';
export const EZBOOKKEEPING_RECORD_OPERATION = 'ledger.record_transaction';

export interface WallosCurrencyView {
  readonly id: number;
  readonly code: string;
  readonly symbol: string;
  readonly rate: number;
}

export interface WallosSubscriptionView {
  readonly id: number;
  readonly name: string;
  readonly price: number;
  readonly priceInMainCurrency: number;
  readonly monthlyEquivalent: number;
  readonly currencyId: number;
  readonly currencyCode: string;
  readonly currencySymbol: string;
  readonly cycle: number;
  readonly cycleName: string;
  readonly frequency: number;
  readonly nextPayment: string;
  readonly startDate: string;
  readonly autoRenew: boolean;
  readonly inactive: boolean;
  readonly cancellationDate: string;
  readonly categoryName: string;
  readonly paymentMethodName: string;
  readonly payerName: string;
  readonly notes: string;
  readonly url: string;
}

export interface WallosLiveSnapshot {
  readonly mainCurrency: WallosCurrencyView;
  readonly monthlyBudget: number;
  readonly activeCount: number;
  readonly inactiveCount: number;
  readonly monthlyTotal: number;
  readonly yearlyTotal: number;
  readonly subscriptions: readonly WallosSubscriptionView[];
}

export type SubscriptionAuditRunResult =
  | {
      readonly status: 'completed';
      readonly text: string;
    }
  | {
      readonly status: 'canceled';
      readonly text: string;
    }
  | {
      readonly status: 'connection-required';
      readonly blocked: NimiRequireRuntimeBlockedResult;
    }
  | {
      readonly status: 'failed';
      readonly message: string;
      readonly text: string;
    };

export interface RecordedLedgerEntry {
  readonly ok: true;
  readonly recordedAt: string;
  readonly type: 'expense' | 'income';
  readonly amount: number;
  readonly currency: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly categoryName: string;
  readonly comment: string;
}

export interface EzBookkeepingTargetSummary {
  readonly targetRef: string;
  readonly displayName: string;
  readonly available: boolean;
  readonly canRecord: boolean;
}

export type RecordSubscriptionToLedgerOutcome =
  | { readonly status: 'completed'; readonly targetRef: string; readonly entry: RecordedLedgerEntry }
  | { readonly status: 'connection-required' }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string }
  | { readonly status: 'failed'; readonly message: string };

export interface EzBookkeepingCatalogEntry {
  readonly targetRef: string;
  readonly integrationId: string;
  readonly displayName?: string;
  readonly available: boolean;
  readonly permittedOperations: readonly string[];
  readonly operations?: ReadonlyArray<{ readonly name: string }>;
}

export interface RecordSubscriptionToLedgerInput {
  readonly subscription: Pick<
    WallosSubscriptionView,
    'name' | 'price' | 'currencyCode' | 'cycle' | 'frequency' | 'nextPayment'
  >;
  readonly date?: string;
  readonly accountId?: string;
  readonly preferredTargetRef?: string;
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function describeFrequency(cycle: number, frequency: number): string {
  const freq = Math.max(1, Math.trunc(frequency || 1));
  switch (cycle) {
    case 1:
      return freq === 1 ? 'Daily' : `Every ${freq} days`;
    case 2:
      return freq === 1 ? 'Weekly' : `Every ${freq} weeks`;
    case 3:
      return freq === 1 ? 'Monthly' : `Every ${freq} months`;
    case 4:
      return freq === 1 ? 'Yearly' : `Every ${freq} years`;
    case 5:
      return 'One-time';
    default:
      return freq === 1 ? 'Monthly' : `Every ${freq} cycles`;
  }
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function mapRawSubscriptions(raw: unknown): WallosSubscriptionView[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: WallosSubscriptionView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = Math.trunc(toFiniteNumber(rec.id, 0));
    if (!Number.isSafeInteger(id) || id < 1) continue;
    out.push({
      id,
      name: typeof rec.name === 'string' ? rec.name.trim() : `Subscription #${id}`,
      price: toFiniteNumber(rec.price, 0),
      priceInMainCurrency: toFiniteNumber(rec.price_in_main_currency, toFiniteNumber(rec.price, 0)),
      monthlyEquivalent: toFiniteNumber(rec.monthly_equivalent, 0),
      currencyId: Math.trunc(toFiniteNumber(rec.currency_id, 0)),
      currencyCode: typeof rec.currency_code === 'string' && rec.currency_code.trim()
        ? rec.currency_code.trim().toUpperCase()
        : 'USD',
      currencySymbol: typeof rec.currency_symbol === 'string' && rec.currency_symbol
        ? rec.currency_symbol
        : '$',
      cycle: Math.trunc(toFiniteNumber(rec.cycle, 3)),
      cycleName: typeof rec.cycle_name === 'string' && rec.cycle_name ? rec.cycle_name : 'Monthly',
      frequency: Math.max(1, Math.trunc(toFiniteNumber(rec.frequency, 1))),
      nextPayment: typeof rec.next_payment === 'string' ? rec.next_payment.trim() : '',
      startDate: typeof rec.start_date === 'string' ? rec.start_date.trim() : '',
      autoRenew: Boolean(rec.auto_renew),
      inactive: Boolean(rec.inactive),
      cancellationDate: typeof rec.cancellation_date === 'string' ? rec.cancellation_date.trim() : '',
      categoryName: typeof rec.category_name === 'string' && rec.category_name ? rec.category_name : 'No category',
      paymentMethodName: typeof rec.payment_method_name === 'string' && rec.payment_method_name
        ? rec.payment_method_name
        : 'Unknown',
      payerName: typeof rec.payer_name === 'string' ? rec.payer_name : '',
      notes: typeof rec.notes === 'string' ? rec.notes : '',
      url: typeof rec.url === 'string' ? rec.url : '',
    });
  }
  return out;
}

export async function fetchLiveWallosSnapshot(
  fetchImpl: typeof fetch = fetch,
): Promise<WallosLiveSnapshot> {
  const resp = await fetchImpl('/_nimi/api/subscriptions', {
    headers: { Accept: 'application/json' },
    credentials: 'same-origin',
  });
  if (resp.status === 401) {
    throw new Error('Sign in to Wallos to inspect live SQLite subscriptions.');
  }
  if (!resp.ok) {
    throw new Error(`Failed to read Wallos SQLite subscriptions (HTTP ${resp.status}).`);
  }
  const raw = (await resp.json()) as Record<string, unknown>;
  const rawMain = (raw.main_currency && typeof raw.main_currency === 'object'
    ? raw.main_currency
    : {}) as Record<string, unknown>;
  const subscriptions = mapRawSubscriptions(raw.subscriptions);
  return {
    mainCurrency: {
      id: Math.trunc(toFiniteNumber(rawMain.id, 0)),
      code: typeof rawMain.code === 'string' && rawMain.code ? rawMain.code : 'USD',
      symbol: typeof rawMain.symbol === 'string' && rawMain.symbol ? rawMain.symbol : '$',
      rate: toFiniteNumber(rawMain.rate, 1),
    },
    monthlyBudget: toFiniteNumber(raw.monthly_budget, 0),
    activeCount: Math.trunc(toFiniteNumber(raw.active_count, subscriptions.filter((s) => !s.inactive).length)),
    inactiveCount: Math.trunc(toFiniteNumber(raw.inactive_count, subscriptions.filter((s) => s.inactive).length)),
    monthlyTotal: toFiniteNumber(raw.monthly_total, 0),
    yearlyTotal: toFiniteNumber(raw.yearly_total, 0),
    subscriptions,
  };
}

export function buildSubscriptionAuditMessages(
  userPrompt: string,
  snapshot: WallosLiveSnapshot,
  todayIso = new Date().toISOString().slice(0, 10),
): NimiLocalAppTextMessage[] {
  const active = snapshot.subscriptions.filter((sub) => !sub.inactive);
  const inactive = snapshot.subscriptions.filter((sub) => sub.inactive);
  const mainCode = snapshot.mainCurrency.code;

  const formatSub = (sub: WallosSubscriptionView): string => {
    const cadence = describeFrequency(sub.cycle, sub.frequency);
    const parts = [
      `${sub.name}: ${sub.price.toFixed(2)} ${sub.currencyCode} (${cadence}`,
      sub.cycle !== 5 ? `≈ ${sub.monthlyEquivalent.toFixed(2)} ${mainCode}/mo` : 'one-time',
    ];
    let line = `- ${parts.join(', ')})`;
    if (sub.nextPayment) line += ` | next: ${sub.nextPayment}`;
    line += ` | category: ${sub.categoryName} | payment: ${sub.paymentMethodName}`;
    if (sub.payerName) line += ` | payer: ${sub.payerName}`;
    if (sub.cancellationDate) line += ` | cancel scheduled: ${sub.cancellationDate}`;
    if (sub.notes.trim()) line += ` | notes: ${sub.notes.trim().slice(0, 120)}`;
    return line;
  };

  const budgetLine = snapshot.monthlyBudget > 0
    ? `Monthly budget: ${snapshot.monthlyBudget.toFixed(2)} ${mainCode}`
    : 'Monthly budget: not set';

  const systemText = [
    'You are the Wallos AI Subscription Auditor.',
    `Today is ${todayIso}. Analyze the user's live subscriptions stored in their local Wallos SQLite database.`,
    'Give concrete, practical advice grounded strictly in the subscriptions listed below. Highlight overlapping services, high-cost renewals, annual-vs-monthly savings opportunities, and unused/redundant spend.',
    '',
    `Summary (${mainCode}): ${snapshot.activeCount} active, ${snapshot.inactiveCount} inactive | Monthly total: ${snapshot.monthlyTotal.toFixed(2)} ${mainCode} | Yearly projection: ${snapshot.yearlyTotal.toFixed(2)} ${mainCode} | ${budgetLine}`,
    '',
    'Active subscriptions:',
    active.length > 0 ? active.map(formatSub).join('\n') : '- (none)',
    '',
    'Inactive / paused subscriptions:',
    inactive.length > 0 ? inactive.map(formatSub).join('\n') : '- (none)',
    '',
    'Respond with clear bullet points and concrete estimated savings where applicable. Do not invent subscriptions that are not listed.',
  ].join('\n');

  const defaultPrompt =
    'Audit my active subscriptions for overlapping services, annual-billing savings opportunities, and top cost reductions.';

  return [
    { role: 'system', text: systemText },
    { role: 'user', text: userPrompt.trim() || defaultPrompt },
  ];
}

export async function runSubscriptionAuditStream(options: {
  readonly prompt: string;
  readonly snapshot: WallosLiveSnapshot;
  readonly onDelta?: (accumulatedText: string) => void;
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}): Promise<SubscriptionAuditRunResult> {
  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const runtimeResult = await requireFn({
    feature: 'AI Subscription Auditor',
    action: 'ai',
    slotId: AUDITOR_SLOT_ID,
    signal: options.signal,
  });

  if (isNimiConnectionRequiredResult(runtimeResult)) {
    return { status: 'connection-required', blocked: runtimeResult };
  }
  if (!runtimeResult.ok) {
    return { status: 'failed', message: 'Nimi Runtime is currently unavailable.', text: '' };
  }

  const { scope } = runtimeResult;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'canceled', text: '' };
  }

  const messages = buildSubscriptionAuditMessages(options.prompt, options.snapshot);
  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: AUDITOR_SLOT_ID },
    messages,
    temperature: 0.35,
    maxTokens: 1400,
  });

  let accumulated = '';
  let canceled = false;

  const cancelStream = (): void => {
    if (canceled) return;
    canceled = true;
    void Promise.resolve(stream.cancel()).catch(() => undefined);
  };

  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream) {
      if (canceled || options.signal?.aborted || scope.signal.aborted) {
        cancelStream();
        return { status: 'canceled', text: accumulated };
      }
      if (event.type === 'delta') {
        accumulated += event.text;
        options.onDelta?.(accumulated);
      } else if (event.type === 'failed') {
        return {
          status: 'failed',
          message: event.actionHint || event.reasonCode || 'AI audit failed.',
          text: accumulated,
        };
      } else if (event.type === 'completed') {
        break;
      }
    }
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return { status: 'completed', text: accumulated };
  } catch (error) {
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'AI audit failed.',
      text: accumulated,
    };
  } finally {
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }
}

export function resolveEzBookkeepingTarget(
  catalog: readonly EzBookkeepingCatalogEntry[],
  operation: string,
  preferredTargetRef?: string,
):
  | { readonly status: 'ready'; readonly target: EzBookkeepingCatalogEntry }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string } {
  // Strict preferredTargetRef binding: fail closed when an explicitly bound target is
  // blank, disconnected, unavailable, or lacks permission — never silently fall back to
  // a different ezBookkeeping instance.
  if (preferredTargetRef !== undefined) {
    const trimmedRef = preferredTargetRef.trim();
    if (!trimmedRef) {
      return {
        status: 'provider-unavailable',
        message: 'The bound ezBookkeeping ledger target is no longer valid. Re-select a connected ezBookkeeping instance.',
      };
    }
    const exactTarget = catalog.find(
      (target) =>
        target.targetRef === trimmedRef
        && target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
    );
    if (!exactTarget || !exactTarget.available) {
      return {
        status: 'provider-unavailable',
        message: 'The bound ezBookkeeping instance is no longer connected in Nimi Home.',
      };
    }
    if (!exactTarget.permittedOperations.includes(operation)) {
      return {
        status: 'permission-required',
        message: `Allow Wallos to use "${exactTarget.displayName || 'ezBookkeeping · Personal Ledger'}" (${operation}) under Nimi Home → Integrations.`,
      };
    }
    return { status: 'ready', target: exactTarget };
  }

  const candidates = catalog.filter(
    (target) => target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  );
  const liveTarget =
    candidates.find(
      (target) => target.available && target.permittedOperations.includes(operation),
    )
    ?? candidates.find((target) => target.available)
    ?? candidates[0];

  if (!liveTarget || !liveTarget.available) {
    return {
      status: 'provider-unavailable',
      message: 'Open ezBookkeeping in Nimi to receive this subscription payment.',
    };
  }

  if (!liveTarget.permittedOperations.includes(operation)) {
    return {
      status: 'permission-required',
      message:
        'Allow Wallos to use "ezBookkeeping · Personal Ledger" under Nimi Home → Integrations.',
    };
  }

  return { status: 'ready', target: liveTarget };
}

export async function listEzBookkeepingTargets(options: {
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
} = {}): Promise<
  | { readonly ok: true; readonly targets: readonly EzBookkeepingTargetSummary[] }
  | { readonly ok: false; readonly reason: 'connection-required' | 'failed'; readonly message: string }
> {
  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const guard = await requireFn({
    feature: 'Connect ezBookkeeping Ledger',
    action: 'partners',
    signal: options.signal,
  });
  if (isNimiConnectionRequiredResult(guard) || !guard.ok) {
    return {
      ok: false,
      reason: 'connection-required',
      message: 'Connect to Nimi Home to discover running ezBookkeeping ledgers.',
    };
  }
  try {
    const catalog = await guard.scope.client.integration.listCatalog();
    const targets: EzBookkeepingTargetSummary[] = catalog
      .filter((entry) => entry.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID)
      .map((entry) => ({
        targetRef: entry.targetRef,
        displayName: entry.displayName || 'ezBookkeeping · Personal Ledger',
        available: Boolean(entry.available),
        canRecord: Boolean(entry.available) && entry.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION),
      }));
    return { ok: true, targets };
  } catch (error) {
    return {
      ok: false,
      reason: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Records a live Wallos subscription renewal directly into ezBookkeeping over Nimi's
 * local `integration.consume` bridge (`io.github.nimiplatform.ezbookkeeping.ledger.v1`).
 *
 * When `preferredTargetRef` is provided, binding is strict and fail-closed: if that exact
 * ledger instance disappears or loses permission, zero `integration.invoke` calls are made.
 */
export async function recordSubscriptionInEzBookkeeping(
  input: RecordSubscriptionToLedgerInput,
): Promise<RecordSubscriptionToLedgerOutcome> {
  const { subscription } = input;
  if (!Number.isFinite(subscription.price) || subscription.price <= 0) {
    return { status: 'failed', message: 'Subscription price must be greater than zero.' };
  }

  const requireFn = input.requireRuntimeFn ?? requireNimiRuntime;
  const guard = await requireFn({
    feature: 'Record in ezBookkeeping',
    action: 'partners',
    signal: input.signal,
  });

  if (isNimiConnectionRequiredResult(guard) || !guard.ok) {
    return { status: 'connection-required' };
  }

  const { scope } = guard;
  if (input.signal?.aborted || scope.signal.aborted) {
    return { status: 'failed', message: 'Request cancelled.' };
  }

  try {
    const targets = await scope.client.integration.listCatalog();
    const resolved = resolveEzBookkeepingTarget(
      targets,
      EZBOOKKEEPING_RECORD_OPERATION,
      input.preferredTargetRef,
    );
    if (resolved.status !== 'ready') {
      return resolved;
    }

    const freqLabel = describeFrequency(subscription.cycle, subscription.frequency);
    const comment = `${subscription.name} (${freqLabel} subscription)`.trim().slice(0, 256);

    const payload: Record<string, unknown> = {
      type: 'expense',
      amount: Number(subscription.price.toFixed(2)),
      currency: subscription.currencyCode.trim().toUpperCase() || 'USD',
      comment,
      date: (input.date ?? subscription.nextPayment).trim() || undefined,
      sourceApp: 'Wallos',
    };
    if (input.accountId && input.accountId.trim()) {
      payload.accountId = input.accountId.trim().slice(0, 64);
    }

    let call = await scope.client.integration.invoke({
      targetRef: resolved.target.targetRef,
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify(payload),
    });

    const deadline = Date.now() + 20_000;
    while (call.status === 'accepted' && Date.now() < deadline) {
      if (input.signal?.aborted || scope.signal.aborted) {
        return { status: 'failed', message: 'Request cancelled.' };
      }
      await sleep(250);
      if (input.signal?.aborted || scope.signal.aborted) {
        return { status: 'failed', message: 'Request cancelled.' };
      }
      call = await scope.client.integration.getCall({ callId: call.callId });
    }

    if (call.status !== 'completed') {
      return {
        status: 'failed',
        message: call.errorCode
          ? `ezBookkeeping rejected the entry (${call.errorCode}).`
          : `Integration call ended with status "${call.status}".`,
      };
    }

    const parsed = JSON.parse(call.resultJson || '{}') as RecordedLedgerEntry;
    return {
      status: 'completed',
      targetRef: resolved.target.targetRef,
      entry: parsed,
    };
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
