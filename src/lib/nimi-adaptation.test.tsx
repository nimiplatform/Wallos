import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NimiRequireRuntimeResult, NimiShellElement } from '@nimiplatform/app-shell';

const mocks = vi.hoisted(() => ({
  requireNimiRuntime: vi.fn<(...args: unknown[]) => Promise<NimiRequireRuntimeResult>>(),
  getNimiShell: vi.fn<() => NimiShellElement | null>(),
  waitForNimiShell: vi.fn<() => Promise<NimiShellElement>>(),
  isNimiSlotReady: vi.fn(() => true),
}));

vi.mock('@nimiplatform/app-shell', () => ({
  NIMI_CONNECTION_REQUIRED_REASON_CODE: 'NIMI_CONNECTION_REQUIRED',
  isNimiConnectionRequiredResult: (value: unknown) =>
    Boolean(
      value &&
        typeof value === 'object' &&
        (value as { ok?: unknown }).ok === false &&
        (value as { reasonCode?: unknown }).reasonCode === 'NIMI_CONNECTION_REQUIRED',
    ),
  isNimiSlotReady: mocks.isNimiSlotReady,
  requireNimiRuntime: mocks.requireNimiRuntime,
  getNimiShell: mocks.getNimiShell,
  waitForNimiShell: mocks.waitForNimiShell,
}));

import { App } from '@/App';
import {
  attachPassiveNimiLifecycle,
  SLOT_AUDITOR,
  streamAuditorTurn,
} from '@/lib/nimi-adapter';
import {
  buildAuditMessages,
  buildSubscriptionParseMessages,
  parseAuditRecommendations,
  parseSubscriptionDraftFromAi,
} from '@/lib/nimi-auditor';
import {
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
} from '@/lib/nimi-ledger-integration';
import { createStarterWorkspace } from '@/lib/starter-data';

function createMockShellElement(): NimiShellElement {
  return document.createElement('nimi-shell') as unknown as NimiShellElement;
}

describe('Wallos AI Subscription Auditor prompt & parser logic', () => {
  it('grounds audit prompt in active subscriptions and parses structured savings recommendations', () => {
    const ws = createStarterWorkspace('2026-06-05');
    const messages = buildAuditMessages(ws, 'Check overlapping cloud and music plans');

    expect(messages[0].role).toBe('system');
    expect(messages[1].text).toContain('YouTube Premium');
    expect(messages[1].text).toContain('Spotify Individual');
    expect(messages[1].text).toContain('iCloud+ 2TB');
    expect(messages[1].text).toContain('Google One 2TB');
    expect(messages[1].text).toContain('Check overlapping cloud and music plans');
    // Inactive Adobe Creative Cloud should not appear in active portfolio JSON
    expect(messages[1].text).not.toContain('Adobe Creative Cloud');

    const aiReply = [
      'Your portfolio has two clear overlaps and one annual-billing win.',
      '```json',
      JSON.stringify([
        {
          title: 'Consolidate YouTube Music & Spotify',
          kind: 'overlap',
          description: 'YouTube Premium already includes YouTube Music alongside Spotify Individual.',
          estimatedSavings: '$156/year',
          relatedSubscriptions: ['YouTube Premium', 'Spotify Individual'],
        },
        {
          title: 'Switch Google One 2TB to annual billing',
          kind: 'annual-savings',
          description: 'Paying $99.99/year instead of $9.99/month saves ~17%.',
          estimatedSavings: '$20/year',
          relatedSubscriptions: ['Google One 2TB'],
        },
      ]),
      '```',
    ].join('\n');

    const recs = parseAuditRecommendations(aiReply);
    expect(recs).toHaveLength(2);
    expect(recs[0].kind).toBe('overlap');
    expect(recs[0].estimatedSavings).toBe('$156/year');
    expect(recs[1].kind).toBe('annual-savings');
  });

  it('parses natural-language subscription text into a validated form draft', () => {
    const ws = createStarterWorkspace('2026-06-05');
    const msgs = buildSubscriptionParseMessages(
      ws,
      'Linear Pro €48 quarterly on PayPal for Maya starting 2026-07-01',
      '2026-06-05',
    );
    expect(msgs[0].text).toContain('2026-06-05');
    expect(msgs[0].text).toContain('Maya');

    const aiReply = [
      'Extracted Linear Pro billed quarterly.',
      '```json',
      JSON.stringify({
        name: 'Linear Pro',
        price: 48,
        currencyCode: 'EUR',
        cycle: 'quarterly',
        frequency: 1,
        nextPayment: '2026-07-01',
        category: 'Productivity',
        payer: 'Maya',
        paymentMethod: 'PayPal',
        autoRenew: true,
        notes: 'Issue tracking workspace',
      }),
      '```',
    ].join('\n');

    const draft = parseSubscriptionDraftFromAi(aiReply, ws, '2026-06-05');
    expect(draft).not.toBeNull();
    expect(draft!.name).toBe('Linear Pro');
    expect(draft!.price).toBe(48);
    expect(draft!.currencyCode).toBe('EUR');
    expect(draft!.cycle).toBe('monthly');
    expect(draft!.frequency).toBe(3);
    expect(draft!.categoryId).toBe('cat-productivity');
    expect(draft!.payerId).toBe('mem-maya');
    expect(draft!.paymentMethodId).toBe('pay-paypal');
  });

  it('cancels in-flight auditor stream cleanly when scope.signal aborts', async () => {
    const scopeAbort = new AbortController();
    const cancelFn = vi.fn().mockResolvedValue(undefined);
    let releaseSecond!: () => void;
    const waitSecond = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });

    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: scopeAbort.signal,
        features: {} as never,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                cancel: cancelFn,
                async *[Symbol.asyncIterator]() {
                  yield { type: 'delta', sequence: '1', traceId: 't1', itemIndex: 0, text: 'Part 1 ' };
                  await waitSecond;
                  yield { type: 'delta', sequence: '2', traceId: 't1', itemIndex: 0, text: 'Part 2' };
                },
              }),
            },
          },
        } as never,
      },
    });

    const chunks: string[] = [];
    const result = await streamAuditorTurn({
      feature: 'AI Subscription Auditor',
      messages: [{ role: 'user', text: 'Audit' }],
      onDelta: (c) => {
        chunks.push(c);
        scopeAbort.abort();
        releaseSecond();
      },
    });

    expect(result.status).toBe('canceled');
    expect(chunks).toEqual(['Part 1 ']);
    expect(cancelFn).toHaveBeenCalledTimes(1);
    expect(mocks.requireNimiRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ai',
        slotId: SLOT_AUDITOR,
      }),
    );
  });
});

describe('Wallos App UI: passive boot, CRUD, AI Auditor, ezBookkeeping & transient disconnect safety', () => {
  let shellEl: NimiShellElement;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    shellEl = createMockShellElement();
    document.body.appendChild(shellEl);
    mocks.getNimiShell.mockReturnValue(shellEl);
    mocks.waitForNimiShell.mockResolvedValue(shellEl);
  });

  afterEach(() => {
    shellEl.remove();
  });

  it('boots passively with starter portfolio, zero startup runtime prompt, and preserves subscriptions on transient disconnect', () => {
    render(<App />);

    // Cold visit opens directly into subscriptions with zero login wall & zero startup requireNimiRuntime
    expect(screen.getByTestId('wallos-subscriptions-view')).toBeInTheDocument();
    expect(screen.getAllByTestId('wallos-subscription-card')).toHaveLength(13);
    expect(mocks.requireNimiRuntime).not.toHaveBeenCalled();

    // <nimi-model-pill> must NOT be permanently mounted outside the AI Auditor drawer
    expect(document.querySelector('nimi-model-pill')).toBeNull();

    // Add a new local subscription via the CRUD modal
    fireEvent.click(screen.getByTestId('wallos-add-subscription-btn'));
    fireEvent.change(screen.getByTestId('wallos-sub-name-input'), {
      target: { value: 'Raycast Pro' },
    });
    fireEvent.change(screen.getByTestId('wallos-sub-price-input'), {
      target: { value: '10' },
    });
    fireEvent.click(screen.getByTestId('wallos-sub-save-btn'));

    expect(screen.getAllByTestId('wallos-subscription-card')).toHaveLength(14);
    expect(screen.getByRole('heading', { name: 'Raycast Pro' })).toBeInTheDocument();

    // Simulate transient disconnect: nimi:scope-change({ scope: null, retained: true })
    const onAbort = vi.fn();
    const onCleared = vi.fn();
    const detach = attachPassiveNimiLifecycle({
      onAbortInFlightWork: onAbort,
      onAccountSessionCleared: onCleared,
    });

    shellEl.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null, viewKey: 'v1', retained: true, reason: 'transient-disconnect' },
      }),
    );

    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(onCleared).not.toHaveBeenCalled();
    // Subscriptions MUST remain completely intact!
    expect(screen.getAllByTestId('wallos-subscription-card')).toHaveLength(14);
    expect(screen.getByRole('heading', { name: 'Raycast Pro' })).toBeInTheDocument();
    detach();
  });

  it('supports switching between Subscriptions, Renewal Calendar, and Spending Analytics views', () => {
    render(<App />);

    fireEvent.click(screen.getByTestId('wallos-tab-calendar'));
    expect(screen.getByTestId('wallos-calendar-view')).toBeInTheDocument();
    expect(screen.getByTestId('wallos-calendar-month-total')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('wallos-tab-analytics'));
    expect(screen.getByTestId('wallos-analytics-view')).toBeInTheDocument();
    expect(screen.getByTestId('wallos-projection-chart')).toBeInTheDocument();
    expect(screen.getByTestId('wallos-breakdown-category')).toBeInTheDocument();
    expect(screen.getByTestId('wallos-breakdown-payment')).toBeInTheDocument();
    expect(screen.getByTestId('wallos-breakdown-member')).toBeInTheDocument();
  });

  it('mounts <nimi-model-pill slot-id="auditor" /> inside AI Auditor drawer and saves parsed quick-add draft in 1 click', async () => {
    const aiPayload = [
      'Parsed ChatGPT Plus monthly subscription.',
      '```json',
      JSON.stringify({
        name: 'ChatGPT Plus',
        price: 20,
        currencyCode: 'USD',
        cycle: 'monthly',
        frequency: 1,
        nextPayment: '2026-12-15',
        category: 'Productivity',
        payer: 'Alex',
        paymentMethod: 'Visa ••4242',
        autoRenew: true,
        notes: 'AI coding assistant',
      }),
      '```',
    ].join('\n');

    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: new AbortController().signal,
        features: {} as never,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                cancel: vi.fn().mockResolvedValue(undefined),
                async *[Symbol.asyncIterator]() {
                  yield { type: 'delta', sequence: '1', traceId: 't1', itemIndex: 0, text: aiPayload };
                  yield { type: 'completed', sequence: '2', traceId: 't1', finishReason: 'stop' };
                },
              }),
            },
          },
        } as never,
      },
    });

    render(<App />);
    expect(screen.getAllByTestId('wallos-subscription-card')).toHaveLength(13);

    fireEvent.click(screen.getByTestId('wallos-ai-auditor-btn'));
    expect(screen.getByTestId('wallos-ai-auditor-modal')).toBeInTheDocument();
    const pill = document.querySelector('nimi-model-pill');
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute('slot-id')).toBe('auditor');

    fireEvent.click(screen.getByTestId('wallos-ai-mode-parse'));
    fireEvent.change(screen.getByTestId('wallos-ai-parse-input'), {
      target: { value: 'ChatGPT Plus $20 every month on Visa for Alex' },
    });
    fireEvent.click(screen.getByTestId('wallos-ai-parse-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('wallos-ai-draft-card')).toHaveTextContent('ChatGPT Plus');
    });

    fireEvent.click(screen.getByTestId('wallos-ai-apply-draft-btn'));
    await waitFor(() => {
      expect(screen.getAllByTestId('wallos-subscription-card')).toHaveLength(14);
    });
    expect(screen.getByRole('heading', { name: 'ChatGPT Plus' })).toBeInTheDocument();
  });

  it('supports editing, pausing (mark inactive), filtering, and deleting subscriptions', () => {
    render(<App />);

    // Filter via search input
    fireEvent.change(screen.getByTestId('wallos-search-input'), {
      target: { value: 'Netflix' },
    });
    expect(screen.getAllByTestId('wallos-subscription-card')).toHaveLength(1);

    // Pause Netflix (mark inactive)
    fireEvent.click(screen.getByTestId('wallos-toggle-inactive-btn'));
    expect(screen.getByTestId('wallos-subscription-card')).toHaveAttribute('data-inactive', 'true');

    // Edit Netflix price and save
    fireEvent.click(screen.getByTestId('wallos-edit-subscription-btn'));
    fireEvent.change(screen.getByTestId('wallos-sub-price-input'), {
      target: { value: '22.99' },
    });
    fireEvent.click(screen.getByTestId('wallos-sub-save-btn'));
    expect(screen.getByTestId('wallos-subscription-card')).toHaveTextContent('$22.99');

    // Delete Netflix
    fireEvent.click(screen.getByTestId('wallos-delete-subscription-btn'));
    expect(screen.queryAllByTestId('wallos-subscription-card')).toHaveLength(0);
  });

  it('streams AI Subscription Audit recommendations inside the auditor drawer', async () => {
    const auditReply = [
      'Here are two quick savings wins.',
      '```json',
      JSON.stringify([
        {
          title: 'Cancel Spotify or YouTube Music overlap',
          kind: 'overlap',
          description: 'YouTube Premium already includes YouTube Music.',
          estimatedSavings: '$156/year',
          relatedSubscriptions: ['YouTube Premium', 'Spotify Individual'],
        },
      ]),
      '```',
    ].join('\n');

    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: new AbortController().signal,
        features: {} as never,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                cancel: vi.fn().mockResolvedValue(undefined),
                async *[Symbol.asyncIterator]() {
                  yield { type: 'delta', sequence: '1', traceId: 't1', itemIndex: 0, text: auditReply };
                  yield { type: 'completed', sequence: '2', traceId: 't1', finishReason: 'stop' };
                },
              }),
            },
          },
        } as never,
      },
    });

    render(<App />);
    fireEvent.click(screen.getByTestId('wallos-ai-auditor-btn'));
    fireEvent.click(screen.getByTestId('wallos-ai-run-audit-btn'));

    await waitFor(() => {
      expect(screen.getAllByTestId('wallos-ai-recommendation-card')).toHaveLength(1);
    });
    expect(screen.getByTestId('wallos-ai-recommendations-list')).toHaveTextContent('$156/year');
  });

  it('sends a subscription renewal to ezBookkeeping from the per-card Record in ezBookkeeping button', async () => {
    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: new AbortController().signal,
        features: {} as never,
        client: {
          integration: {
            listCatalog: vi.fn().mockResolvedValue([
              {
                targetRef: 'target-ezb-live',
                integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
                displayName: 'ezBookkeeping · Personal Ledger',
                available: true,
                operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
                permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
              },
            ]),
            invoke: vi.fn().mockResolvedValue({
              callId: 'call-live-1',
              status: 'completed',
              resultJson: JSON.stringify({
                ok: true,
                recordedAt: '2026-12-18T12:00:00.000Z',
                type: 'expense',
                amount: 45,
                currency: 'GBP',
                accountId: 'acc-1',
                accountName: 'Personal Wallet',
                categoryName: 'Health & Fitness',
                comment: 'City Athletics Gym (Monthly subscription)',
              }),
              errorCode: '',
            }),
            getCall: vi.fn(),
          },
        } as never,
      },
    });

    render(<App />);
    const sendButtons = screen.getAllByTestId('wallos-send-ezbookkeeping-btn');
    expect(sendButtons.length).toBeGreaterThan(0);

    fireEvent.click(sendButtons[0]);

    await waitFor(() => {
      expect(screen.getByTestId('wallos-ezbookkeeping-feedback')).toHaveTextContent(
        'Personal Wallet',
      );
    });

    // Confirm requireNimiRuntime was invoked without `action`
    expect(mocks.requireNimiRuntime).toHaveBeenCalledTimes(1);
    const guardArg = mocks.requireNimiRuntime.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(guardArg.feature).toBe('Record in ezBookkeeping');
    expect('action' in guardArg).toBe(false);
  });
});
