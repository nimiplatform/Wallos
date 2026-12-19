import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const upstreamRoot = path.join(appRoot, 'upstream-wallos');

const REQUIRED_UPSTREAM_PATHS = [
  'index.php',
  'subscriptions.php',
  'calendar.php',
  'stats.php',
  'settings.php',
  'login.php',
  'registration.php',
  'version.txt',
  'includes/connect.php',
  'includes/connect_endpoint.php',
  'includes/run_migrations.php',
  'includes/register_user.php',
  'endpoints/cronjobs/createdatabase.php',
  'endpoints/db/migrate.php',
  'api/subscriptions/get_subscriptions.php',
  'api/subscriptions/set_subscriptions.php',
];

for (const rel of REQUIRED_UPSTREAM_PATHS) {
  const full = path.join(upstreamRoot, rel);
  if (!existsSync(full)) {
    throw new Error(`Missing upstream Wallos file: ${full}`);
  }
}

function resolvePhpBin() {
  if (process.env.WALLOS_PHP_BIN && existsSync(process.env.WALLOS_PHP_BIN)) {
    return process.env.WALLOS_PHP_BIN;
  }
  const exeName = process.platform === 'win32' ? 'php.exe' : 'php';
  const localBundled = path.join(appRoot, '.nimi', 'local', 'php', exeName);
  if (existsSync(localBundled)) {
    return localBundled;
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const wingetRoot = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (existsSync(wingetRoot)) {
      const dirs = readdirSync(wingetRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith('PHP.PHP.'))
        .map((d) => d.name)
        .sort((a, b) => (a.includes('8.5') ? 0 : 1) - (b.includes('8.5') ? 0 : 1) || b.localeCompare(a));
      for (const dir of dirs) {
        const candidate = path.join(wingetRoot, dir, 'php.exe');
        if (existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }
  return exeName;
}

const phpBin = resolvePhpBin();
const phpExtDir = path.join(path.dirname(phpBin), 'ext');
const phpArgs = ['-n', '-d', 'error_reporting=E_ALL & ~E_DEPRECATED'];
const windowsExts = ['sqlite3', 'pdo_sqlite', 'gd', 'intl', 'zip', 'curl', 'mbstring', 'openssl', 'fileinfo'];
if (existsSync(phpExtDir)) {
  phpArgs.push('-d', `extension_dir=${phpExtDir}`);
  for (const ext of windowsExts) {
    if (existsSync(path.join(phpExtDir, `php_${ext}.dll`))) {
      phpArgs.push('-d', `extension=${ext}`);
    }
  }
}
phpArgs.push(
  '-r',
  'echo json_encode(["php"=>PHP_VERSION,"sqlite"=>SQLite3::version()["versionString"],"missing"=>array_values(array_filter(["sqlite3","pdo_sqlite","gd","intl","zip","curl","mbstring","openssl","fileinfo"], fn($e)=>!extension_loaded($e)))]);',
);

const probe = spawnSync(phpBin, phpArgs, { cwd: appRoot, encoding: 'utf8', windowsHide: true });
if (probe.status !== 0) {
  throw probe.error || new Error(`PHP runtime verification failed (${phpBin}): ${probe.stderr || probe.stdout}`);
}

const summary = JSON.parse((probe.stdout || '').trim());
if (!summary?.php || !summary?.sqlite) {
  throw new Error(`Unexpected PHP probe output: ${probe.stdout}`);
}
if (Array.isArray(summary.missing) && summary.missing.length > 0) {
  throw new Error(`PHP (${phpBin}) is missing required extensions for Wallos: ${summary.missing.join(', ')}`);
}

process.stdout.write(
  `[wallos] Upstream Wallos runtime verified (PHP ${summary.php}, SQLite ${summary.sqlite}, zero Composer/npm required).\n`,
);
