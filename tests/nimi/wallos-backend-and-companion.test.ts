import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  buildPhpIniContent,
  hasUnsafeRawRequestPath,
  isWallosAllowedPublicStaticPath,
  isWallosBlockedStaticPath,
  resolvePhpBinaryPath,
  resolveWallosOverlayStaticFile,
  resolveWallosPublicStaticFile,
  resolveWallosRouterPath,
  WallosBackend,
} from '../../src-electron/backend.js';
import {
  SUBSCRIPTIONS_OPERATIONS,
  SubscriptionsCompanion,
  WALLOS_SUBSCRIPTIONS_INTEGRATION_ID,
  type SubscriptionsIntegrationClient,
} from '../../src-electron/subscriptions-companion.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDir, '..', '..');

function isoDaysFromNow(days: number): string {
  const target = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return target.toISOString().slice(0, 10);
}

function extractCookieHeader(resp: Response): string {
  const raw = typeof resp.headers.getSetCookie === 'function' ? resp.headers.getSetCookie() : [];
  return raw
    .map((entry) => entry.split(';', 1)[0]?.trim() || '')
    .filter(Boolean)
    .join('; ');
}

async function allocateFreeLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Failed to allocate loopback port.'));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function rawHttpGet(
  port: number,
  rawPath: string,
  headers: Record<string, string>,
): Promise<{ readonly status: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'GET',
        path: rawPath,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.once('error', reject);
    req.end();
  });
}

function runPhpSqliteExec(phpBin: string, phpIniPath: string, dbFile: string, sql: string): void {
  const res = spawnSync(
    phpBin,
    [
      '-c',
      phpIniPath,
      '-r',
      '$db = new SQLite3($argv[1]); $db->busyTimeout(5000); if (!$db->exec($argv[2])) { fwrite(STDERR, $db->lastErrorMsg()); exit(1); } $db->close();',
      '--',
      dbFile,
      sql,
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  if (res.status !== 0) {
    throw new Error(`SQLite exec failed: ${res.stderr || res.stdout}`);
  }
}

describe('Real Upstream Wallos PHP + SQLite3 Engine & Subscriptions Companion', () => {
  let tempUserDataDir: string;
  let backend: WallosBackend | undefined;
  let readyPort: number;
  let dbPath: string;
  let apiKey: string;

  beforeAll(async () => {
    tempUserDataDir = await mkdtemp(path.join(os.tmpdir(), 'wallos-nimi-test-'));
    backend = new WallosBackend({
      appRoot,
      userDataDir: tempUserDataDir,
      packaged: false,
      injectNimiOverlay: true,
      autoSetupLocalUser: true,
    });
    const state = await backend.waitForReady();
    readyPort = state.port;
    dbPath = state.dbPath;
    apiKey = state.primaryApiKey;
  });

  afterAll(async () => {
    if (backend) {
      await backend.stopAndWait();
      backend = undefined;
    }
    if (tempUserDataDir) {
      await rm(tempUserDataDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('starts real upstream Wallos PHP + SQLite3, runs migrations, enforces host-key & sensitive-path gates', async () => {
    expect(existsSync(dbPath)).toBe(true);
    expect(apiKey.length).toBeGreaterThanOrEqual(32);

    // Unauthenticated loopback caller (missing x-nimi-host-key) is rejected with 403
    const unauthorized = await fetch(`http://127.0.0.1:${readyPort}/_nimi/api/health`);
    expect(unauthorized.status).toBe(403);

    // Health endpoint verifies real PHP + SQLite + Wallos 6.2.0
    const healthResp = await backend!.apiRequest('/_nimi/api/health');
    expect(healthResp.status).toBe(200);
    const health = (await healthResp.json()) as {
      ok: boolean;
      wallos_version: string;
      php_version: string;
      sqlite_version: string;
      user_count: number;
    };
    expect(health.ok).toBe(true);
    expect(health.wallos_version).toBe('6.2.0');
    expect(health.php_version).toMatch(/^8\.\d+\./u);
    expect(health.sqlite_version).toMatch(/^3\./u);
    expect(health.user_count).toBe(1);

    // Upstream Wallos version API works cleanly with the provisioned local user API key
    const versionResp = await backend!.apiRequest(
      '/api/status/version.php',
      `?api_key=${encodeURIComponent(apiKey)}`,
    );
    expect(versionResp.status).toBe(200);
    const versionJson = (await versionResp.json()) as {
      success: boolean;
      version: string;
      version_number: string;
    };
    expect(versionJson.success).toBe(true);
    expect(versionJson.version_number).toBe('6.2.0');

    // Sensitive files inside wallos-data/ must NEVER be exposed over HTTP even with a valid host key
    for (const blockedPath of ['/db/wallos.db', '/php.ini', '/includes/connect.php', '/.tmp/']) {
      const blockedResp = await backend!.apiRequest(blockedPath);
      expect(blockedResp.status).toBe(403);
    }
  });

  it('creates real subscriptions via Wallos PHP API, persists across full PHP server restart, renders Wallos HTML with Nimi overlay, and serves SubscriptionsCompanion', async () => {
    const dueIn5Days = isoDaysFromNow(5);
    const dueIn18Days = isoDaysFromNow(18);
    const dueIn7Days = isoDaysFromNow(7);

    // 1. Query user's real USD currency ID from Wallos API
    const curResp = await backend!.apiRequest(
      '/api/currencies/get_currencies.php',
      `?api_key=${encodeURIComponent(apiKey)}`,
    );
    expect(curResp.status).toBe(200);
    const curData = (await curResp.json()) as {
      success: boolean;
      main_currency: number;
      currencies: Array<{ id: number; code: string }>;
    };
    expect(curData.success).toBe(true);
    const usdCurrencyId = curData.main_currency;
    expect(usdCurrencyId).toBeGreaterThan(0);

    // 2. Create real subscriptions through upstream Wallos POST /api/subscriptions/set_subscriptions.php
    const addSub = async (fields: Record<string, string>) => {
      const form = new URLSearchParams({
        api_key: apiKey,
        action: 'add',
        currency_id: String(usdCurrencyId),
        payment_method_id: '1',
        payer_user_id: '1',
        category_id: '2',
        ...fields,
      });
      const resp = await backend!.apiRequest('/api/subscriptions/set_subscriptions.php', '', {
        method: 'POST',
        body: form.toString(),
      });
      expect(resp.status).toBe(200);
      return (await resp.json()) as { success: boolean; subscriptionId?: number; message?: string };
    };

    const spotify = await addSub({
      name: 'Spotify Duo',
      price: '14.99',
      cycle: '3',
      frequency: '1',
      next_payment: dueIn5Days,
      notes: 'Shared music plan',
    });
    expect(spotify.success).toBe(true);
    expect(spotify.subscriptionId).toBeGreaterThan(0);

    const github = await addSub({
      name: 'GitHub Pro',
      price: '4.00',
      cycle: '3',
      frequency: '1',
      next_payment: dueIn18Days,
      category_id: '14',
    });
    expect(github.success).toBe(true);

    const pausedVpn = await addSub({
      name: 'Legacy VPN',
      price: '9.99',
      cycle: '3',
      frequency: '1',
      next_payment: dueIn7Days,
      inactive: '1',
    });
    expect(pausedVpn.success).toBe(true);

    // 3. Restart the entire PHP server completely against the same userDataDir to prove SQLite persistence
    await backend!.stopAndWait();
    backend = new WallosBackend({
      appRoot,
      userDataDir: tempUserDataDir,
      packaged: false,
      injectNimiOverlay: true,
      autoSetupLocalUser: true,
    });
    const restarted = await backend.waitForReady();
    expect(restarted.dbPath).toBe(dbPath);
    expect(restarted.primaryApiKey).toBe(apiKey);

    // 4. Verify real upstream Wallos API still returns all persisted subscriptions after restart
    const getResp = await backend.apiRequest(
      '/api/subscriptions/get_subscriptions.php',
      `?api_key=${encodeURIComponent(apiKey)}`,
    );
    expect(getResp.status).toBe(200);
    const getData = (await getResp.json()) as {
      success: boolean;
      subscriptions: Array<{ name: string; price: number; next_payment: string; inactive: number }>;
    };
    expect(getData.success).toBe(true);
    expect(getData.subscriptions.some((s) => s.name === 'Spotify Duo' && Number(s.price) === 14.99)).toBe(true);
    expect(getData.subscriptions.some((s) => s.name === 'GitHub Pro' && Number(s.price) === 4)).toBe(true);
    expect(getData.subscriptions.some((s) => s.name === 'Legacy VPN' && Number(s.inactive) === 1)).toBe(true);

    // 5. Verify full single-user auto-login flow & HTML rendering with Nimi overlay injection
    const rootRedirect = await backend.apiRequest('/', '', {
      headers: { 'x-nimi-forwarded-host': 'wallos.invalid', 'x-forwarded-proto': 'https' },
    });
    expect(rootRedirect.status).toBe(302);
    expect(rootRedirect.headers.get('location')).toContain('login.php');

    const loginAuto = await backend.apiRequest('/login.php', '', {
      headers: { 'x-nimi-forwarded-host': 'wallos.invalid', 'x-forwarded-proto': 'https' },
    });
    expect(loginAuto.status).toBe(302);
    const sessionCookies = extractCookieHeader(loginAuto);
    expect(sessionCookies).toContain('PHPSESSID=');
    expect(sessionCookies).toContain('wallos_login=');

    const dashboardResp = await backend.apiRequest('/', '', {
      headers: {
        cookie: sessionCookies,
        'x-nimi-forwarded-host': 'wallos.invalid',
        'x-forwarded-proto': 'https',
      },
    });
    expect(dashboardResp.status).toBe(200);
    const html = await dashboardResp.text();
    expect(html).toContain('Wallos - Subscription Tracker');
    expect(html).toContain('Spotify Duo');
    expect(html).toContain('/_nimi/nimi-overlay.css');
    expect(html).toContain('/_nimi/nimi-overlay.js');

    // 6. Exercise SubscriptionsCompanion (integration.provide) directly against the live SQLite backend
    const mockIntegration: SubscriptionsIntegrationClient = {
      registerProvider: vi.fn(),
      pollProvider: vi.fn(),
      completeProvider: vi.fn(),
      unregisterProvider: vi.fn(),
    };
    const companion = new SubscriptionsCompanion(mockIntegration, backend);
    const signal = new AbortController().signal;

    const within10Days = (await companion.executeOperation(
      'subscriptions.list_upcoming',
      JSON.stringify({ days_ahead: 10 }),
      signal,
    )) as {
      days_ahead: number;
      count: number;
      total_upcoming_in_main_currency: number;
      upcoming: Array<{ name: string; price: number; next_payment: string; inactive: boolean }>;
    };
    expect(within10Days.days_ahead).toBe(10);
    expect(within10Days.count).toBe(1);
    expect(within10Days.upcoming[0]?.name).toBe('Spotify Duo');
    expect(within10Days.total_upcoming_in_main_currency).toBe(14.99);

    const within30Days = (await companion.executeOperation(
      'subscriptions.list_upcoming',
      JSON.stringify({ days_ahead: 30 }),
      signal,
    )) as {
      count: number;
      total_upcoming_in_main_currency: number;
      upcoming: Array<{ name: string }>;
    };
    expect(within30Days.count).toBe(2);
    expect(within30Days.upcoming.map((u) => u.name)).toEqual(['Spotify Duo', 'GitHub Pro']);
    expect(within30Days.total_upcoming_in_main_currency).toBe(18.99);

    const withInactive = (await companion.executeOperation(
      'subscriptions.list_upcoming',
      JSON.stringify({ days_ahead: 30, include_inactive: true }),
      signal,
    )) as { count: number; upcoming: Array<{ name: string; inactive: boolean }> };
    expect(withInactive.count).toBe(3);
    expect(withInactive.upcoming.some((u) => u.name === 'Legacy VPN' && u.inactive)).toBe(true);

    // 7. Fail-closed input validation guards on SubscriptionsCompanion
    await expect(
      companion.executeOperation('subscriptions.list_upcoming', JSON.stringify({ days_ahead: 0 }), signal),
    ).rejects.toThrow('WALLOS_INVALID_INPUT');
    await expect(
      companion.executeOperation('subscriptions.list_upcoming', JSON.stringify({ days_ahead: 500 }), signal),
    ).rejects.toThrow('WALLOS_INVALID_INPUT');
    await expect(
      companion.executeOperation('subscriptions.list_upcoming', JSON.stringify({ include_inactive: 'yes' }), signal),
    ).rejects.toThrow('WALLOS_INVALID_INPUT');
    await expect(
      companion.executeOperation('subscriptions.list_upcoming', JSON.stringify({ unexpected: true }), signal),
    ).rejects.toThrow('WALLOS_INVALID_INPUT');
    await expect(
      companion.executeOperation('subscriptions.list_upcoming', 'not-json', signal),
    ).rejects.toThrow('WALLOS_INVALID_INPUT');
  });

  it('registers io.github.nimiplatform.wallos.subscriptions.v1 with retryPolicy none, dispatches live poll calls, and unregisters cleanly', async () => {
    const registerProvider = vi.fn().mockResolvedValue({ targetRef: 'target:wallos-subs-1' });
    const unregisterProvider = vi.fn().mockResolvedValue({});
    let resolveCompleted!: () => void;
    const completedPromise = new Promise<void>((resolve) => {
      resolveCompleted = resolve;
    });
    const completeProvider = vi.fn().mockImplementation(async () => {
      resolveCompleted();
      return {};
    });
    let pollCount = 0;

    const integration: SubscriptionsIntegrationClient = {
      registerProvider,
      unregisterProvider,
      completeProvider,
      pollProvider: vi.fn().mockImplementation(async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return {
            calls: [
              {
                callId: 'call-upcoming-1',
                targetRef: 'target:wallos-subs-1',
                consumerRef: 'consumer:ezbookkeeping',
                operation: 'subscriptions.list_upcoming',
                inputJson: JSON.stringify({ days_ahead: 30 }),
              },
            ],
            canceledCallIds: [],
          };
        }
        await completedPromise;
        companion.stop();
        return { calls: [], canceledCallIds: [] };
      }),
    };

    const companion = new SubscriptionsCompanion(integration, backend!);
    await companion.serve();

    expect(registerProvider).toHaveBeenCalledTimes(1);
    const registerArg = registerProvider.mock.calls[0]?.[0];
    expect(registerArg.integrationId).toBe(WALLOS_SUBSCRIPTIONS_INTEGRATION_ID);
    expect(SUBSCRIPTIONS_OPERATIONS.every((op) => op.retryPolicy === 'none' && op.supportsCancel === false)).toBe(true);
    expect(completeProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'call-upcoming-1',
        errorCode: '',
      }),
    );
    const completedPayload = JSON.parse(completeProvider.mock.calls[0]?.[0]?.resultJson ?? '{}') as {
      count?: number;
      upcoming?: Array<{ name: string }>;
    };
    expect(completedPayload.count).toBeGreaterThanOrEqual(2);
    expect(completedPayload.upcoming?.some((u) => u.name === 'Spotify Duo')).toBe(true);
    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target:wallos-subs-1' });
  });

  it('blocks path traversal, private DB/WAL/SHM/session leaks, uploaded PHP execution, and CLI cronjobs in BOTH Electron static resolver and live wallos-router.php', async () => {
    const dataDir = backend!.getDataDir();
    const phpBin = resolvePhpBinaryPath(appRoot, false);
    const phpIniPath = path.join(dataDir, 'php.ini');

    // Plant realistic sensitive files & an uploaded PHP payload inside the live wallos-data dir.
    await writeFile(path.join(dataDir, 'sessions', 'sess_test'), 'SECRET_SESSION_DATA', 'utf8');
    await writeFile(path.join(dataDir, 'db', 'wallos.db-wal'), 'SECRET_WAL_DATA', 'utf8');
    await writeFile(path.join(dataDir, 'db', 'wallos.db-shm'), 'SECRET_SHM_DATA', 'utf8');
    await writeFile(path.join(dataDir, 'db', 'wallos.db-journal'), 'SECRET_JOURNAL_DATA', 'utf8');
    await writeFile(path.join(dataDir, 'images', 'uploads', 'evil.php'), '<?php echo "EVIL_PHP_EXECUTED"; ?>', 'utf8');
    await writeFile(path.join(dataDir, 'images', 'uploads', 'evil.phtml'), '<?php echo "EVIL_PHTML"; ?>', 'utf8');
    await writeFile(path.join(dataDir, 'images', 'uploads', 'evil.phar'), 'EVIL_PHAR', 'utf8');
    await writeFile(path.join(dataDir, 'images', '.hidden-secret'), 'HIDDEN_SECRET', 'utf8');
    await writeFile(path.join(dataDir, 'styles', '.env'), 'SECRET_ENV=1', 'utf8');

    // Attempt creating an in-tree symlink from /images/uploads/ -> /db/wallos.db to verify realpath defense.
    const symlinkPath = path.join(dataDir, 'images', 'uploads', 'sym-leak.png');
    let symlinkCreated = false;
    try {
      await symlink(path.join(dataDir, 'db', 'wallos.db'), symlinkPath, 'file');
      symlinkCreated = true;
    } catch {
      // Windows environments without Developer Mode / SeCreateSymbolicLinkPrivilege may reject file symlinks.
    }

    // 1. Electron static asset resolver (canonicalized allowlist + blocked-path checks)
    const blockedElectronPaths = [
      '/images/..%2fsessions/sess_test',
      '/images/..%2fdb/wallos.db-wal',
      '/images/..%2fdb/wallos.db-shm',
      '/./db/wallos.db',
      '/images/..%5csessions%5csess_test',
      '/styles/..%2fincludes/connect.php',
      '/images/uploads/evil.php',
      '/images/uploads/evil.phtml',
      '/images/uploads/evil.phar',
      '/endpoints/cronjobs/createdatabase.php',
      '/db/wallos.db',
      '/db/wallos.db-wal',
      '/db/wallos.db-shm',
      '/db/wallos.db-journal',
      '/sessions/sess_test',
      '/php.ini',
      '/images/.hidden-secret',
      '/styles/.env',
      '/version.txt',
      '/LICENSE.md',
      '/images/siteicons/wallos.png%00.png',
      '/images/%ZZ',
      ...(symlinkCreated ? ['/images/uploads/sym-leak.png'] : []),
    ];

    for (const attackPath of blockedElectronPaths) {
      expect(resolveWallosPublicStaticFile(dataDir, attackPath), `Electron resolver must reject ${attackPath}`).toBeNull();
    }

    expect(hasUnsafeRawRequestPath('/images/..%2fsessions/sess_test')).toBe(true);
    expect(hasUnsafeRawRequestPath('/images/..%5csessions%5csess_test')).toBe(true);
    expect(hasUnsafeRawRequestPath('/images/siteicons/wallos.png')).toBe(false);
    expect(isWallosBlockedStaticPath('/db/wallos.db-wal')).toBe(true);
    expect(isWallosBlockedStaticPath('/images/.hidden-secret')).toBe(true);
    expect(isWallosAllowedPublicStaticPath('/styles/styles.css')).toBe(true);
    expect(isWallosAllowedPublicStaticPath('/version.txt')).toBe(false);

    // Legitimate public static assets MUST still resolve via Electron static resolver
    expect(resolveWallosPublicStaticFile(dataDir, '/styles/styles.css')).not.toBeNull();
    expect(resolveWallosPublicStaticFile(dataDir, '/scripts/common.js')).not.toBeNull();
    expect(resolveWallosPublicStaticFile(dataDir, '/images/siteicons/wallos.png')).not.toBeNull();
    expect(resolveWallosPublicStaticFile(dataDir, '/webfonts/fa-solid-900.woff2')).not.toBeNull();
    expect(resolveWallosPublicStaticFile(dataDir, '/robots.txt')).not.toBeNull();

    // Overlay static resolver must reject traversal and dotfiles while allowing /_nimi/* assets
    const tempOverlayDir = await mkdtemp(path.join(os.tmpdir(), 'wallos-overlay-sec-'));
    try {
      await mkdir(path.join(tempOverlayDir, '_nimi'), { recursive: true });
      await writeFile(path.join(tempOverlayDir, '_nimi', 'nimi-overlay.js'), 'console.log(1);', 'utf8');
      await writeFile(path.join(tempOverlayDir, '_nimi', '.secret'), 'NO', 'utf8');
      await writeFile(path.join(tempOverlayDir, 'index.html'), '<html></html>', 'utf8');
      expect(resolveWallosOverlayStaticFile(tempOverlayDir, '/_nimi/nimi-overlay.js')).not.toBeNull();
      expect(resolveWallosOverlayStaticFile(tempOverlayDir, '/_nimi/..%2findex.html')).toBeNull();
      expect(resolveWallosOverlayStaticFile(tempOverlayDir, '/_nimi/.secret')).toBeNull();
    } finally {
      await rm(tempOverlayDir, { recursive: true, force: true }).catch(() => undefined);
    }

    // 2. Live PHP 8.5 wallos-router.php with RAW un-normalized HTTP request paths (preserving /./, ..%2f, ..%5c)
    const rawPort = await allocateFreeLoopbackPort();
    const testHostKey = 'wallos-security-regression-test-host-key-0123456789abcdef';
    const routerPath = resolveWallosRouterPath(appRoot, false);
    const rawIniPath = path.join(dataDir, 'php-raw-test.ini');
    await writeFile(rawIniPath, buildPhpIniContent(phpBin, dataDir), 'utf8');

    const rawServer = spawn(
      phpBin,
      ['-c', rawIniPath, '-S', `127.0.0.1:${rawPort}`, '-t', dataDir, routerPath],
      {
        cwd: dataDir,
        stdio: 'pipe',
        windowsHide: true,
        env: {
          ...process.env,
          WALLOS_DOCROOT: dataDir,
          WALLOS_NIMI_HOST_KEY: testHostKey,
          WALLOS_NIMI_OVERLAY: '0',
        },
      },
    );
    rawServer.stdout.on('data', () => {});
    rawServer.stderr.on('data', () => {});

    try {
      // Wait for raw PHP router server to respond on /_nimi/api/health
      let ready = false;
      for (let attempt = 0; attempt < 50; attempt += 1) {
        try {
          const probe = await rawHttpGet(rawPort, '/_nimi/api/health', { 'x-nimi-host-key': testHostKey });
          if (probe.status === 200) {
            ready = true;
            break;
          }
        } catch {
          // Retry until server binds.
        }
        await new Promise((r) => setTimeout(r, 80));
      }
      expect(ready).toBe(true);

      const blockedLivePaths = [
        '/images/..%2fsessions/sess_test',
        '/images/..%2fdb/wallos.db-wal',
        '/images/..%2fdb/wallos.db-shm',
        '/./db/wallos.db',
        '/images/..%5csessions%5csess_test',
        '/styles/..%2fincludes/connect.php',
        '/images/uploads/evil.php',
        '/endpoints/cronjobs/createdatabase.php',
        '/images/uploads/evil.phtml',
        '/images/uploads/evil.phar',
        '/images/.hidden-secret',
        '/styles/.env',
        '/db/wallos.db-wal',
        '/db/wallos.db-shm',
        '/db/wallos.db-journal',
        '/version.txt',
        '/LICENSE.md',
        ...(symlinkCreated ? ['/images/uploads/sym-leak.png'] : []),
      ];

      for (const attackPath of blockedLivePaths) {
        const res = await rawHttpGet(rawPort, attackPath, { 'x-nimi-host-key': testHostKey });
        expect(res.status, `Live wallos-router.php must return 403 for ${attackPath}`).toBe(403);
        expect(res.body).not.toContain('EVIL_PHP_EXECUTED');
        expect(res.body).not.toContain('SECRET_SESSION_DATA');
        expect(res.body).not.toContain('SECRET_WAL_DATA');
        expect(res.body).not.toContain('SECRET_SHM_DATA');
      }

      // Public static assets MUST still return 200 OK
      for (const allowedPath of [
        '/styles/styles.css',
        '/images/siteicons/wallos.png',
        '/webfonts/fa-solid-900.woff2',
        '/robots.txt',
      ]) {
        const okRes = await rawHttpGet(rawPort, allowedPath, { 'x-nimi-host-key': testHostKey });
        expect(okRes.status, `Live wallos-router.php must return 200 for ${allowedPath}`).toBe(200);
        expect(okRes.body.length).toBeGreaterThan(0);
      }
    } finally {
      rawServer.kill();
      await rm(rawIniPath, { force: true }).catch(() => undefined);
    }

    // 3. M1 Companion Auth: when login_disabled = 0, x-nimi-companion: 1 without valid session cookie MUST return 401
    // First obtain a real authenticated PHP session cookie while login_disabled = 1
    const loginAutoResp = await backend!.apiRequest('/login.php', '', {
      headers: { 'x-nimi-forwarded-host': 'wallos.invalid', 'x-forwarded-proto': 'https' },
    });
    expect(loginAutoResp.status).toBe(302);
    const authenticatedSessionCookies = extractCookieHeader(loginAutoResp);
    expect(authenticatedSessionCookies).toContain('PHPSESSID=');

    // Enable password login (login_disabled = 0)
    runPhpSqliteExec(phpBin, phpIniPath, dbPath, 'UPDATE admin SET login_disabled = 0 WHERE id = 1;');
    try {
      // Unauthenticated companion request MUST fail closed with 401
      const unauthCompanionResp = await backend!.apiRequest('/_nimi/api/subscriptions', '', {
        headers: { 'x-nimi-companion': '1' },
      });
      expect(unauthCompanionResp.status).toBe(401);

      // Companion with forged/invalid cookies MUST also fail closed with 401
      const forgedCompanionResp = await backend!.apiRequest('/_nimi/api/subscriptions', '', {
        headers: {
          'x-nimi-companion': '1',
          cookie: 'PHPSESSID=invalid-session-id; wallos_login=local|wrong-token|2',
        },
      });
      expect(forgedCompanionResp.status).toBe(401);

      // SubscriptionsCompanion without forwarded Electron cookies rejects with WALLOS_REQUEST_401
      const mockIntegration: SubscriptionsIntegrationClient = {
        registerProvider: vi.fn(),
        pollProvider: vi.fn(),
        completeProvider: vi.fn(),
        unregisterProvider: vi.fn(),
      };
      const unauthCompanion = new SubscriptionsCompanion(mockIntegration, backend!);
      await expect(
        unauthCompanion.executeOperation('subscriptions.list_upcoming', '{}', new AbortController().signal),
      ).rejects.toThrow('WALLOS_REQUEST_401');

      // SubscriptionsCompanion WITH valid authenticated session cookie forwarded succeeds cleanly
      const authCompanion = new SubscriptionsCompanion(
        mockIntegration,
        backend!,
        () => new Date(),
        async () => authenticatedSessionCookies,
      );
      const authOutcome = (await authCompanion.executeOperation(
        'subscriptions.list_upcoming',
        JSON.stringify({ days_ahead: 30 }),
        new AbortController().signal,
      )) as { count: number; upcoming: Array<{ name: string }> };
      expect(authOutcome.count).toBeGreaterThanOrEqual(2);
      expect(authOutcome.upcoming.some((u) => u.name === 'Spotify Duo')).toBe(true);
    } finally {
      runPhpSqliteExec(phpBin, phpIniPath, dbPath, 'UPDATE admin SET login_disabled = 1 WHERE id = 1;');
    }
  });
});
