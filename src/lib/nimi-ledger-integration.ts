import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
} from '@nimiplatform/app-shell';
import { describeFrequency } from './schedule';
import type { Subscription } from './types';

export const EZBOOKKEEPING_LEDGER_INTEGRATION_ID =
  'io.github.nimiplatform.ezbookkeeping.ledger.v1';
export const EZBOOKKEEPING_RECORD_OPERATION = 'ledger.record_transaction';

export interface RecordSubscriptionToLedgerInput {
  readonly subscription: Pick<
    Subscription,
    'name' | 'price' | 'currencyCode' | 'cycle' | 'frequency' | 'nextPayment'
  >;
  readonly date?: string;
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}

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

export type RecordSubscriptionToLedgerOutcome =
  | { readonly status: 'completed'; readonly entry: RecordedLedgerEntry }
  | { readonly status: 'connection-required' }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string }
  | { readonly status: 'failed'; readonly message: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Records a subscription renewal directly into ezBookkeeping over Nimi's local
 * `integration.consume` bridge (`io.github.nimiplatform.ezbookkeeping.ledger.v1`).
 *
 * Calls `requireNimiRuntime({ feature: 'Record in ezBookkeeping' })` with NO `action` field.
 */
export async function recordSubscriptionInEzBookkeeping(
  input: RecordSubscriptionToLedgerInput,
): Promise<RecordSubscriptionToLedgerOutcome> {
  const requireFn = input.requireRuntimeFn ?? requireNimiRuntime;
  const guard = await requireFn({
    feature: 'Record in ezBookkeeping',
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
    const candidates = targets.filter(
      (target) =>
        target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID ||
        target.operations.some((op) => op.name === EZBOOKKEEPING_RECORD_OPERATION),
    );
    const liveTarget =
      candidates.find(
        (target) =>
          target.available &&
          target.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION),
      ) ??
      candidates.find((target) => target.available) ??
      candidates[0];

    if (!liveTarget || !liveTarget.available) {
      return {
        status: 'provider-unavailable',
        message: 'Open ezBookkeeping in Nimi to receive this subscription payment.',
      };
    }

    if (!liveTarget.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION)) {
      return {
        status: 'permission-required',
        message:
          'Allow Wallos to use "ezBookkeeping · Personal Ledger" under Nimi Home → Integrations.',
      };
    }

    const { subscription } = input;
    const freqLabel = describeFrequency(subscription.cycle, subscription.frequency);
    const comment = `${subscription.name} (${freqLabel} subscription)`.trim().slice(0, 256);

    const payload = {
      type: 'expense' as const,
      amount: Number(subscription.price.toFixed(2)),
      currency: subscription.currencyCode.trim().toUpperCase() || 'USD',
      comment,
      date: input.date ?? subscription.nextPayment,
      sourceApp: 'Wallos',
    };

    let call = await scope.client.integration.invoke({
      targetRef: liveTarget.targetRef,
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify(payload),
    });

    const deadline = Date.now() + 20_000;
    while (call.status === 'accepted' && Date.now() < deadline) {
      if (input.signal?.aborted || scope.signal.aborted) {
        return { status: 'failed', message: 'Request cancelled.' };
      }
      await sleep(250);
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
    return { status: 'completed', entry: parsed };
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
