import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export interface WallosSystemInfo {
  readonly wallos_version: string;
  readonly php_version: string;
  readonly sqlite_version: string;
  readonly user_count: number;
}

export interface WallosBootstrapInfo extends WallosSystemInfo {
  readonly ok: boolean;
  readonly primary_user_id: number;
  readonly primary_api_key: string;
}

export interface WallosBackendOptions {
  readonly appRoot: string;
  readonly userDataDir: string;
  readonly packaged: boolean;
  readonly phpBin?: string;
  readonly injectNimiOverlay?: boolean;
  readonly autoSetupLocalUser?: boolean;
}

export interface WallosReadyState {
  readonly port: number;
  readonly dataDir: string;
  readonly dbPath: string;
  readonly systemInfo: WallosSystemInfo;
  readonly primaryApiKey: string;
}

const FORWARDED_REQUEST_HEADERS = [
  'content-type',
  'accept',
  'accept-language',
  'cookie',
  'range',
  'if-none-match',
  'if-modified-since',
  'x-requested-with',
  'x-csrf-token',
] as const;

const REQUIRED_PHP_EXTENSIONS = [
  'fileinfo',
  'gd',
  'intl',
  'mbstring',
  'pdo_sqlite',
  'sqlite3',
  'curl',
  'openssl',
  'zip',
] as const;

const PROTECTED_STATIC_PREFIXES = [
  '/db/',
  '/.tmp/',
  '/sessions/',
  '/includes/',
  '/migrations/',
  '/libs/',
  '/endpoints/cronjobs/',
] as const;

const PUBLIC_STATIC_ALLOWED_PREFIXES = [
  '/styles/',
  '/scripts/',
  '/images/',
  '/webfonts/',
] as const;

const PUBLIC_STATIC_ALLOWED_EXACT_FILES = new Set<string>([
  '/manifest.json',
  '/favicon.ico',
  '/robots.txt',
  '/service-worker.js',
]);

const BLOCKED_STATIC_EXTENSIONS_RE =
  /\.(?:php|phtml|phar|db|db-wal|db-shm|db-journal|sqlite[a-z0-9_-]*|ini|log|bak|sql)$/iu;

export function isWallosApiPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return lower.startsWith('/api/') || lower.startsWith('/_nimi/api/');
}

function isPathWithinDir(targetPath: string, baseDir: string): boolean {
  const prefix = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  return process.platform === 'win32'
    ? targetPath.toLowerCase().startsWith(prefix.toLowerCase())
    : targetPath.startsWith(prefix);
}

export function hasUnsafeRawRequestPath(urlPathname: string): boolean {
  if (!urlPathname || urlPathname.includes('\0') || urlPathname.includes('\\')) {
    return true;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return true;
  }
  if (!decoded.startsWith('/') || decoded.includes('\0') || decoded.includes('\\') || decoded.includes(':')) {
    return true;
  }
  return decoded.split('/').some((segment) => segment === '..');
}

export function isWallosBlockedStaticPath(canonicalRelPosix: string): boolean {
  if (
    !canonicalRelPosix
    || !canonicalRelPosix.startsWith('/')
    || canonicalRelPosix.includes('\0')
    || canonicalRelPosix.includes('\\')
  ) {
    return true;
  }
  const segments = canonicalRelPosix.split('/');
  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i] ?? '';
    if (seg === '.' || seg === '..' || seg.startsWith('.')) {
      return true;
    }
  }
  const lower = canonicalRelPosix.toLowerCase();
  for (const prefix of PROTECTED_STATIC_PREFIXES) {
    if (lower.startsWith(prefix) || lower === prefix.slice(0, -1)) {
      return true;
    }
  }
  return (
    lower === '/php.ini'
    || lower === '/php-errors.log'
    || lower === '/.wallos-sync-stamp'
    || lower === '/.htaccess'
    || BLOCKED_STATIC_EXTENSIONS_RE.test(lower)
  );
}

export function isWallosAllowedPublicStaticPath(canonicalRelPosix: string): boolean {
  if (isWallosBlockedStaticPath(canonicalRelPosix)) {
    return false;
  }
  const lower = canonicalRelPosix.toLowerCase();
  if (PUBLIC_STATIC_ALLOWED_EXACT_FILES.has(lower)) {
    return true;
  }
  for (const prefix of PUBLIC_STATIC_ALLOWED_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function resolveCanonicalFileInside(
  baseDir: string,
  urlPathname: string,
): { readonly realPath: string; readonly relPosix: string } | null {
  if (hasUnsafeRawRequestPath(urlPathname)) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  let realBase: string;
  try {
    realBase = realpathSync(path.resolve(baseDir));
  } catch {
    return null;
  }
  const resolved = path.resolve(realBase, `.${decoded}`);
  if (!isPathWithinDir(resolved, realBase)) {
    return null;
  }
  let realTarget: string;
  try {
    realTarget = realpathSync(resolved);
  } catch {
    return null;
  }
  if (!isPathWithinDir(realTarget, realBase)) {
    return null;
  }
  try {
    if (!statSync(realTarget).isFile()) {
      return null;
    }
  } catch {
    return null;
  }
  const relFromBase = path.relative(realBase, realTarget);
  if (!relFromBase || relFromBase.startsWith('..') || path.isAbsolute(relFromBase)) {
    return null;
  }
  const relPosix = `/${relFromBase.split(path.sep).join('/')}`;
  return { realPath: realTarget, relPosix };
}

export function resolveWallosPublicStaticFile(baseDir: string, urlPathname: string): string | null {
  const resolved = resolveCanonicalFileInside(baseDir, urlPathname);
  if (!resolved) {
    return null;
  }
  if (!isWallosAllowedPublicStaticPath(resolved.relPosix)) {
    return null;
  }
  return resolved.realPath;
}

export function resolveWallosOverlayStaticFile(baseDir: string, urlPathname: string): string | null {
  const resolved = resolveCanonicalFileInside(baseDir, urlPathname);
  if (!resolved) {
    return null;
  }
  const lower = resolved.relPosix.toLowerCase();
  if (
    !lower.startsWith('/_nimi/')
    || lower.startsWith('/_nimi/api/')
    || isWallosBlockedStaticPath(resolved.relPosix)
  ) {
    return null;
  }
  return resolved.realPath;
}

function escapeIniValue(value: string): string {
  return value.replace(/\\/gu, '/').replace(/"/gu, '\\"');
}

export function resolvePhpBinaryPath(appRoot: string, packaged: boolean, explicitBin?: string): string {
  if (explicitBin && existsSync(explicitBin)) {
    return explicitBin;
  }
  const envBin = process.env.WALLOS_PHP_BIN?.trim();
  if (envBin && existsSync(envBin)) {
    return envBin;
  }

  const exeName = process.platform === 'win32' ? 'php.exe' : 'php';
  if (packaged) {
    const bundled = path.join(process.resourcesPath, 'wallos-runtime', 'php', exeName);
    if (existsSync(bundled)) {
      return bundled;
    }
  }

  const localBundled = path.join(appRoot, '.nimi', 'local', 'php', exeName);
  if (existsSync(localBundled)) {
    return localBundled;
  }

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    if (localAppData) {
      const wingetRoot = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
      if (existsSync(wingetRoot)) {
        try {
          const entries = readdirSync(wingetRoot, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && entry.name.startsWith('PHP.PHP.'))
            .map((entry) => entry.name)
            .sort((a, b) => {
              const a85 = a.includes('8.5') ? 0 : 1;
              const b85 = b.includes('8.5') ? 0 : 1;
              return a85 - b85 || b.localeCompare(a);
            });
          for (const dirName of entries) {
            const candidate = path.join(wingetRoot, dirName, 'php.exe');
            if (existsSync(candidate)) {
              return candidate;
            }
          }
        } catch {
          // Fall through to PATH lookup below.
        }
      }
    }
  } else {
    for (const candidate of ['/opt/homebrew/bin/php', '/usr/local/bin/php', '/usr/bin/php']) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return exeName;
}

export function resolveWallosSourceRoot(appRoot: string, packaged: boolean): string {
  if (packaged) {
    return path.join(process.resourcesPath, 'wallos-runtime', 'wallos');
  }
  return path.join(appRoot, 'upstream-wallos');
}

export function resolveWallosRouterPath(appRoot: string, packaged: boolean): string {
  if (packaged) {
    return path.join(process.resourcesPath, 'wallos-runtime', 'wallos-router.php');
  }
  return path.join(appRoot, 'src-electron', 'wallos-router.php');
}

export function resolveWallosBootstrapPath(appRoot: string, packaged: boolean): string {
  if (packaged) {
    return path.join(process.resourcesPath, 'wallos-runtime', 'wallos-bootstrap.php');
  }
  return path.join(appRoot, 'src-electron', 'wallos-bootstrap.php');
}

export function buildPhpIniContent(phpBin: string, dataDir: string): string {
  const phpDir = path.dirname(phpBin);
  const extDir = path.join(phpDir, 'ext');
  const sessionsDir = path.join(dataDir, 'sessions');
  const lines = [
    '[PHP]',
    'engine = On',
    'output_buffering = 4096',
    'error_reporting = E_ALL & ~E_DEPRECATED',
    'display_errors = Off',
    'display_startup_errors = Off',
    'log_errors = On',
    `error_log = "${escapeIniValue(path.join(dataDir, 'php-errors.log'))}"`,
    `session.save_path = "${escapeIniValue(sessionsDir)}"`,
    'session.gc_maxlifetime = 2592000',
    'memory_limit = 256M',
    'max_execution_time = 60',
    'upload_max_filesize = 32M',
    'post_max_size = 32M',
    'date.timezone = "UTC"',
  ];

  if (existsSync(extDir)) {
    lines.push(`extension_dir = "${escapeIniValue(extDir)}"`);
    for (const ext of REQUIRED_PHP_EXTENSIONS) {
      const extFileName = process.platform === 'win32' ? `php_${ext}.dll` : `${ext}.so`;
      if (existsSync(path.join(extDir, extFileName))) {
        lines.push(`extension=${ext}`);
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

async function allocateLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to allocate loopback port for Wallos PHP server.'));
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

async function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw signal.reason ?? new Error('Aborted');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('Aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function computeSourceStamp(sourceRoot: string): string {
  const versionPath = path.join(sourceRoot, 'version.txt');
  const indexPath = path.join(sourceRoot, 'index.php');
  const versionStat = existsSync(versionPath) ? statSync(versionPath).mtimeMs : 0;
  const indexStat = existsSync(indexPath) ? statSync(indexPath).mtimeMs : 0;
  return `${path.resolve(sourceRoot)}|${versionStat}|${indexStat}`;
}

export class WallosBackend {
  private child?: ChildProcessWithoutNullStreams;
  private childExitPromise?: Promise<void>;
  private readonly lifetime = new AbortController();
  private readonly hostKey = randomBytes(32).toString('hex');
  private readonly ready: Promise<WallosReadyState>;
  private readonly wallosSourceRoot: string;
  private readonly dataDir: string;

  constructor(private readonly options: WallosBackendOptions) {
    this.wallosSourceRoot = resolveWallosSourceRoot(options.appRoot, options.packaged);
    this.dataDir = path.join(options.userDataDir, 'wallos-data');
    this.ready = this.start();
    this.ready.catch(() => this.stop());
  }

  getDataDir(): string {
    return this.dataDir;
  }

  private async prepareDataDir(): Promise<{ dataDir: string; phpIniPath: string; phpBin: string }> {
    if (!existsSync(path.join(this.wallosSourceRoot, 'index.php'))) {
      throw new Error(`Upstream Wallos files not found at ${this.wallosSourceRoot}.`);
    }

    const dataDir = this.dataDir;
    const dbDir = path.join(dataDir, 'db');
    const logosDir = path.join(dataDir, 'images', 'uploads', 'logos');
    const avatarsDir = path.join(logosDir, 'avatars');
    const tmpDir = path.join(dataDir, '.tmp');
    const sessionsDir = path.join(dataDir, 'sessions');

    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    await Promise.all([
      mkdir(dbDir, { recursive: true, mode: 0o700 }),
      mkdir(avatarsDir, { recursive: true, mode: 0o700 }),
      mkdir(tmpDir, { recursive: true, mode: 0o700 }),
      mkdir(sessionsDir, { recursive: true, mode: 0o700 }),
    ]);

    // Sync read-only upstream PHP/assets into the isolated userData docroot once per version/source stamp,
    // strictly preserving user-mutable db/, images/uploads/logos/, .tmp/, and sessions/.
    const stampPath = path.join(dataDir, '.wallos-sync-stamp');
    const expectedStamp = computeSourceStamp(this.wallosSourceRoot);
    let currentStamp = '';
    if (existsSync(stampPath)) {
      try {
        currentStamp = (await readFile(stampPath, 'utf8')).trim();
      } catch {
        currentStamp = '';
      }
    }

    if (currentStamp !== expectedStamp || !existsSync(path.join(dataDir, 'index.php'))) {
      const normalizedSource = path.resolve(this.wallosSourceRoot);
      await cp(normalizedSource, dataDir, {
        recursive: true,
        force: true,
        filter: (src) => {
          const rel = path.relative(normalizedSource, src).replace(/\\/gu, '/');
          if (!rel) return true;
          const lowerRel = rel.toLowerCase();
          if (
            lowerRel === 'db/wallos.db'
            || lowerRel === 'db/setup_token.db'
            || lowerRel === '.tmp'
            || lowerRel.startsWith('.tmp/')
            || lowerRel === 'sessions'
            || lowerRel.startsWith('sessions/')
          ) {
            return false;
          }
          // Preserve any user-uploaded logos while still copying Wallos's built-in wallos.png seed if absent.
          if (lowerRel.startsWith('images/uploads/logos/')) {
            const destPath = path.join(dataDir, rel);
            if (existsSync(destPath)) {
              return false;
            }
          }
          return true;
        },
      });
      await writeFile(stampPath, `${expectedStamp}\n`, 'utf8');
    }

    const phpBin = resolvePhpBinaryPath(this.options.appRoot, this.options.packaged, this.options.phpBin);
    const phpIniPath = path.join(dataDir, 'php.ini');
    await writeFile(phpIniPath, buildPhpIniContent(phpBin, dataDir), { encoding: 'utf8', mode: 0o600 });

    return { dataDir, phpIniPath, phpBin };
  }

  private async runBootstrapScript(
    phpBin: string,
    phpIniPath: string,
    dataDir: string,
    bootstrapPath: string,
  ): Promise<WallosBootstrapInfo> {
    return new Promise<WallosBootstrapInfo>((resolve, reject) => {
      const child = spawn(phpBin, ['-c', phpIniPath, bootstrapPath], {
        cwd: dataDir,
        stdio: 'pipe',
        windowsHide: true,
        env: {
          ...this.buildBasePhpEnv(dataDir),
          WALLOS_AUTO_SETUP: this.options.autoSetupLocalUser === false ? '0' : '1',
        },
      });

      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      const onAbort = () => {
        try {
          child.kill();
        } catch {
          // Ignore kill failure during abort.
        }
        reject(this.lifetime.signal.reason ?? new Error('Wallos bootstrap aborted.'));
      };
      this.lifetime.signal.addEventListener('abort', onAbort, { once: true });

      child.once('error', (error) => {
        this.lifetime.signal.removeEventListener('abort', onAbort);
        reject(new Error(`Failed to execute Wallos PHP bootstrap (${phpBin}): ${error.message}`));
      });

      child.once('exit', (code, signal) => {
        this.lifetime.signal.removeEventListener('abort', onAbort);
        if (code !== 0) {
          reject(
            new Error(
              `Wallos PHP bootstrap failed (${signal || `exit ${String(code)}`}): ${(stderr || stdout).trim()}`,
            ),
          );
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as Partial<WallosBootstrapInfo>;
          if (!parsed?.ok || typeof parsed.wallos_version !== 'string') {
            reject(new Error(`Wallos PHP bootstrap returned invalid JSON: ${stdout.trim()}`));
            return;
          }
          resolve(parsed as WallosBootstrapInfo);
        } catch (parseErr) {
          reject(
            new Error(
              `Could not parse Wallos PHP bootstrap output: ${parseErr instanceof Error ? parseErr.message : String(parseErr)} (${stdout.trim()})`,
            ),
          );
        }
      });
    });
  }

  private buildBasePhpEnv(dataDir: string): Record<string, string | undefined> {
    return {
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      SYSTEMROOT: process.env.SYSTEMROOT,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      TMPDIR: process.env.TMPDIR,
      PATH: process.env.PATH,
      TZ: process.env.TZ,
      WALLOS_DOCROOT: dataDir,
      WALLOS_NIMI_HOST_KEY: this.hostKey,
      WALLOS_NIMI_OVERLAY: this.options.injectNimiOverlay === false ? '0' : '1',
    };
  }

  private async start(): Promise<WallosReadyState> {
    const routerPath = resolveWallosRouterPath(this.options.appRoot, this.options.packaged);
    if (!existsSync(routerPath)) {
      throw new Error(`Wallos PHP router script not found at ${routerPath}.`);
    }
    const bootstrapPath = resolveWallosBootstrapPath(this.options.appRoot, this.options.packaged);
    if (!existsSync(bootstrapPath)) {
      throw new Error(`Wallos PHP bootstrap script not found at ${bootstrapPath}.`);
    }

    const { dataDir, phpIniPath, phpBin } = await this.prepareDataDir();
    this.lifetime.signal.throwIfAborted();

    const bootstrapInfo = await this.runBootstrapScript(phpBin, phpIniPath, dataDir, bootstrapPath);
    this.lifetime.signal.throwIfAborted();

    const port = await allocateLoopbackPort();
    this.lifetime.signal.throwIfAborted();

    const child = spawn(
      phpBin,
      ['-c', phpIniPath, '-S', `127.0.0.1:${port}`, '-t', dataDir, routerPath],
      {
        cwd: dataDir,
        stdio: 'pipe',
        windowsHide: true,
        env: this.buildBasePhpEnv(dataDir),
      },
    );
    this.child = child;
    this.childExitPromise = new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.once('error', () => resolve());
    });

    let stderrTail = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderrTail = `${stderrTail}${text}`.slice(-4096);
    });
    child.stdout.on('data', () => {
      // Drain stdout so the PHP built-in server never blocks on a full pipe.
    });

    let exitedReason = '';
    child.once('error', (error) => {
      exitedReason = `Failed to spawn PHP (${phpBin}): ${error.message}`;
    });
    child.once('exit', (code, signal) => {
      exitedReason = `Wallos PHP server exited unexpectedly (${signal || `code ${String(code)}`}). ${stderrTail.trim()}`;
    });

    const systemInfo = await this.waitForHealth(port, () => exitedReason);
    return {
      port,
      dataDir,
      dbPath: path.join(dataDir, 'db', 'wallos.db'),
      systemInfo,
      primaryApiKey: bootstrapInfo.primary_api_key,
    };
  }

  private async waitForHealth(
    port: number,
    getExitedReason: () => string,
  ): Promise<WallosSystemInfo> {
    const deadline = Date.now() + 30_000;
    const healthUrl = `http://127.0.0.1:${port}/_nimi/api/health`;
    const headers = { 'x-nimi-host-key': this.hostKey };
    let lastError = 'Wallos PHP server did not respond in time.';

    while (Date.now() < deadline) {
      this.lifetime.signal.throwIfAborted();
      const exited = getExitedReason();
      if (exited) {
        throw new Error(exited);
      }

      try {
        const resp = await fetch(healthUrl, {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(5_000)]),
        });
        if (resp.status === 200) {
          const payload = (await resp.json()) as Partial<WallosSystemInfo> & { ok?: boolean };
          if (payload?.ok && typeof payload.wallos_version === 'string') {
            return {
              wallos_version: payload.wallos_version,
              php_version: String(payload.php_version ?? ''),
              sqlite_version: String(payload.sqlite_version ?? ''),
              user_count: Number(payload.user_count ?? 0),
            };
          }
          lastError = 'Wallos /_nimi/api/health returned unexpected payload.';
        } else {
          lastError = `Wallos /_nimi/api/health returned HTTP ${resp.status}`;
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }

      await delay(120, this.lifetime.signal);
    }

    throw new Error(`Wallos PHP backend startup timed out after 30s: ${lastError}`);
  }

  async waitForReady(): Promise<WallosReadyState> {
    return this.ready;
  }

  async waitForPort(): Promise<number> {
    const state = await this.ready;
    return state.port;
  }

  async apiRequest(
    pathname: string,
    search = '',
    init: {
      readonly method?: string;
      readonly body?: string;
      readonly headers?: Record<string, string>;
      readonly signal?: AbortSignal;
    } = {},
  ): Promise<Response> {
    const { port } = await this.ready;
    const signal = init.signal
      ? AbortSignal.any([init.signal, this.lifetime.signal])
      : this.lifetime.signal;
    signal.throwIfAborted();

    const targetUrl = new URL(`http://127.0.0.1:${port}`);
    targetUrl.pathname = pathname;
    targetUrl.search = search;

    const headers = new Headers(init.headers);
    headers.set('x-nimi-host-key', this.hostKey);
    if (init.body !== undefined && !headers.has('content-type')) {
      headers.set('content-type', 'application/x-www-form-urlencoded');
    }

    return fetch(targetUrl, {
      method: init.method ?? 'GET',
      headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal,
      redirect: 'manual',
    });
  }

  async proxyRequest(
    pathname: string,
    search: string,
    request: Request,
    forwardedOrigin: string,
    cookieHeaderOverride?: string,
  ): Promise<Response> {
    const { port } = await this.ready;
    const signal = AbortSignal.any([request.signal, this.lifetime.signal]);
    signal.throwIfAborted();

    const targetUrl = new URL(`http://127.0.0.1:${port}`);
    targetUrl.pathname = pathname;
    targetUrl.search = search;

    const parsedOrigin = new URL(forwardedOrigin);
    const headers = new Headers();
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value) {
        headers.set(name, value);
      }
    }
    if (cookieHeaderOverride) {
      headers.set('cookie', cookieHeaderOverride);
    }
    headers.set('x-nimi-host-key', this.hostKey);
    headers.set('x-nimi-forwarded-host', parsedOrigin.host);
    headers.set('x-forwarded-proto', parsedOrigin.protocol.slice(0, -1));

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null;
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers,
      ...(hasBody ? { body: request.body, duplex: 'half' } : {}),
      signal,
      redirect: 'manual',
    } as RequestInit);

    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete('content-encoding');
    responseHeaders.delete('content-length');
    responseHeaders.delete('transfer-encoding');
    responseHeaders.set('x-content-type-options', 'nosniff');

    // Preserve multiple Set-Cookie headers cleanly for Wallos PHP sessions & remember-me cookies.
    const setCookies = typeof upstream.headers.getSetCookie === 'function'
      ? upstream.headers.getSetCookie()
      : [];
    if (setCookies.length > 0 && !pathname.startsWith('/api/')) {
      responseHeaders.delete('set-cookie');
      for (const cookie of setCookies) {
        responseHeaders.append('set-cookie', cookie);
      }
    }

    const location = responseHeaders.get('location');
    if (location) {
      try {
        const resolved = new URL(location, targetUrl);
        if (resolved.host === targetUrl.host) {
          responseHeaders.set(
            'location',
            `${parsedOrigin.origin}${resolved.pathname}${resolved.search}${resolved.hash}`,
          );
        }
      } catch {
        // Keep relative location header intact.
      }
    }

    if (isWallosApiPath(pathname)) {
      responseHeaders.delete('set-cookie');
      responseHeaders.set('content-security-policy', "sandbox; default-src 'none'");
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  }

  stop(): void {
    if (this.lifetime.signal.aborted) {
      return;
    }
    this.lifetime.abort();
    if (this.child && !this.child.killed) {
      try {
        this.child.kill();
      } catch {
        // Ignore already-exited child errors.
      }
    }
  }

  async stopAndWait(): Promise<void> {
    this.stop();
    if (this.childExitPromise) {
      await Promise.race([
        this.childExitPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
      ]);
    }
  }
}
