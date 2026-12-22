import { describe, expect, it, vi } from 'vitest';
import type { NimiRequireRuntimeResult } from '@nimiplatform/app-shell';
import {
  attachWallosShellLifecycle,
  type WallosShellSnapshotLike,
  type WallosShellTargetLike,
} from '../../src-nimi/shell-lifecycle.js';
import {
  AUDITOR_SLOT_ID,
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
  buildSubscriptionAuditMessages,
  describeFrequency,
  recordSubscriptionInEzBookkeeping,
  runSubscriptionAuditStream,
  type EzBookkeepingCatalogEntry,
  type WallosLiveSnapshot,
} from '../../src-nimi/subscription-copilot.js';

const SAMPLE_SNAPSHOT: WallosLiveSnapshot = {
  mainCurrency: { id: 2, code: 'USD', symbol: '$', rate: 1 },
  monthlyBudget: 80,
  activeCount: 2,
  inactiveCount: 1,
  monthlyTotal: 26.98,
  yearlyTotal: 323.76,
  subscriptions: [
    {
      id: 1,
      name: 'Spotify Duo',
      price: 14.99,
      priceInMainCurrency: 14.99,
      monthlyEquivalent: 14.99,
      currencyId: 2,
      currencyCode: 'USD',
      currencySymbol: '$',
      cycle: 3,
      cycleName: 'Monthly',
      frequency: 1,
      nextPayment: '2026-12-25',
      startDate: '2025-01-25',
      autoRenew: true,
      inactive: false,
      cancellationDate: '',
      categoryName: 'Music',
      paymentMethodName: 'Visa',
      payerName: 'local',
      notes: 'Shared family music',
      url: 'https://spotify.com',
    },
    {
      id: 2,
      name: 'Apple Music',
      price: 11.99,
      priceInMainCurrency: 11.99,
      monthlyEquivalent: 11.99,
      currencyId: 2,
      currencyCode: 'USD',
      currencySymbol: '$',
      cycle: 3,
      cycleName: 'Monthly',
      frequency: 1,
      nextPayment: '2026-12-28',
      startDate: '2025-05-28',
      autoRenew: true,
      inactive: false,
      cancellationDate: '',
      categoryName: 'Music',
      paymentMethodName: 'Apple Pay',
      payerName: 'local',
      notes: 'Overlapping streaming tier',
      url: '',
    },
    {
      id: 3,
      name: 'Old Cloud Backup',
      price: 9.99,
      priceInMainCurrency: 9.99,
      monthlyEquivalent: 9.99,
      currencyId: 2,
      currencyCode: 'USD',
      currencySymbol: '$',
      cycle: 3,
      cycleName: 'Monthly',
      frequency: 1,
      nextPayment: '2026-12-30',
      startDate: '2024-01-01',
      autoRenew: false,
      inactive: true,
      cancellationDate: '2026-11-01',
      categoryName: 'Cloud Services',
      paymentMethodName: 'PayPal',
      payerName: 'local',
      notes: '',
      url: '',
    },
  ],
};

function makeMockLedgerRuntime(
  catalog: readonly EzBookkeepingCatalogEntry[],
  invokeImpl?: (input: { targetRef: string; operation: string; inputJson: string }) => Promise<{
    callId: string;
    status: string;
    resultJson: string;
    errorCode: string;
  }>,
  getCallImpl?: (input: { callId: string }) => Promise<{
    callId: string;
    status: string;
    resultJson: string;
    errorCode: string;
  }>,
) {
  const listCatalog = vi.fn().mockResolvedValue(catalog);
  const invoke = vi.fn().mockImplementation(
    invokeImpl
      ?? (async (input) => {
        const parsed = JSON.parse(input.inputJson) as {
          type: 'expense' | 'income';
          amount: number;
          currency: string;
          comment: string;
        };
        return {
          callId: 'call-ezb-1',
          status: 'completed',
          resultJson: JSON.stringify({
            ok: true,
            recordedAt: '2026-12-19T12:00:00Z',
            type: parsed.type,
            amount: parsed.amount,
            currency: parsed.currency,
            accountId: 'acc-1',
            accountName: 'Main Checking',
            categoryName: 'Subscriptions',
            comment: parsed.comment,
          }),
          errorCode: '',
        };
      }),
  );
  const getCall = vi.fn().mockImplementation(
    getCallImpl
      ?? (async () => ({
        callId: 'call-ezb-1',
        status: 'completed',
        resultJson: JSON.stringify({
          ok: true,
          recordedAt: '2026-12-19T12:00:00Z',
          type: 'expense',
          amount: 14.99,
          currency: 'USD',
          accountId: 'acc-1',
          accountName: 'Main Checking',
          categoryName: 'Subscriptions',
          comment: 'Spotify Duo (Monthly subscription)',
        }),
        errorCode: '',
      })),
  );

  const requireRuntimeFn = vi.fn().mockResolvedValue({
    ok: true,
    scope: {
      signal: new AbortController().signal,
      client: {
        integration: { listCatalog, invoke, getCall },
      },
    },
  } as unknown as NimiRequireRuntimeResult);

  return { listCatalog, invoke, getCall, requireRuntimeFn };
}

describe('AI Subscription Auditor grounding & streaming', () => {
  it('builds grounded system prompts directly from live SQLite subscription rows', () => {
    const messages = buildSubscriptionAuditMessages('Find music overlaps', SAMPLE_SNAPSHOT, '2026-12-19');
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.text).toContain('Today is 2026-12-19');
    expect(messages[0]?.text).toContain('Spotify Duo: 14.99 USD (Monthly, ≈ 14.99 USD/mo)');
    expect(messages[0]?.text).toContain('Apple Music: 11.99 USD (Monthly, ≈ 11.99 USD/mo)');
    expect(messages[0]?.text).toContain('Old Cloud Backup: 9.99 USD');
    expect(messages[0]?.text).toContain('Monthly budget: 80.00 USD');
    expect(messages[0]?.text).toContain('Monthly total: 26.98 USD');
    expect(messages[1]).toEqual({ role: 'user', text: 'Find music overlaps' });
  });

  it('streams AI Subscription Auditor text through slot_id auditor and handles connection-required cleanly', async () => {
    const streamTurn = vi.fn().mockResolvedValue({
      cancel: vi.fn(),
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: 'You pay for both ' };
        yield { type: 'delta', text: 'Spotify Duo and Apple Music.' };
        yield { type: 'completed' };
      },
    });
    const deltas: string[] = [];
    const result = await runSubscriptionAuditStream({
      prompt: 'Check overlaps',
      snapshot: SAMPLE_SNAPSHOT,
      onDelta: (text) => deltas.push(text),
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: { ai: { text: { streamTurn } } },
        },
      } as unknown as NimiRequireRuntimeResult),
    });

    expect(result).toEqual({
      status: 'completed',
      text: 'You pay for both Spotify Duo and Apple Music.',
    });
    expect(deltas).toEqual([
      'You pay for both ',
      'You pay for both Spotify Duo and Apple Music.',
    ]);
    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: AUDITOR_SLOT_ID },
      }),
    );

    const blockedResult = await runSubscriptionAuditStream({
      prompt: 'Check overlaps',
      snapshot: SAMPLE_SNAPSHOT,
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: false,
        reason: 'disconnected',
        reasonCode: 'NIMI_CONNECTION_REQUIRED',
      } as unknown as NimiRequireRuntimeResult),
    });
    expect(blockedResult.status).toBe('connection-required');
  });

  it('formats Wallos cycle & frequency descriptions accurately', () => {
    expect(describeFrequency(1, 1)).toBe('Daily');
    expect(describeFrequency(2, 2)).toBe('Every 2 weeks');
    expect(describeFrequency(3, 1)).toBe('Monthly');
    expect(describeFrequency(3, 3)).toBe('Every 3 months');
    expect(describeFrequency(4, 1)).toBe('Yearly');
    expect(describeFrequency(5, 1)).toBe('One-time');
  });
});

describe('ezBookkeeping ledger.record_transaction integration & strict preferredTargetRef binding', () => {
  const spotifySub = SAMPLE_SNAPSHOT.subscriptions[0]!;

  it('records a subscription expense in ezBookkeeping and polls accepted calls to completion', async () => {
    const { invoke, getCall, requireRuntimeFn } = makeMockLedgerRuntime(
      [
        {
          targetRef: 'target:ezb-main',
          integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
          displayName: 'ezBookkeeping · Personal Ledger',
          available: true,
          permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
        },
      ],
      async () => ({
        callId: 'call-async-1',
        status: 'accepted',
        resultJson: '',
        errorCode: '',
      }),
    );

    const outcome = await recordSubscriptionInEzBookkeeping({
      subscription: spotifySub,
      date: '2026-12-25',
      requireRuntimeFn,
    });

    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.targetRef).toBe('target:ezb-main');
      expect(outcome.entry.amount).toBe(14.99);
      expect(outcome.entry.currency).toBe('USD');
      expect(outcome.entry.accountName).toBe('Main Checking');
    }

    expect(invoke).toHaveBeenCalledWith({
      targetRef: 'target:ezb-main',
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify({
        type: 'expense',
        amount: 14.99,
        currency: 'USD',
        comment: 'Spotify Duo (Monthly subscription)',
        date: '2026-12-25',
        sourceApp: 'Wallos',
      }),
    });
    expect(getCall).toHaveBeenCalledWith({ callId: 'call-async-1' });
  });

  it('fails closed with zero invoke calls when explicitly bound preferredTargetRef disappears even if another ezBookkeeping instance exists', async () => {
    const { invoke, requireRuntimeFn } = makeMockLedgerRuntime([
      {
        targetRef: 'target:ezb-other',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'ezBookkeeping · Work Ledger',
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);

    const outcome = await recordSubscriptionInEzBookkeeping({
      subscription: spotifySub,
      preferredTargetRef: 'target:ezb-personal',
      requireRuntimeFn,
    });

    expect(outcome).toEqual({
      status: 'provider-unavailable',
      message: 'The bound ezBookkeeping instance is no longer connected in Nimi Home.',
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('fails closed with zero invoke calls when bound preferredTargetRef goes offline or loses permission even if another instance is permitted', async () => {
    const offlineMock = makeMockLedgerRuntime([
      {
        targetRef: 'target:ezb-personal',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'ezBookkeeping · Personal Ledger',
        available: false,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
      {
        targetRef: 'target:ezb-other',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'ezBookkeeping · Work Ledger',
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);

    const offlineOutcome = await recordSubscriptionInEzBookkeeping({
      subscription: spotifySub,
      preferredTargetRef: 'target:ezb-personal',
      requireRuntimeFn: offlineMock.requireRuntimeFn,
    });
    expect(offlineOutcome.status).toBe('provider-unavailable');
    expect(offlineMock.invoke).not.toHaveBeenCalled();

    const deniedMock = makeMockLedgerRuntime([
      {
        targetRef: 'target:ezb-personal',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'ezBookkeeping · Personal Ledger',
        available: true,
        permittedOperations: ['ledger.list_accounts'],
      },
      {
        targetRef: 'target:ezb-other',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'ezBookkeeping · Work Ledger',
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);

    const deniedOutcome = await recordSubscriptionInEzBookkeeping({
      subscription: spotifySub,
      preferredTargetRef: 'target:ezb-personal',
      requireRuntimeFn: deniedMock.requireRuntimeFn,
    });
    expect(deniedOutcome.status).toBe('permission-required');
    expect(deniedMock.invoke).not.toHaveBeenCalled();
  });

  it('fails closed with zero invoke calls when explicit preferredTargetRef is blank', async () => {
    const { invoke, requireRuntimeFn } = makeMockLedgerRuntime([
      {
        targetRef: 'target:ezb-other',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);

    const blankOutcome = await recordSubscriptionInEzBookkeeping({
      subscription: spotifySub,
      preferredTargetRef: '   ',
      requireRuntimeFn,
    });
    expect(blankOutcome.status).toBe('provider-unavailable');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('targets the exact bound preferredTargetRef when multiple ezBookkeeping instances exist', async () => {
    const { invoke, requireRuntimeFn } = makeMockLedgerRuntime([
      {
        targetRef: 'target:ezb-first',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
      {
        targetRef: 'target:ezb-bound',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);

    const outcome = await recordSubscriptionInEzBookkeeping({
      subscription: spotifySub,
      preferredTargetRef: 'target:ezb-bound',
      requireRuntimeFn,
    });

    expect(outcome.status).toBe('completed');
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        targetRef: 'target:ezb-bound',
        operation: EZBOOKKEEPING_RECORD_OPERATION,
      }),
    );
  });
});

describe('App Shell 0.28.0 Wallos lifecycle & monotonic accountEpoch write-back protection', () => {
  const makeMockShell = (
    initialSnapshot: WallosShellSnapshotLike | null = null,
  ): EventTarget & WallosShellTargetLike & { snapshot: WallosShellSnapshotLike | null } => {
    const target = new EventTarget() as EventTarget & WallosShellTargetLike & {
      snapshot: WallosShellSnapshotLike | null;
    };
    target.snapshot = initialSnapshot;
    return target;
  };

  it('handles late-mount snapshot.revoked === true immediately and never treats snapshot.view === null without revocation as revocation', () => {
    // 1. Late-mount revoked snapshot triggers immediate session clear and monotonic epoch bump
    const revokedShell = makeMockShell({ revoked: true, view: null });
    const cleared: Array<{ reason: string; epoch: number }> = [];
    const revokedCtrl = attachWallosShellLifecycle(revokedShell, {
      onSessionCleared: (reason, epoch) => cleared.push({ reason, epoch }),
    });
    expect(cleared).toEqual([{ reason: 'revoked', epoch: 1 }]);
    expect(revokedCtrl.getAccountEpoch()).toBe(1);
    expect(revokedCtrl.getActiveViewKey()).toBeNull();
    revokedCtrl.detach();

    // 2. `snapshot.view === null` WITHOUT `snapshot.revoked === true` MUST NOT clear session or bump epoch
    const guestShell = makeMockShell({ revoked: false, view: null });
    const onGuestClear = vi.fn();
    const guestCtrl = attachWallosShellLifecycle(guestShell, {
      onSessionCleared: onGuestClear,
    });
    guestShell.dispatchEvent(
      new CustomEvent('nimi:state-change', { detail: { snapshot: { revoked: false, view: null } } }),
    );
    expect(onGuestClear).not.toHaveBeenCalled();
    expect(guestCtrl.getAccountEpoch()).toBe(0);
    guestCtrl.detach();
  });

  it('avoids first-time connect wipe (retained: false), tracks stable viewKey across transient disconnect/reconnect, and clears on session-changed / direct viewKey switch with monotonic accountEpoch', async () => {
    const shell = makeMockShell({ revoked: false, view: null });
    const onConnected = vi.fn();
    const onTransientDisconnect = vi.fn();
    const cleared: Array<{ reason: string; epoch: number }> = [];

    const lifecycle = attachWallosShellLifecycle(shell, {
      onConnected,
      onTransientDisconnect,
      onSessionCleared: (reason, epoch) => cleared.push({ reason, epoch }),
    });

    // 1. First-time connect arrives with retained: false -> MUST NOT trigger clear (fixes fava/grocy bug)
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: { viewKey: 'connection-1' },
          viewKey: 'view-wallos-a',
          retained: false,
          reason: 'connected',
        },
      }),
    );
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(cleared).toEqual([]);
    expect(lifecycle.getActiveViewKey()).toBe('view-wallos-a');
    expect(lifecycle.getAccountEpoch()).toBe(0);

    // 2. Transient disconnect (retained: true, same viewKey) -> aborts active network work without clearing session
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: null,
          viewKey: 'view-wallos-a',
          retained: true,
          reason: 'transient-disconnect',
        },
      }),
    );
    expect(onTransientDisconnect).toHaveBeenCalledTimes(1);
    expect(cleared).toEqual([]);
    expect(lifecycle.getAccountEpoch()).toBe(0);

    // 3. Reconnect on SAME stable viewKey with NEW ephemeral scope.viewKey -> MUST NOT clear
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: { viewKey: 'connection-2' },
          viewKey: 'view-wallos-a',
          retained: true,
          reason: 'connected',
        },
      }),
    );
    expect(onConnected).toHaveBeenCalledTimes(2);
    expect(cleared).toEqual([]);
    expect(lifecycle.getAccountEpoch()).toBe(0);

    // 4. Direct connected viewKey switch (`view-wallos-a` -> `view-wallos-b`) clears old session & bumps epoch
    const epochBeforeSwitch = lifecycle.getAccountEpoch();
    let releaseStaleStream!: () => void;
    const writtenDeltas: string[] = [];
    const abortCtrl = new AbortController();

    const auditPromise = runSubscriptionAuditStream({
      prompt: 'Audit fictional streaming subscriptions',
      snapshot: SAMPLE_SNAPSHOT,
      signal: abortCtrl.signal,
      onDelta: (text) => {
        if (lifecycle.isCurrentEpoch(epochBeforeSwitch)) {
          writtenDeltas.push(text);
        }
      },
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: {
            ai: {
              text: {
                streamTurn: vi.fn().mockResolvedValue({
                  cancel: vi.fn(),
                  async *[Symbol.asyncIterator]() {
                    await new Promise<void>((resolve) => {
                      releaseStaleStream = resolve;
                    });
                    yield { type: 'delta', text: 'STALE_ACCOUNT_A_AUDIT' };
                    yield { type: 'completed' };
                  },
                }),
              },
            },
          },
        },
      } as unknown as NimiRequireRuntimeResult),
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: { viewKey: 'connection-3' },
          viewKey: 'view-wallos-b',
          retained: false,
          reason: 'connected',
        },
      }),
    );
    abortCtrl.abort();
    releaseStaleStream();
    await auditPromise;

    expect(cleared).toEqual([{ reason: 'view-switched', epoch: 1 }]);
    expect(lifecycle.isCurrentEpoch(epochBeforeSwitch)).toBe(false);
    expect(lifecycle.getActiveViewKey()).toBe('view-wallos-b');
    expect(writtenDeltas).toEqual([]);

    // 5. `session-changed` clears session & increments epoch monotonically
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: null,
          viewKey: null,
          retained: false,
          reason: 'session-changed',
        },
      }),
    );
    expect(cleared).toEqual([
      { reason: 'view-switched', epoch: 1 },
      { reason: 'session-changed', epoch: 2 },
    ]);
    expect(lifecycle.getAccountEpoch()).toBe(2);
    expect(lifecycle.getActiveViewKey()).toBeNull();
    lifecycle.detach();
  });
});
