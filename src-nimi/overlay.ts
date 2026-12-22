import type { NimiShellElement } from '@nimiplatform/app-shell';
import { attachWallosShellLifecycle, initNimiShellForWallos } from './shell-bootstrap.js';
import {
  describeFrequency,
  fetchLiveWallosSnapshot,
  listEzBookkeepingTargets,
  recordSubscriptionInEzBookkeeping,
  runSubscriptionAuditStream,
  type EzBookkeepingTargetSummary,
  type WallosLiveSnapshot,
} from './subscription-copilot.js';

const AUTH_ONLY_PAGES = new Set([
  'login.php',
  'registration.php',
  'passwordreset.php',
  'totp.php',
  'verifyemail.php',
  'app_login.php',
]);

function isEmbeddedOrAuthPage(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return true;
  }
  if (window.self !== window.top) {
    return true;
  }
  const page = window.location.pathname.split('/').pop()?.toLowerCase() || '';
  return AUTH_ONLY_PAGES.has(page);
}

function isWallosDarkTheme(): boolean {
  const darkLink = document.getElementById('dark-theme') as HTMLLinkElement | null;
  if (darkLink && !darkLink.disabled) {
    return true;
  }
  return document.body?.classList.contains('dark-theme') ?? false;
}

function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function mountSubscriptionCopilotModal(shell: NimiShellElement | null): void {
  if (document.getElementById('wallos-nimi-copilot-root')) {
    return;
  }

  const root = createElement('div');
  root.id = 'wallos-nimi-copilot-root';

  // On-demand floating trigger button — never modifies Wallos's header or navigation chrome.
  const fab = createElement('button', 'wallos-nimi-fab', 'Subscription Copilot');
  fab.type = 'button';
  fab.setAttribute('aria-label', 'Open Nimi Subscription Copilot');
  fab.title = 'Nimi Subscription Copilot (Alt+S)';

  const backdrop = createElement('div', 'wallos-nimi-backdrop');
  backdrop.hidden = true;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'wallos-nimi-dialog-title');

  const panel = createElement('div', 'wallos-nimi-panel');

  const header = createElement('div', 'wallos-nimi-header');
  const titleWrap = createElement('div');
  const title = createElement('h2', 'wallos-nimi-title', 'Subscription Copilot');
  title.id = 'wallos-nimi-dialog-title';
  const subtitle = createElement(
    'p',
    'wallos-nimi-subtitle',
    'Reads live subscriptions from your local Wallos SQLite database on demand.',
  );
  titleWrap.append(title, subtitle);

  const closeBtn = createElement('button', 'wallos-nimi-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close Subscription Copilot');
  header.append(titleWrap, closeBtn);

  const body = createElement('div', 'wallos-nimi-body');
  const summaryBox = createElement('div', 'wallos-nimi-summary');

  // --- Section 1: AI Subscription Auditor ---
  const auditorSection = createElement('section', 'wallos-nimi-section');
  const auditorTitle = createElement('h3', 'wallos-nimi-section-title', 'AI Subscription Auditor');
  const presetsRow = createElement('div', 'wallos-nimi-presets');

  const promptInput = createElement('textarea', 'wallos-nimi-input');
  promptInput.rows = 3;
  promptInput.placeholder =
    'Ask to spot overlapping services, estimate annual-billing savings, or review upcoming renewals...';
  promptInput.setAttribute('aria-label', 'AI Subscription Auditor prompt');

  const actionsRow = createElement('div', 'wallos-nimi-actions');
  const auditBtn = createElement('button', 'wallos-nimi-btn wallos-nimi-btn-primary', 'Run AI Audit');
  auditBtn.type = 'button';
  const cancelBtn = createElement('button', 'wallos-nimi-btn wallos-nimi-btn-secondary', 'Stop');
  cancelBtn.type = 'button';
  cancelBtn.hidden = true;
  const refreshBtn = createElement('button', 'wallos-nimi-btn wallos-nimi-btn-secondary', 'Refresh SQLite');
  refreshBtn.type = 'button';
  actionsRow.append(auditBtn, cancelBtn, refreshBtn);

  const noticeBox = createElement('div', 'wallos-nimi-notice');
  noticeBox.hidden = true;

  const outputBox = createElement('pre', 'wallos-nimi-output');
  outputBox.hidden = true;

  auditorSection.append(auditorTitle, presetsRow, promptInput, actionsRow, noticeBox, outputBox);

  // --- Section 2: ezBookkeeping Ledger Handoff ---
  const ledgerSection = createElement('section', 'wallos-nimi-section wallos-nimi-ledger');
  const ledgerTitle = createElement('h3', 'wallos-nimi-section-title', 'Record in ezBookkeeping');
  const ledgerHelp = createElement(
    'p',
    'wallos-nimi-hint',
    'Pick any live Wallos subscription to record a reviewed expense entry directly into your connected ezBookkeeping ledger.',
  );

  const ledgerGrid = createElement('div', 'wallos-nimi-ledger-controls');
  const subSelect = createElement('select', 'wallos-nimi-control');
  subSelect.setAttribute('aria-label', 'Subscription to record');
  subSelect.setAttribute('data-testid', 'wallos-ezb-subscription-select');

  const dateInput = createElement('input', 'wallos-nimi-control');
  dateInput.type = 'date';
  dateInput.setAttribute('aria-label', 'Payment date');
  dateInput.setAttribute('data-testid', 'wallos-ezb-date-input');

  const targetRow = createElement('div', 'wallos-nimi-ledger-row');
  const targetSelect = createElement('select', 'wallos-nimi-control');
  targetSelect.setAttribute('aria-label', 'ezBookkeeping ledger instance');
  targetSelect.setAttribute('data-testid', 'wallos-ezb-target-select');
  const defaultTargetOpt = createElement('option', undefined, 'Auto-select connected ezBookkeeping ledger');
  defaultTargetOpt.value = '';
  targetSelect.append(defaultTargetOpt);

  const discoverBtn = createElement('button', 'wallos-nimi-btn wallos-nimi-btn-secondary', 'Find Ledgers');
  discoverBtn.type = 'button';
  discoverBtn.setAttribute('data-testid', 'wallos-ezb-discover-btn');
  targetRow.append(targetSelect, discoverBtn);

  const recordRow = createElement('div', 'wallos-nimi-ledger-row');
  const recordBtn = createElement('button', 'wallos-nimi-btn wallos-nimi-btn-accent', 'Record in ezBookkeeping');
  recordBtn.type = 'button';
  recordBtn.setAttribute('data-testid', 'wallos-ezb-record-btn');
  const ledgerStatus = createElement('span', 'wallos-nimi-status');
  ledgerStatus.setAttribute('data-testid', 'wallos-ezb-status');
  recordRow.append(recordBtn, ledgerStatus);

  ledgerGrid.append(subSelect, dateInput);
  ledgerSection.append(ledgerTitle, ledgerHelp, ledgerGrid, targetRow, recordRow);

  body.append(summaryBox, auditorSection, ledgerSection);
  panel.append(header, body);
  backdrop.append(panel);
  root.append(fab, backdrop);
  document.body.append(root);

  let latestSnapshot: WallosLiveSnapshot | null = null;
  let activeAuditAbort: AbortController | null = null;
  let activeLedgerAbort: AbortController | null = null;
  let boundLedgerTargetRef: string | undefined;

  const presetPrompts = [
    {
      label: 'Audit overlaps & savings',
      prompt: 'Audit my active subscriptions for overlapping services, redundant spend, and concrete cost reductions.',
    },
    {
      label: 'Annual vs monthly check',
      prompt: 'Identify which monthly subscriptions are best candidates to switch to annual billing or cancel.',
    },
    {
      label: 'Next 30-day renewals',
      prompt: 'Summarize my upcoming renewals over the next 30 days and flag any large spikes against my budget.',
    },
  ];

  for (const preset of presetPrompts) {
    const chip = createElement('button', 'wallos-nimi-chip', preset.label);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      promptInput.value = preset.prompt;
      promptInput.focus();
    });
    presetsRow.append(chip);
  }

  const syncThemeClass = () => {
    panel.classList.toggle('wallos-nimi-dark', isWallosDarkTheme());
  };

  const setNotice = (message: string | null, isError = false) => {
    if (!message) {
      noticeBox.hidden = true;
      noticeBox.textContent = '';
      noticeBox.classList.remove('wallos-nimi-notice-error');
      return;
    }
    noticeBox.hidden = false;
    noticeBox.textContent = message;
    noticeBox.classList.toggle('wallos-nimi-notice-error', isError);
  };

  const populateSubscriptionSelect = (snapshot: WallosLiveSnapshot) => {
    const previousId = subSelect.value;
    subSelect.replaceChildren();
    if (snapshot.subscriptions.length === 0) {
      const opt = createElement('option', undefined, 'No subscriptions in Wallos yet');
      opt.value = '';
      subSelect.append(opt);
      subSelect.disabled = true;
      recordBtn.disabled = true;
      dateInput.value = new Date().toISOString().slice(0, 10);
      return;
    }
    subSelect.disabled = false;
    recordBtn.disabled = false;
    for (const sub of snapshot.subscriptions) {
      const label = `${sub.name} — ${sub.price.toFixed(2)} ${sub.currencyCode} (${describeFrequency(sub.cycle, sub.frequency)})${sub.inactive ? ' [inactive]' : ''}`;
      const opt = createElement('option', undefined, label);
      opt.value = String(sub.id);
      subSelect.append(opt);
    }
    if (previousId && snapshot.subscriptions.some((s) => String(s.id) === previousId)) {
      subSelect.value = previousId;
    }
    const selected = snapshot.subscriptions.find((s) => String(s.id) === subSelect.value)
      ?? snapshot.subscriptions[0];
    if (selected) {
      dateInput.value = selected.nextPayment || new Date().toISOString().slice(0, 10);
    }
  };

  const renderSummary = (snapshot: WallosLiveSnapshot) => {
    summaryBox.replaceChildren();
    const { symbol, code } = snapshot.mainCurrency;
    const head = createElement(
      'div',
      'wallos-nimi-summary-head',
      `Live Wallos SQLite: ${snapshot.activeCount} active · ${symbol}${snapshot.monthlyTotal.toFixed(2)} ${code}/mo · ${symbol}${snapshot.yearlyTotal.toFixed(2)} ${code}/yr`,
    );
    summaryBox.append(head);

    const active = snapshot.subscriptions.filter((s) => !s.inactive).slice(0, 6);
    if (active.length > 0) {
      const tags = createElement('div', 'wallos-nimi-summary-tags');
      for (const sub of active) {
        tags.append(
          createElement(
            'span',
            'wallos-nimi-tag',
            `${sub.name} (${sub.currencySymbol}${sub.price.toFixed(2)}${sub.nextPayment ? ` · ${sub.nextPayment}` : ''})`,
          ),
        );
      }
      summaryBox.append(tags);
    } else {
      summaryBox.append(
        createElement(
          'div',
          'wallos-nimi-summary-empty',
          'No active subscriptions yet. Add subscriptions in Wallos to audit spend or record renewals in ezBookkeeping.',
        ),
      );
    }
    populateSubscriptionSelect(snapshot);
  };

  const populateTargets = (targets: readonly EzBookkeepingTargetSummary[]) => {
    const prev = targetSelect.value;
    targetSelect.replaceChildren();
    const autoOpt = createElement('option', undefined, 'Auto-select connected ezBookkeeping ledger');
    autoOpt.value = '';
    targetSelect.append(autoOpt);
    for (const target of targets) {
      const statusLabel = !target.available
        ? ' (offline)'
        : target.canRecord
          ? ''
          : ' (permission required)';
      const opt = createElement('option', undefined, `${target.displayName}${statusLabel}`);
      opt.value = target.targetRef;
      targetSelect.append(opt);
    }
    if (prev && targets.some((t) => t.targetRef === prev)) {
      targetSelect.value = prev;
      boundLedgerTargetRef = prev;
    } else if (targets.length === 1 && targets[0]) {
      targetSelect.value = targets[0].targetRef;
      boundLedgerTargetRef = targets[0].targetRef;
    } else {
      targetSelect.value = '';
      boundLedgerTargetRef = undefined;
    }
  };

  const loadSnapshot = async () => {
    summaryBox.textContent = 'Reading live subscriptions from Wallos SQLite...';
    try {
      latestSnapshot = await fetchLiveWallosSnapshot();
      renderSummary(latestSnapshot);
    } catch (error) {
      summaryBox.textContent = error instanceof Error ? error.message : 'Unable to read Wallos subscriptions.';
    }
  };

  const abortActiveWork = () => {
    if (activeAuditAbort) {
      activeAuditAbort.abort();
      activeAuditAbort = null;
    }
    if (activeLedgerAbort) {
      activeLedgerAbort.abort();
      activeLedgerAbort = null;
    }
    auditBtn.disabled = false;
    cancelBtn.hidden = true;
    discoverBtn.disabled = false;
    recordBtn.disabled = !latestSnapshot || latestSnapshot.subscriptions.length === 0;
  };

  const clearNimiSessionScopedState = () => {
    abortActiveWork();
    boundLedgerTargetRef = undefined;
    populateTargets([]);
    ledgerStatus.textContent = '';
    outputBox.hidden = true;
    outputBox.textContent = '';
    setNotice(null);
  };

  const shellLifecycle = attachWallosShellLifecycle(shell, {
    onTransientDisconnect: () => {
      // Abort dropped in-flight network requests while preserving user prompt draft,
      // completed output, and local Wallos SQLite view.
      abortActiveWork();
    },
    onSessionCleared: () => {
      clearNimiSessionScopedState();
    },
  });

  const openModal = () => {
    syncThemeClass();
    backdrop.hidden = false;
    setNotice(null);
    void loadSnapshot();
    promptInput.focus();
  };

  const closeModal = () => {
    abortActiveWork();
    backdrop.hidden = true;
  };

  fab.addEventListener('click', openModal);
  closeBtn.addEventListener('click', closeModal);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      closeModal();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.altKey && (event.key === 's' || event.key === 'S')) {
      event.preventDefault();
      if (backdrop.hidden) openModal();
      else closeModal();
    } else if (event.key === 'Escape' && !backdrop.hidden) {
      closeModal();
    }
  });

  subSelect.addEventListener('change', () => {
    const selected = latestSnapshot?.subscriptions.find((s) => String(s.id) === subSelect.value);
    if (selected?.nextPayment) {
      dateInput.value = selected.nextPayment;
    }
  });

  targetSelect.addEventListener('change', () => {
    boundLedgerTargetRef = targetSelect.value ? targetSelect.value : undefined;
  });

  refreshBtn.addEventListener('click', () => {
    void loadSnapshot();
  });

  cancelBtn.addEventListener('click', () => {
    activeAuditAbort?.abort();
  });

  auditBtn.addEventListener('click', async () => {
    if (activeAuditAbort) return;
    const runEpoch = shellLifecycle.getAccountEpoch();
    setNotice(null);
    if (!latestSnapshot) {
      await loadSnapshot();
      if (!shellLifecycle.isCurrentEpoch(runEpoch) || backdrop.hidden) {
        return;
      }
    }
    if (!latestSnapshot) {
      setNotice('Could not read live Wallos subscriptions.', true);
      return;
    }

    const controller = new AbortController();
    activeAuditAbort = controller;
    auditBtn.disabled = true;
    cancelBtn.hidden = false;
    outputBox.hidden = false;
    outputBox.textContent = 'Running Subscription Audit via Nimi Runtime...';

    try {
      const result = await runSubscriptionAuditStream({
        prompt: promptInput.value,
        snapshot: latestSnapshot,
        signal: controller.signal,
        onDelta: (text) => {
          if (!controller.signal.aborted && shellLifecycle.isCurrentEpoch(runEpoch)) {
            outputBox.textContent = text;
          }
        },
      });

      if (controller.signal.aborted || !shellLifecycle.isCurrentEpoch(runEpoch)) {
        return;
      }

      if (result.status === 'completed') {
        outputBox.textContent = result.text;
      } else if (result.status === 'connection-required') {
        outputBox.hidden = true;
        setNotice(
          'Configure the AI Subscription Auditor model in Nimi Center to run AI audits. Your local Wallos SQLite database stays untouched.',
        );
      } else if (result.status === 'canceled') {
        setNotice('Audit canceled.');
      } else {
        setNotice(result.message, true);
      }
    } catch (error) {
      if (!controller.signal.aborted && shellLifecycle.isCurrentEpoch(runEpoch)) {
        setNotice(error instanceof Error ? error.message : 'AI audit failed.', true);
      }
    } finally {
      if (activeAuditAbort === controller) {
        activeAuditAbort = null;
        auditBtn.disabled = false;
        cancelBtn.hidden = true;
      }
    }
  });

  discoverBtn.addEventListener('click', async () => {
    const reqEpoch = shellLifecycle.getAccountEpoch();
    activeLedgerAbort?.abort();
    const controller = new AbortController();
    activeLedgerAbort = controller;
    discoverBtn.disabled = true;
    ledgerStatus.textContent = 'Checking connected ezBookkeeping ledgers...';
    try {
      const resp = await listEzBookkeepingTargets({ signal: controller.signal });
      if (controller.signal.aborted || !shellLifecycle.isCurrentEpoch(reqEpoch)) {
        return;
      }
      if (!resp.ok) {
        ledgerStatus.textContent = resp.message;
        return;
      }
      populateTargets(resp.targets);
      ledgerStatus.textContent = resp.targets.length > 0
        ? `Found ${resp.targets.length} ezBookkeeping ledger target(s).`
        : 'No ezBookkeeping ledger is currently open in Nimi.';
    } catch (error) {
      if (!controller.signal.aborted && shellLifecycle.isCurrentEpoch(reqEpoch)) {
        ledgerStatus.textContent = error instanceof Error ? error.message : 'Could not query ezBookkeeping targets.';
      }
    } finally {
      if (activeLedgerAbort === controller) {
        activeLedgerAbort = null;
        discoverBtn.disabled = false;
      }
    }
  });

  recordBtn.addEventListener('click', async () => {
    const selected = latestSnapshot?.subscriptions.find((s) => String(s.id) === subSelect.value);
    if (!selected) {
      ledgerStatus.textContent = 'Select a subscription first.';
      return;
    }
    const reqEpoch = shellLifecycle.getAccountEpoch();
    activeLedgerAbort?.abort();
    const controller = new AbortController();
    activeLedgerAbort = controller;
    recordBtn.disabled = true;
    ledgerStatus.textContent = `Recording ${selected.name} in ezBookkeeping...`;
    try {
      const outcome = await recordSubscriptionInEzBookkeeping({
        subscription: selected,
        date: dateInput.value || selected.nextPayment,
        ...(boundLedgerTargetRef !== undefined ? { preferredTargetRef: boundLedgerTargetRef } : {}),
        signal: controller.signal,
      });
      if (controller.signal.aborted || !shellLifecycle.isCurrentEpoch(reqEpoch)) {
        return;
      }
      if (outcome.status === 'completed') {
        boundLedgerTargetRef = outcome.targetRef;
        ledgerStatus.textContent = `Recorded ${outcome.entry.amount.toFixed(2)} ${outcome.entry.currency} in ${outcome.entry.accountName || 'ezBookkeeping'}.`;
      } else if (outcome.status === 'connection-required') {
        ledgerStatus.textContent = 'Connect to Nimi Home to record expenses into ezBookkeeping.';
      } else {
        ledgerStatus.textContent = outcome.message;
      }
    } catch (error) {
      if (!controller.signal.aborted && shellLifecycle.isCurrentEpoch(reqEpoch)) {
        ledgerStatus.textContent = error instanceof Error ? error.message : 'Could not record in ezBookkeeping.';
      }
    } finally {
      if (activeLedgerAbort === controller) {
        activeLedgerAbort = null;
        recordBtn.disabled = !latestSnapshot || latestSnapshot.subscriptions.length === 0;
      }
    }
  });
}

function boot(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || window.self !== window.top) {
    return;
  }
  const shell = initNimiShellForWallos();
  if (!isEmbeddedOrAuthPage()) {
    mountSubscriptionCopilotModal(shell);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
