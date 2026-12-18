import { describe, expect, it, vi } from 'vitest';
import {
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
  recordSubscriptionInEzBookkeeping,
} from './nimi-ledger-integration';

const SAMPLE_SUB = {
  name: 'Netflix Standard',
  price: 17.99,
  currencyCode: 'USD',
  cycle: 'monthly' as const,
  frequency: 1,
  nextPayment: '2026-12-20',
};

describe('Wallos -> ezBookkeeping Nimi integration.consume', () => {
  it('calls requireNimiRuntime without an action field, discovers ezBookkeeping, invokes ledger.record_transaction, and polls to completion', async () => {
    const requireRuntimeFn = vi.fn(async (_options?: unknown) =>
      ({
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: {
            integration: {
              listCatalog: async () => [
                {
                  targetRef: 'target-ezb-1',
                  integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
                  displayName: 'ezBookkeeping · Personal Ledger',
                  available: true,
                  operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
                  permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
                },
              ],
              invoke,
              getCall,
            },
          },
        },
      }) as never,
    );

    const invoke = vi.fn(async () => ({
      callId: 'call-wallos-1',
      status: 'accepted',
      resultJson: '',
      errorCode: '',
    }));

    const getCall = vi.fn(async () => ({
      callId: 'call-wallos-1',
      status: 'completed',
      resultJson: JSON.stringify({
        ok: true,
        recordedAt: '2026-12-20T10:00:00.000Z',
        type: 'expense',
        amount: 17.99,
        currency: 'USD',
        accountId: 'acc-1',
        accountName: 'Main Checking',
        categoryName: 'Entertainment / Streaming',
        comment: 'Netflix Standard (Monthly subscription)',
      }),
      errorCode: '',
    }));

    const outcome = await recordSubscriptionInEzBookkeeping({
      subscription: SAMPLE_SUB,
      requireRuntimeFn,
    });

    // Must call requireNimiRuntime with feature and NO action / NO slotId field
    expect(requireRuntimeFn).toHaveBeenCalledTimes(1);
    const guardArg = requireRuntimeFn.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(guardArg.feature).toBe('Record in ezBookkeeping');
    expect('action' in guardArg).toBe(false);
    expect('slotId' in guardArg).toBe(false);

    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.entry.accountName).toBe('Main Checking');
      expect(outcome.entry.amount).toBe(17.99);
      expect(outcome.entry.currency).toBe('USD');
    }

    expect(invoke).toHaveBeenCalledWith({
      targetRef: 'target-ezb-1',
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify({
        type: 'expense',
        amount: 17.99,
        currency: 'USD',
        comment: 'Netflix Standard (Monthly subscription)',
        date: '2026-12-20',
        sourceApp: 'Wallos',
      }),
    });
  });

  it('returns connection-required quietly when Nimi Runtime is disconnected', async () => {
    const outcome = await recordSubscriptionInEzBookkeeping({
      subscription: SAMPLE_SUB,
      requireRuntimeFn: async () =>
        ({
          ok: false,
          reason: 'disconnected',
          reasonCode: 'NIMI_CONNECTION_REQUIRED',
          prompted: true,
        }) as never,
    });
    expect(outcome).toEqual({ status: 'connection-required' });
  });

  it('returns provider-unavailable when ezBookkeeping is not currently open', async () => {
    const outcome = await recordSubscriptionInEzBookkeeping({
      subscription: SAMPLE_SUB,
      requireRuntimeFn: async () =>
        ({
          ok: true,
          scope: {
            signal: new AbortController().signal,
            client: {
              integration: {
                listCatalog: async () => [],
              },
            },
          },
        }) as never,
    });
    expect(outcome.status).toBe('provider-unavailable');
  });

  it('returns permission-required when ezBookkeeping is online without standing write permission', async () => {
    const outcome = await recordSubscriptionInEzBookkeeping({
      subscription: SAMPLE_SUB,
      requireRuntimeFn: async () =>
        ({
          ok: true,
          scope: {
            signal: new AbortController().signal,
            client: {
              integration: {
                listCatalog: async () => [
                  {
                    targetRef: 'target-ezb-1',
                    integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
                    displayName: 'ezBookkeeping · Personal Ledger',
                    available: true,
                    operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
                    permittedOperations: [],
                  },
                ],
              },
            },
          },
        }) as never,
    });
    expect(outcome.status).toBe('permission-required');
  });
});
