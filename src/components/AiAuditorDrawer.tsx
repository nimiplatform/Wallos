import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import { formatMoney } from '@/lib/currency';
import { SLOT_AUDITOR, streamAuditorTurn } from '@/lib/nimi-adapter';
import {
  buildAuditMessages,
  buildSubscriptionParseMessages,
  parseAuditRecommendations,
  parseSubscriptionDraftFromAi,
  type ParsedSubscriptionDraft,
} from '@/lib/nimi-auditor';
import { describeFrequency } from '@/lib/schedule';
import type { AuditRecommendation, WallosWorkspace } from '@/lib/types';

interface AiAuditorDrawerProps {
  readonly open: boolean;
  readonly workspace: WallosWorkspace;
  readonly todayIso: string;
  readonly abortNonce: number;
  readonly onClose: () => void;
  readonly onSaveAuditRecommendations: (recs: readonly AuditRecommendation[]) => void;
  readonly onQuickAddDraft: (draft: ParsedSubscriptionDraft) => void;
  readonly onEditDraftInForm: (draft: ParsedSubscriptionDraft) => void;
}

type AuditorMode = 'audit' | 'parse';

const AUDIT_PRESETS = [
  'Find overlapping services & duplicate cloud storage',
  'Identify monthly plans with strong annual-billing savings',
  'Suggest how to trim 20% from our monthly recurring total',
];

const PARSE_EXAMPLES = [
  'ChatGPT Plus $20 every month billed on the 15th on Visa for Alex',
  'Linear Pro €16 monthly for Maya via PayPal',
  'Fastmail Standard $60 yearly renewing next month on Mastercard',
];

const KIND_BADGE: Record<
  AuditRecommendation['kind'],
  { readonly label: string; readonly bg: string; readonly color: string }
> = {
  overlap: { label: 'Overlap', bg: 'rgba(239, 68, 68, 0.14)', color: '#DC2626' },
  'annual-savings': { label: 'Annual Savings', bg: 'rgba(22, 163, 74, 0.14)', color: '#15803D' },
  unused: { label: 'Review Usage', bg: 'rgba(245, 158, 11, 0.16)', color: '#B45309' },
  optimization: { label: 'Optimization', bg: 'rgba(37, 99, 235, 0.14)', color: '#1D4ED8' },
};

export const AiAuditorDrawer: React.FC<AiAuditorDrawerProps> = ({
  open,
  workspace,
  todayIso,
  abortNonce,
  onClose,
  onSaveAuditRecommendations,
  onQuickAddDraft,
  onEditDraftInForm,
}) => {
  const [mode, setMode] = useState<AuditorMode>('audit');
  const [focusNote, setFocusNote] = useState('');
  const [parsePrompt, setParsePrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamedText, setStreamedText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [recommendations, setRecommendations] = useState<readonly AuditRecommendation[]>(
    workspace.savedAuditRecommendations,
  );
  const [parsedDraft, setParsedDraft] = useState<ParsedSubscriptionDraft | null>(null);
  const [draftAddedNotice, setDraftAddedNotice] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setRecommendations(workspace.savedAuditRecommendations);
  }, [workspace.savedAuditRecommendations]);

  // Abort in-flight AI work cleanly when parent notifies scope loss
  useEffect(() => {
    if (abortNonce > 0 && abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setStreaming(false);
    }
  }, [abortNonce]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const stopStreaming = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreaming(false);
  };

  const handleRunAudit = async () => {
    if (streaming) return;
    setErrorMessage(null);
    setStreamedText('');
    setDraftAddedNotice(null);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setStreaming(true);

    const messages = buildAuditMessages(workspace, focusNote);
    const result = await streamAuditorTurn({
      feature: 'AI Subscription Auditor',
      messages,
      signal: controller.signal,
      onDelta: (_chunk, fullText) => {
        setStreamedText(fullText);
      },
    });

    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }
    setStreaming(false);

    if (result.status === 'connection-required') {
      // Nimi Center opens automatically; keep UI calm without error toast.
      return;
    }
    if (result.status === 'failed') {
      setErrorMessage(result.message);
      return;
    }
    if (result.status === 'completed') {
      const parsed = parseAuditRecommendations(result.text);
      if (parsed.length > 0) {
        setRecommendations(parsed);
        onSaveAuditRecommendations(parsed);
      }
    }
  };

  const handleRunParse = async () => {
    const trimmed = parsePrompt.trim();
    if (streaming || !trimmed) return;
    setErrorMessage(null);
    setStreamedText('');
    setParsedDraft(null);
    setDraftAddedNotice(null);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setStreaming(true);

    const messages = buildSubscriptionParseMessages(workspace, trimmed, todayIso);
    const result = await streamAuditorTurn({
      feature: 'AI Subscription Quick-Add',
      messages,
      signal: controller.signal,
      onDelta: (_chunk, fullText) => {
        setStreamedText(fullText);
      },
    });

    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }
    setStreaming(false);

    if (result.status === 'connection-required') {
      return;
    }
    if (result.status === 'failed') {
      setErrorMessage(result.message);
      return;
    }
    if (result.status === 'completed') {
      const draft = parseSubscriptionDraftFromAi(result.text, workspace, todayIso);
      if (draft) {
        setParsedDraft(draft);
      } else {
        setErrorMessage(
          'Could not extract a structured subscription draft from the model reply. Try including a service name, price, and billing cycle.',
        );
      }
    }
  };

  const handleApplyDraft = () => {
    if (!parsedDraft) return;
    onQuickAddDraft(parsedDraft);
    setDraftAddedNotice(`Added "${parsedDraft.name}" to your subscriptions.`);
    setParsedDraft(null);
    setParsePrompt('');
  };

  const activeCount = workspace.subscriptions.filter(
    (s) => !s.inactive && s.cycle !== 'onetime',
  ).length;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallos-ai-drawer-title"
      data-testid="wallos-ai-auditor-modal"
    >
      <div
        className="flex h-full w-full max-w-xl flex-col border-l shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-card)',
        }}
      >
        {/* Drawer Header with on-demand <nimi-model-pill> */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--border-card)' }}
        >
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{ backgroundColor: 'rgba(var(--main-color-rgb), 0.12)' }}
            >
              <Sparkles className="h-4.5 w-4.5 wallos-accent-text" />
            </span>
            <div>
              <h2 id="wallos-ai-drawer-title" className="text-base font-extrabold">
                AI Subscription Auditor
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                AI-generated insights & parsing — review before saving changes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <nimi-model-pill slot-id={SLOT_AUDITOR} />
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Close AI Auditor"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="border-b px-5 py-3" style={{ borderColor: 'var(--border-card)' }}>
          <div
            className="grid grid-cols-2 gap-1 rounded-xl border p-1"
            style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-card)' }}
          >
            <button
              type="button"
              data-testid="wallos-ai-mode-audit"
              onClick={() => {
                setMode('audit');
                setErrorMessage(null);
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-bold transition-all"
              style={
                mode === 'audit'
                  ? { backgroundColor: 'var(--bg-card)', color: 'var(--main-color)' }
                  : { color: 'var(--text-muted)' }
              }
            >
              Audit Active Spend ({activeCount})
            </button>
            <button
              type="button"
              data-testid="wallos-ai-mode-parse"
              onClick={() => {
                setMode('parse');
                setErrorMessage(null);
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-bold transition-all"
              style={
                mode === 'parse'
                  ? { backgroundColor: 'var(--bg-card)', color: 'var(--main-color)' }
                  : { color: 'var(--text-muted)' }
              }
            >
              Quick-Add from Text
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {mode === 'audit' ? (
            <>
              <div className="space-y-2">
                <label className="block text-xs font-semibold" htmlFor="wallos-ai-focus">
                  Optional Audit Focus
                </label>
                <input
                  id="wallos-ai-focus"
                  data-testid="wallos-ai-focus-input"
                  type="text"
                  value={focusNote}
                  onChange={(e) => setFocusNote(e.target.value)}
                  placeholder="e.g., Check streaming & cloud overlaps or annual discounts..."
                  className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
                />
                <div className="flex flex-wrap gap-1.5">
                  {AUDIT_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setFocusNote(preset)}
                      className="rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors hover:border-[var(--main-color)]"
                      style={{
                        borderColor: 'var(--border-card)',
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="wallos-ai-run-audit-btn"
                  onClick={() => void handleRunAudit()}
                  disabled={streaming || activeCount === 0}
                  className="wallos-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold"
                >
                  {streaming ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>{streaming ? 'Auditing portfolio...' : 'Run Subscription Audit'}</span>
                </button>

                {streaming && (
                  <button
                    type="button"
                    data-testid="wallos-ai-stop-btn"
                    onClick={stopStreaming}
                    className="wallos-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                )}
              </div>

              {errorMessage && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">
                  {errorMessage}
                </div>
              )}

              {recommendations.length > 0 && (
                <div className="space-y-3" data-testid="wallos-ai-recommendations-list">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                      AI Savings Recommendations ({recommendations.length})
                    </h3>
                  </div>
                  {recommendations.map((rec, idx) => {
                    const badge = KIND_BADGE[rec.kind] ?? KIND_BADGE.optimization;
                    return (
                      <div
                        key={rec.id}
                        data-testid="wallos-ai-recommendation-card"
                        className="rounded-xl border p-3.5"
                        style={{
                          borderColor: 'var(--border-card)',
                          backgroundColor: 'var(--bg-subtle)',
                        }}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="tabular-nums text-xs font-extrabold wallos-accent-text">
                              {idx + 1}.
                            </span>
                            <h4 className="text-sm font-bold">{rec.title}</h4>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span
                              className="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                              style={{ backgroundColor: badge.bg, color: badge.color }}
                            >
                              {badge.label}
                            </span>
                            {rec.estimatedSavings && (
                              <span
                                className="tabular-nums rounded-md px-2 py-0.5 text-[11px] font-extrabold"
                                style={{
                                  backgroundColor: 'rgba(22, 163, 74, 0.15)',
                                  color: '#15803D',
                                }}
                              >
                                Save {rec.estimatedSavings}
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                          {rec.description}
                        </p>
                        {rec.relatedSubscriptions.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {rec.relatedSubscriptions.map((subName) => (
                              <span
                                key={subName}
                                className="rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                                style={{
                                  borderColor: 'var(--border-card)',
                                  backgroundColor: 'var(--bg-card)',
                                }}
                              >
                                {subName}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {streamedText && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    Model Output
                  </div>
                  <pre
                    data-testid="wallos-ai-output"
                    className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border p-3 font-mono text-xs leading-relaxed"
                    style={{
                      borderColor: 'var(--border-card)',
                      backgroundColor: 'var(--bg-subtle)',
                    }}
                  >
                    {streamedText}
                  </pre>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="space-y-2">
                <label className="block text-xs font-semibold" htmlFor="wallos-ai-parse-text">
                  Describe a subscription in plain language
                </label>
                <textarea
                  id="wallos-ai-parse-text"
                  data-testid="wallos-ai-parse-input"
                  rows={3}
                  value={parsePrompt}
                  onChange={(e) => setParsePrompt(e.target.value)}
                  placeholder='e.g., "ChatGPT Plus $20 every month billed on the 15th on Visa for Alex"'
                  className="wallos-input w-full rounded-xl px-3 py-2 text-sm"
                />
                <div className="flex flex-wrap gap-1.5">
                  {PARSE_EXAMPLES.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setParsePrompt(example)}
                      className="rounded-lg border px-2 py-1 text-left text-[11px] font-medium transition-colors hover:border-[var(--main-color)]"
                      style={{
                        borderColor: 'var(--border-card)',
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="wallos-ai-parse-btn"
                  onClick={() => void handleRunParse()}
                  disabled={streaming || !parsePrompt.trim()}
                  className="wallos-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold"
                >
                  {streaming ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  <span>{streaming ? 'Parsing...' : 'Parse Subscription Draft'}</span>
                </button>

                {streaming && (
                  <button
                    type="button"
                    data-testid="wallos-ai-stop-btn"
                    onClick={stopStreaming}
                    className="wallos-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                )}
              </div>

              {errorMessage && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">
                  {errorMessage}
                </div>
              )}

              {draftAddedNotice && (
                <div className="flex items-center gap-2 rounded-xl bg-emerald-500/12 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{draftAddedNotice}</span>
                </div>
              )}

              {parsedDraft && (
                <div
                  data-testid="wallos-ai-draft-card"
                  className="space-y-3 rounded-2xl border p-4"
                  style={{
                    borderColor: 'rgba(var(--main-color-rgb), 0.4)',
                    backgroundColor: 'rgba(var(--main-color-rgb), 0.06)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider wallos-accent-text">
                        Ready-to-Save Draft
                      </div>
                      <h3 className="mt-0.5 text-base font-extrabold">{parsedDraft.name}</h3>
                    </div>
                    <div className="tabular-nums text-right">
                      <div className="text-lg font-extrabold">
                        {formatMoney(parsedDraft.price, parsedDraft.currencyCode, workspace.currencies)}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {describeFrequency(parsedDraft.cycle, parsedDraft.frequency)}
                      </div>
                    </div>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <dt style={{ color: 'var(--text-muted)' }}>Next Payment</dt>
                      <dd className="tabular-nums font-semibold">{parsedDraft.nextPayment}</dd>
                    </div>
                    <div>
                      <dt style={{ color: 'var(--text-muted)' }}>Category</dt>
                      <dd className="font-semibold">
                        {workspace.categories.find((c) => c.id === parsedDraft.categoryId)?.name ?? 'Other'}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ color: 'var(--text-muted)' }}>Member</dt>
                      <dd className="font-semibold">
                        {workspace.members.find((m) => m.id === parsedDraft.payerId)?.name ?? 'Primary'}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ color: 'var(--text-muted)' }}>Payment Method</dt>
                      <dd className="font-semibold">
                        {workspace.paymentMethods.find((p) => p.id === parsedDraft.paymentMethodId)?.name ?? 'Default'}
                      </dd>
                    </div>
                  </dl>

                  {parsedDraft.notes && (
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Notes: {parsedDraft.notes}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      data-testid="wallos-ai-apply-draft-btn"
                      onClick={handleApplyDraft}
                      className="wallos-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Subscription
                    </button>
                    <button
                      type="button"
                      data-testid="wallos-ai-edit-draft-btn"
                      onClick={() => onEditDraftInForm(parsedDraft)}
                      className="wallos-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit in Form
                    </button>
                  </div>
                </div>
              )}

              {streamedText && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    Model Output
                  </div>
                  <pre
                    data-testid="wallos-ai-output"
                    className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl border p-3 font-mono text-xs leading-relaxed"
                    style={{
                      borderColor: 'var(--border-card)',
                      backgroundColor: 'var(--bg-subtle)',
                    }}
                  >
                    {streamedText}
                  </pre>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
