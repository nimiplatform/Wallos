import type { NimiScopeChangeReason } from '@nimiplatform/app-shell';

export interface WallosShellSnapshotLike {
  readonly revoked?: boolean;
  readonly view?: { readonly viewKey?: string | null } | null;
}

export interface WallosShellTargetLike {
  readonly snapshot?: WallosShellSnapshotLike | null;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface WallosScopeChangeDetailLike {
  readonly scope?: { readonly signal?: AbortSignal; readonly viewKey?: string } | null;
  readonly viewKey?: string | null;
  readonly retained?: boolean;
  readonly reason?: NimiScopeChangeReason | string;
}

export type WallosSessionClearReason = 'revoked' | 'signed-out' | 'session-changed' | 'view-switched';

export interface WallosShellLifecycleHandlers {
  readonly onConnected?: (detail: WallosScopeChangeDetailLike) => void;
  readonly onTransientDisconnect?: (detail: WallosScopeChangeDetailLike) => void;
  readonly onSessionCleared?: (reason: WallosSessionClearReason, epoch: number) => void;
}

export interface WallosShellLifecycleController {
  readonly getAccountEpoch: () => number;
  readonly isCurrentEpoch: (epoch: number) => boolean;
  readonly getActiveViewKey: () => string | null;
  readonly detach: () => void;
}

function normalizeViewKey(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Attaches App Shell 0.28.0 session lifecycle tracking to `<nimi-shell>` with a monotonic
 * `accountEpoch` guard for async AI audit and ezBookkeeping ledger operations.
 * - Immediately enforces late-mount `snapshot.revoked === true`.
 * - Tracks stable `snapshot.view?.viewKey ?? null` (never ephemeral `scope.viewKey`).
 * - Never treats `snapshot.view === null` without `snapshot.revoked === true` as revocation.
 * - Preserves drafts and local Wallos SQLite state across first-time connect (`retained: false`)
 *   and same-view transient disconnects (`retained: true`).
 * - Purges Nimi session-scoped outputs and bound ledger refs on `revoked`, `signed-out`,
 *   `session-changed`, and direct connected `viewKey` switches.
 */
export function attachWallosShellLifecycle(
  shell: WallosShellTargetLike | null,
  handlers: WallosShellLifecycleHandlers = {},
): WallosShellLifecycleController {
  let accountEpoch = 0;
  let activeViewKey: string | null = null;
  let revokedActive = false;

  const clearSession = (reason: WallosSessionClearReason): void => {
    accountEpoch += 1;
    handlers.onSessionCleared?.(reason, accountEpoch);
  };

  if (!shell) {
    return {
      getAccountEpoch: () => accountEpoch,
      isCurrentEpoch: (epoch: number) => epoch === accountEpoch,
      getActiveViewKey: () => activeViewKey,
      detach: () => undefined,
    };
  }

  const syncSnapshot = (snapshot: WallosShellSnapshotLike | null | undefined): void => {
    if (!snapshot) {
      return;
    }
    if (snapshot.revoked === true) {
      if (!revokedActive) {
        revokedActive = true;
        activeViewKey = null;
        clearSession('revoked');
      }
      return;
    }

    revokedActive = false;
    const snapViewKey = normalizeViewKey(snapshot.view?.viewKey);
    // NEVER treat `snapshot.view === null` without `snapshot.revoked === true` as revocation.
    if (snapViewKey === null) {
      return;
    }
    if (activeViewKey !== null && snapViewKey !== activeViewKey) {
      activeViewKey = snapViewKey;
      clearSession('view-switched');
      return;
    }
    activeViewKey = snapViewKey;
  };

  // Late-mount snapshot check before listening for future events.
  syncSnapshot(shell.snapshot);

  const onReadyOrStateChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ readonly snapshot?: WallosShellSnapshotLike | null }>).detail;
    syncSnapshot(detail?.snapshot ?? shell.snapshot);
  };

  const onRevoked = (): void => {
    revokedActive = true;
    activeViewKey = null;
    clearSession('revoked');
  };

  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<WallosScopeChangeDetailLike>).detail;
    if (!detail) {
      return;
    }

    const nextViewKey = normalizeViewKey(detail.viewKey);

    if (detail.reason === 'revoked') {
      revokedActive = true;
      activeViewKey = null;
      clearSession('revoked');
      return;
    }

    if (detail.reason === 'signed-out') {
      revokedActive = false;
      activeViewKey = null;
      clearSession('signed-out');
      return;
    }

    if (detail.reason === 'session-changed') {
      revokedActive = false;
      activeViewKey = nextViewKey;
      clearSession('session-changed');
      return;
    }

    if (detail.scope || detail.reason === 'connected') {
      revokedActive = false;
      if (activeViewKey !== null && nextViewKey !== null && nextViewKey !== activeViewKey) {
        activeViewKey = nextViewKey;
        clearSession('view-switched');
        handlers.onConnected?.(detail);
        return;
      }
      if (nextViewKey !== null) {
        activeViewKey = nextViewKey;
      }
      handlers.onConnected?.(detail);
      return;
    }

    if (detail.reason === 'manual-disconnect') {
      revokedActive = false;
      handlers.onTransientDisconnect?.(detail);
      return;
    }

    revokedActive = false;
    if (activeViewKey !== null && nextViewKey !== null && nextViewKey !== activeViewKey) {
      activeViewKey = nextViewKey;
      clearSession('view-switched');
      return;
    }
    if (nextViewKey !== null) {
      activeViewKey = nextViewKey;
    }
    handlers.onTransientDisconnect?.(detail);
  };

  shell.addEventListener('nimi:ready', onReadyOrStateChange);
  shell.addEventListener('nimi:state-change', onReadyOrStateChange);
  shell.addEventListener('nimi:revoked', onRevoked);
  shell.addEventListener('nimi:scope-change', onScopeChange);

  return {
    getAccountEpoch: () => accountEpoch,
    isCurrentEpoch: (epoch: number) => epoch === accountEpoch,
    getActiveViewKey: () => activeViewKey,
    detach: () => {
      shell.removeEventListener('nimi:ready', onReadyOrStateChange);
      shell.removeEventListener('nimi:state-change', onReadyOrStateChange);
      shell.removeEventListener('nimi:revoked', onRevoked);
      shell.removeEventListener('nimi:scope-change', onScopeChange);
    },
  };
}
