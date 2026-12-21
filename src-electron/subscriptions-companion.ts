import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiIntegrationProviderCall } from '@nimiplatform/sdk/app';

export type SubscriptionsIntegrationClient = Pick<
  NimiElectronAppBusinessServices['integration'],
  'registerProvider' | 'pollProvider' | 'completeProvider' | 'unregisterProvider'
>;

export interface SubscriptionsBackendClient {
  apiRequest(
    pathname: string,
    search?: string,
    init?: {
      readonly method?: string;
      readonly body?: string;
      readonly headers?: Record<string, string>;
      readonly signal?: AbortSignal;
    },
  ): Promise<Response>;
}

export const WALLOS_SUBSCRIPTIONS_INTEGRATION_ID = 'io.github.nimiplatform.wallos.subscriptions.v1';

export interface WallosUpcomingSubscriptionSummary {
  readonly id: number;
  readonly name: string;
  readonly price: number;
  readonly price_in_main_currency: number;
  readonly monthly_equivalent: number;
  readonly currency_code: string;
  readonly currency_symbol: string;
  readonly cycle: number;
  readonly cycle_name: string;
  readonly frequency: number;
  readonly next_payment: string;
  readonly days_until_renewal: number;
  readonly auto_renew: boolean;
  readonly inactive: boolean;
  readonly category_name: string;
  readonly payment_method_name: string;
  readonly payer_name: string;
}

export const SUBSCRIPTIONS_OPERATIONS = [
  {
    name: 'subscriptions.list_upcoming',
    displayName: 'List upcoming subscriptions',
    description: 'Read upcoming recurring subscriptions, renewal dates, currencies, and normalized main-currency totals from the local Wallos SQLite database.',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        days_ahead: { type: 'integer', minimum: 1, maximum: 365 },
        include_inactive: { type: 'boolean' },
      },
      required: [],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
] as const;

type SubscriptionsOperationName = (typeof SUBSCRIPTIONS_OPERATIONS)[number]['name'];
const OPERATION_NAMES = new Set<string>(SUBSCRIPTIONS_OPERATIONS.map((op) => op.name));

interface RawSnapshotPayload {
  readonly ok?: unknown;
  readonly main_currency?: {
    readonly code?: unknown;
    readonly symbol?: unknown;
  };
  readonly monthly_total?: unknown;
  readonly subscriptions?: unknown;
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function parseJsonObjectInput(rawInputJson: string): Record<string, unknown> {
  const trimmed = rawInputJson.trim();
  if (!trimmed) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('WALLOS_INVALID_INPUT');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('WALLOS_INVALID_INPUT');
  }
  return parsed as Record<string, unknown>;
}

function assertOnlyAllowedKeys(input: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(input)) {
    if (!allowedSet.has(key)) {
      throw new Error('WALLOS_INVALID_INPUT');
    }
  }
}

function daysBetweenIsoDates(fromDateIso: string, toDateIso: string): number | null {
  const fromMatch = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(fromDateIso);
  const toMatch = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(toDateIso);
  if (!fromMatch || !toMatch) {
    return null;
  }
  const fromMs = Date.UTC(Number(fromMatch[1]), Number(fromMatch[2]) - 1, Number(fromMatch[3]));
  const toMs = Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3]));
  return Math.round((toMs - fromMs) / 86_400_000);
}

export class SubscriptionsCompanion {
  private readonly lifetime = new AbortController();
  private target?: string;
  private readonly active = new Map<string, AbortController>();

  constructor(
    private readonly integration: SubscriptionsIntegrationClient,
    private readonly backend: SubscriptionsBackendClient,
    private readonly nowProvider: () => Date = () => new Date(),
    private readonly cookieProvider?: () => Promise<string | undefined>,
  ) {}

  getTargetRef(): string | undefined {
    return this.target;
  }

  async serve(): Promise<void> {
    const registration = await this.integration.registerProvider({
      integrationId: WALLOS_SUBSCRIPTIONS_INTEGRATION_ID,
      displayName: 'Wallos subscriptions on this PC',
      operations: [...SUBSCRIPTIONS_OPERATIONS],
      skill: 'Read upcoming recurring subscriptions, renewal dates, currencies, and normalized main-currency totals directly from the local Wallos SQLite database. Home grants each operation individually.',
    });
    this.target = registration.targetRef;

    try {
      while (!this.lifetime.signal.aborted) {
        const batch = await this.integration.pollProvider({ waitMs: 25_000 });
        if (this.lifetime.signal.aborted) {
          break;
        }
        for (const canceledCallId of batch.canceledCallIds) {
          this.active.get(canceledCallId)?.abort();
        }
        for (const call of batch.calls) {
          void this.handleCall(call).catch(() => {
            // Invalidated sessions cannot deliver completions.
          });
        }
      }
    } finally {
      this.stop();
      if (this.target) {
        try {
          await this.integration.unregisterProvider({ targetRef: this.target });
        } catch {
          // Ignore unregister failure after session invalidation or shutdown.
        }
      }
    }
  }

  stop(): void {
    this.lifetime.abort();
    for (const controller of this.active.values()) {
      controller.abort();
    }
  }

  async executeOperation(
    operation: SubscriptionsOperationName,
    rawInputJson: string,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const input = parseJsonObjectInput(rawInputJson);
    signal.throwIfAborted();

    switch (operation) {
      case 'subscriptions.list_upcoming': {
        assertOnlyAllowedKeys(input, ['days_ahead', 'include_inactive']);

        let daysAhead = 30;
        if (input.days_ahead !== undefined) {
          if (
            typeof input.days_ahead !== 'number'
            || !Number.isSafeInteger(input.days_ahead)
            || input.days_ahead < 1
            || input.days_ahead > 365
          ) {
            throw new Error('WALLOS_INVALID_INPUT');
          }
          daysAhead = input.days_ahead;
        }

        let includeInactive = false;
        if (input.include_inactive !== undefined) {
          if (typeof input.include_inactive !== 'boolean') {
            throw new Error('WALLOS_INVALID_INPUT');
          }
          includeInactive = input.include_inactive;
        }

        const headers: Record<string, string> = { 'x-nimi-companion': '1' };
        if (this.cookieProvider) {
          const cookieHeader = (await this.cookieProvider())?.trim();
          if (cookieHeader) {
            headers.cookie = cookieHeader;
          }
        }

        const resp = await this.backend.apiRequest('/_nimi/api/subscriptions', '', {
          method: 'GET',
          headers,
          signal,
        });
        if (!resp.ok) {
          throw new Error(`WALLOS_REQUEST_${resp.status}`);
        }

        const payload = (await resp.json()) as RawSnapshotPayload;
        const todayIso = this.nowProvider().toISOString().slice(0, 10);
        const rawList = Array.isArray(payload?.subscriptions) ? payload.subscriptions : [];
        const upcoming: WallosUpcomingSubscriptionSummary[] = [];

        for (const item of rawList) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          const row = item as Record<string, unknown>;
          const inactive = Boolean(row.inactive);
          if (inactive && !includeInactive) continue;

          const nextPayment = typeof row.next_payment === 'string' ? row.next_payment.trim() : '';
          const daysUntil = daysBetweenIsoDates(todayIso, nextPayment);
          if (daysUntil === null || daysUntil < 0 || daysUntil > daysAhead) {
            continue;
          }

          upcoming.push({
            id: Math.trunc(toFiniteNumber(row.id, 0)),
            name: typeof row.name === 'string' ? row.name : '',
            price: toFiniteNumber(row.price, 0),
            price_in_main_currency: toFiniteNumber(row.price_in_main_currency, toFiniteNumber(row.price, 0)),
            monthly_equivalent: toFiniteNumber(row.monthly_equivalent, 0),
            currency_code: typeof row.currency_code === 'string' && row.currency_code ? row.currency_code : 'USD',
            currency_symbol: typeof row.currency_symbol === 'string' ? row.currency_symbol : '$',
            cycle: Math.trunc(toFiniteNumber(row.cycle, 3)),
            cycle_name: typeof row.cycle_name === 'string' ? row.cycle_name : 'Monthly',
            frequency: Math.max(1, Math.trunc(toFiniteNumber(row.frequency, 1))),
            next_payment: nextPayment,
            days_until_renewal: daysUntil,
            auto_renew: Boolean(row.auto_renew),
            inactive,
            category_name: typeof row.category_name === 'string' ? row.category_name : 'No category',
            payment_method_name: typeof row.payment_method_name === 'string' ? row.payment_method_name : 'Unknown',
            payer_name: typeof row.payer_name === 'string' ? row.payer_name : '',
          });
        }

        upcoming.sort((a, b) => a.days_until_renewal - b.days_until_renewal || a.id - b.id);
        const totalUpcoming = Number(
          upcoming.reduce((sum, entry) => sum + entry.price_in_main_currency, 0).toFixed(2),
        );

        return {
          as_of: todayIso,
          days_ahead: daysAhead,
          main_currency: {
            code: typeof payload?.main_currency?.code === 'string' ? payload.main_currency.code : 'USD',
            symbol: typeof payload?.main_currency?.symbol === 'string' ? payload.main_currency.symbol : '$',
          },
          monthly_total_in_main_currency: toFiniteNumber(payload?.monthly_total, 0),
          total_upcoming_in_main_currency: totalUpcoming,
          count: upcoming.length,
          upcoming,
        };
      }
    }
  }

  private async dispatch(
    call: NimiIntegrationProviderCall,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (call.targetRef !== this.target || !call.consumerRef || !OPERATION_NAMES.has(call.operation)) {
      throw new Error('WALLOS_OPERATION_UNAVAILABLE');
    }
    return this.executeOperation(call.operation as SubscriptionsOperationName, call.inputJson, signal);
  }

  private async handleCall(call: NimiIntegrationProviderCall): Promise<void> {
    const controller = new AbortController();
    this.active.set(call.callId, controller);
    try {
      let resultJson = '';
      let errorCode = '';
      try {
        resultJson = JSON.stringify(await this.dispatch(call, controller.signal));
      } catch (error) {
        errorCode = error instanceof Error && /^WALLOS_[A-Z0-9_]+$/u.test(error.message)
          ? error.message
          : 'WALLOS_REQUEST_FAILED';
      }
      if (controller.signal.aborted || this.lifetime.signal.aborted) {
        return;
      }
      await this.integration.completeProvider({
        callId: call.callId,
        resultJson,
        errorCode,
      });
    } finally {
      this.active.delete(call.callId);
    }
  }
}
