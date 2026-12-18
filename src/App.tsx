import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiAuditorDrawer } from '@/components/AiAuditorDrawer';
import { AnalyticsView } from '@/components/AnalyticsView';
import { CalendarView } from '@/components/CalendarView';
import { Header } from '@/components/Header';
import { SettingsModal } from '@/components/SettingsModal';
import {
  SubscriptionModal,
  type SubscriptionFormValues,
} from '@/components/SubscriptionModal';
import {
  SubscriptionsView,
  type LedgerCardFeedback,
} from '@/components/SubscriptionsView';
import { formatMoney } from '@/lib/currency';
import { attachPassiveNimiLifecycle } from '@/lib/nimi-adapter';
import type { ParsedSubscriptionDraft } from '@/lib/nimi-auditor';
import { recordSubscriptionInEzBookkeeping } from '@/lib/nimi-ledger-integration';
import {
  advanceNextPayment,
  computeAnalytics,
  getTodayIso,
  parseIsoDate,
} from '@/lib/schedule';
import { createStarterWorkspace } from '@/lib/starter-data';
import { loadWorkspaceFromStorage, saveWorkspaceToStorage } from '@/lib/storage';
import type {
  AppTab,
  AuditRecommendation,
  Subscription,
  SubscriptionViewMode,
  WallosWorkspace,
} from '@/lib/types';

function usePrefersDark(): boolean {
  const [prefersDark, setPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return prefersDark;
}

export const App: React.FC = () => {
  const todayIso = useMemo(() => getTodayIso(), []);
  const [workspace, setWorkspace] = useState<WallosWorkspace>(() =>
    loadWorkspaceFromStorage(todayIso),
  );
  const [activeTab, setActiveTab] = useState<AppTab>('subscriptions');
  const [viewMode, setViewMode] = useState<SubscriptionViewMode>('grid');
  const [modalOpen, setModalOpen] = useState(false);
  const [modalInitial, setModalInitial] = useState<Partial<SubscriptionFormValues> | null>(null);
  const [auditorOpen, setAuditorOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [abortNonce, setAbortNonce] = useState(0);
  const [ledgerFeedbackById, setLedgerFeedbackById] = useState<
    Record<string, LedgerCardFeedback | undefined>
  >({});

  const ledgerAbortRef = useRef<AbortController | null>(null);
  const prefersDark = usePrefersDark();

  const resolvedDark =
    workspace.appearance === 'dark' ||
    (workspace.appearance === 'system' && prefersDark);

  // Persist local workspace changes immediately
  useEffect(() => {
    saveWorkspaceToStorage(workspace);
  }, [workspace]);

  // Sync Wallos visual accent & light/dark theme tokens
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.accent = workspace.accentTheme;
    root.dataset.theme = resolvedDark ? 'dark' : 'light';
  }, [workspace.accentTheme, resolvedDark]);

  // Passive Nimi lifecycle: abort in-flight requests only, NEVER clear local subscriptions
  useEffect(() => {
    const detach = attachPassiveNimiLifecycle({
      onAbortInFlightWork: () => {
        setAbortNonce((n) => n + 1);
        ledgerAbortRef.current?.abort();
        ledgerAbortRef.current = null;
      },
    });
    return detach;
  }, []);

  const analytics = useMemo(
    () => computeAnalytics(workspace, todayIso),
    [workspace, todayIso],
  );

  const handleSaveSubscription = useCallback((values: SubscriptionFormValues) => {
    const nowIso = new Date().toISOString();
    const anchorDay = parseIsoDate(values.nextPayment)?.day ?? 1;

    setWorkspace((prev) => {
      if (values.id) {
        return {
          ...prev,
          subscriptions: prev.subscriptions.map((sub) =>
            sub.id === values.id
              ? {
                  ...sub,
                  ...values,
                  id: sub.id,
                  anchorDay:
                    sub.nextPayment === values.nextPayment ? sub.anchorDay ?? anchorDay : anchorDay,
                  updatedAt: nowIso,
                }
              : sub,
          ),
        };
      }

      const created: Subscription = {
        id: `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: values.name,
        price: values.price,
        currencyCode: values.currencyCode,
        cycle: values.cycle,
        frequency: values.frequency,
        nextPayment: values.nextPayment,
        startDate: values.startDate,
        anchorDay,
        categoryId: values.categoryId,
        payerId: values.payerId,
        paymentMethodId: values.paymentMethodId,
        autoRenew: values.autoRenew,
        inactive: values.inactive,
        url: values.url,
        notes: values.notes,
        brandColor: values.brandColor,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return {
        ...prev,
        subscriptions: [created, ...prev.subscriptions],
      };
    });

    setModalOpen(false);
    setModalInitial(null);
  }, []);

  const handleToggleInactive = useCallback((id: string) => {
    const nowIso = new Date().toISOString();
    setWorkspace((prev) => ({
      ...prev,
      subscriptions: prev.subscriptions.map((sub) =>
        sub.id === id ? { ...sub, inactive: !sub.inactive, updatedAt: nowIso } : sub,
      ),
    }));
  }, []);

  const handleDeleteSubscription = useCallback((id: string) => {
    setWorkspace((prev) => ({
      ...prev,
      subscriptions: prev.subscriptions.filter((sub) => sub.id !== id),
    }));
  }, []);

  const handleAdvanceCycle = useCallback(
    (id: string) => {
      const nowIso = new Date().toISOString();
      setWorkspace((prev) => ({
        ...prev,
        subscriptions: prev.subscriptions.map((sub) => {
          if (sub.id !== id || sub.cycle === 'onetime') return sub;
          const next = advanceNextPayment(sub, todayIso, true);
          return { ...sub, nextPayment: next, updatedAt: nowIso };
        }),
      }));
    },
    [todayIso],
  );

  const handleQuickAddDraft = useCallback(
    (draft: ParsedSubscriptionDraft) => {
      handleSaveSubscription({
        name: draft.name,
        price: draft.price,
        currencyCode: draft.currencyCode,
        cycle: draft.cycle,
        frequency: draft.frequency,
        nextPayment: draft.nextPayment,
        categoryId: draft.categoryId,
        payerId: draft.payerId,
        paymentMethodId: draft.paymentMethodId,
        autoRenew: draft.autoRenew,
        inactive: false,
        notes: draft.notes || undefined,
        brandColor: draft.brandColor,
      });
    },
    [handleSaveSubscription],
  );

  const handleEditDraftInForm = useCallback((draft: ParsedSubscriptionDraft) => {
    setAuditorOpen(false);
    setModalInitial({
      name: draft.name,
      price: draft.price,
      currencyCode: draft.currencyCode,
      cycle: draft.cycle,
      frequency: draft.frequency,
      nextPayment: draft.nextPayment,
      categoryId: draft.categoryId,
      payerId: draft.payerId,
      paymentMethodId: draft.paymentMethodId,
      autoRenew: draft.autoRenew,
      inactive: false,
      notes: draft.notes,
      brandColor: draft.brandColor,
    });
    setModalOpen(true);
  }, []);

  const handleSaveAuditRecommendations = useCallback((recs: readonly AuditRecommendation[]) => {
    setWorkspace((prev) => ({
      ...prev,
      savedAuditRecommendations: recs,
    }));
  }, []);

  const handleRecordInEzBookkeeping = useCallback(
    async (sub: Subscription, dateOverride?: string) => {
      ledgerAbortRef.current?.abort();
      const controller = new AbortController();
      ledgerAbortRef.current = controller;

      setLedgerFeedbackById((prev) => ({
        ...prev,
        [sub.id]: { state: 'sending', message: 'Recording in ezBookkeeping...' },
      }));

      const outcome = await recordSubscriptionInEzBookkeeping({
        subscription: sub,
        date: dateOverride ?? sub.nextPayment,
        signal: controller.signal,
      });

      if (ledgerAbortRef.current === controller) {
        ledgerAbortRef.current = null;
      }

      if (outcome.status === 'connection-required') {
        // Nimi Center opens automatically; clear card spinner calmly.
        setLedgerFeedbackById((prev) => {
          const next = { ...prev };
          delete next[sub.id];
          return next;
        });
        return;
      }

      if (outcome.status === 'completed') {
        const formatted = formatMoney(
          outcome.entry.amount,
          outcome.entry.currency,
          workspace.currencies,
        );
        setLedgerFeedbackById((prev) => ({
          ...prev,
          [sub.id]: {
            state: 'completed',
            message: `Recorded ${formatted} in ${outcome.entry.accountName} (${outcome.entry.categoryName}).`,
          },
        }));
        return;
      }

      if (outcome.status === 'provider-unavailable' || outcome.status === 'permission-required') {
        setLedgerFeedbackById((prev) => ({
          ...prev,
          [sub.id]: { state: 'notice', message: outcome.message },
        }));
        return;
      }

      setLedgerFeedbackById((prev) => ({
        ...prev,
        [sub.id]: { state: 'error', message: outcome.message },
      }));
    },
    [workspace.currencies],
  );

  return (
    <div className="min-h-screen pb-12">
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        mainCurrency={workspace.mainCurrency}
        currencies={workspace.currencies}
        onMainCurrencyChange={(code) =>
          setWorkspace((prev) => ({ ...prev, mainCurrency: code }))
        }
        resolvedDark={resolvedDark}
        appearance={workspace.appearance}
        onToggleAppearance={() =>
          setWorkspace((prev) => ({
            ...prev,
            appearance: resolvedDark ? 'light' : 'dark',
          }))
        }
        onOpenAuditor={() => setAuditorOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        activeCount={analytics.activeCount}
      />

      <main className="mx-auto max-w-6xl px-4 pt-6 sm:px-6">
        {activeTab === 'subscriptions' && (
          <SubscriptionsView
            workspace={workspace}
            analytics={analytics}
            todayIso={todayIso}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            onToggleMonthlyEquivalent={() =>
              setWorkspace((prev) => ({
                ...prev,
                showMonthlyEquivalent: !prev.showMonthlyEquivalent,
              }))
            }
            onAddClick={() => {
              setModalInitial(null);
              setModalOpen(true);
            }}
            onEditSubscription={(sub) => {
              setModalInitial(sub);
              setModalOpen(true);
            }}
            onToggleInactive={handleToggleInactive}
            onDeleteSubscription={handleDeleteSubscription}
            onAdvanceCycle={handleAdvanceCycle}
            onRecordInEzBookkeeping={(sub) => void handleRecordInEzBookkeeping(sub)}
            ledgerFeedbackById={ledgerFeedbackById}
          />
        )}

        {activeTab === 'calendar' && (
          <CalendarView
            workspace={workspace}
            todayIso={todayIso}
            onToggleWeekStart={() =>
              setWorkspace((prev) => ({
                ...prev,
                weekStartsSunday: !prev.weekStartsSunday,
              }))
            }
            onEditSubscription={(sub) => {
              setModalInitial(sub);
              setModalOpen(true);
            }}
            onRecordInEzBookkeeping={(sub, date) =>
              void handleRecordInEzBookkeeping(sub, date)
            }
            ledgerFeedbackById={ledgerFeedbackById}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsView workspace={workspace} analytics={analytics} />
        )}
      </main>

      <SubscriptionModal
        open={modalOpen}
        workspace={workspace}
        initial={modalInitial}
        onClose={() => {
          setModalOpen(false);
          setModalInitial(null);
        }}
        onSave={handleSaveSubscription}
      />

      <AiAuditorDrawer
        open={auditorOpen}
        workspace={workspace}
        todayIso={todayIso}
        abortNonce={abortNonce}
        onClose={() => setAuditorOpen(false)}
        onSaveAuditRecommendations={handleSaveAuditRecommendations}
        onQuickAddDraft={handleQuickAddDraft}
        onEditDraftInForm={handleEditDraftInForm}
      />

      <SettingsModal
        open={settingsOpen}
        workspace={workspace}
        onClose={() => setSettingsOpen(false)}
        onUpdateWorkspace={setWorkspace}
        onResetStarter={() => setWorkspace(createStarterWorkspace(todayIso))}
      />
    </div>
  );
};
