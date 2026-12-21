import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, open, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { prepareElectronIcons } from './app-icons.mjs';
import { build } from 'esbuild';

const APP_EXECUTABLE_NAME = 'wallos-nimi-shell';
const APP_PRODUCT_NAME = 'Wallos';

function resolveWindowsResourceVersion(appVersion) {
  const semverPattern = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?(?:\+[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/u;
  if (typeof appVersion !== 'string' || !semverPattern.test(appVersion)) {
    throw new Error(`Windows production packaging requires an exact semantic App version: ${String(appVersion)}`);
  }
  const coreComponents = appVersion.split(/[+-]/u, 1)[0].split('.');
  if (coreComponents.some((component) => BigInt(component) > 65535n)) {
    throw new Error(`Windows production packaging requires App version core components in the 0..65535 range: ${appVersion}`);
  }
  return `${coreComponents.join('.')}.0`;
}

function resolvePhpDirectoryForPackaging(appRoot) {
  const exeName = process.platform === 'win32' ? 'php.exe' : 'php';
  if (process.env.WALLOS_PHP_BIN && existsSync(process.env.WALLOS_PHP_BIN)) {
    return path.dirname(process.env.WALLOS_PHP_BIN);
  }
  const localDir = path.join(appRoot, '.nimi', 'local', 'php');
  if (existsSync(path.join(localDir, exeName))) {
    return localDir;
  }
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const wingetRoot = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
    if (existsSync(wingetRoot)) {
      const dirs = readdirSync(wingetRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith('PHP.PHP.'))
        .map((d) => d.name)
        .sort((a, b) => (a.includes('8.5') ? 0 : 1) - (b.includes('8.5') ? 0 : 1) || b.localeCompare(a));
      for (const dir of dirs) {
        const candidateDir = path.join(wingetRoot, dir);
        if (existsSync(path.join(candidateDir, 'php.exe'))) {
          return candidateDir;
        }
      }
    }
  }
  throw new Error('Could not locate PHP 8.5 installation to bundle inside the Electron production package.');
}

function resolveMacosPhpDirectoryForPackaging(appRoot) {
  const envDir = process.env.NIMI_MACOS_PHP_DIR?.trim();
  if (envDir) {
    const resolvedEnvDir = path.resolve(envDir);
    if (!existsSync(path.join(resolvedEnvDir, 'php'))) {
      throw new Error(
        `NIMI_MACOS_PHP_DIR does not contain an executable "php" binary: ${resolvedEnvDir}`,
      );
    }
    return resolvedEnvDir;
  }
  const localDir = path.join(appRoot, '.nimi', 'local', 'php');
  if (existsSync(path.join(localDir, 'php'))) {
    return localDir;
  }
  throw new Error(
    'macOS (darwin-arm64) production packaging requires a self-contained portable arm64 PHP runtime directory '
      + 'containing a "php" binary and required extensions '
      + '(fileinfo, gd, intl, mbstring, pdo_sqlite, sqlite3, curl, openssl, zip). '
      + 'Set NIMI_MACOS_PHP_DIR or stage the portable runtime at .nimi/local/php before packaging.',
  );
}

function escapeIniValue(value) {
  return value.replace(/\\/gu, '/').replace(/"/gu, '\\"');
}

async function probeStagedPhpExtensions(stagedPhpBin, stagingRoot, requiredExtensions, isWindows) {
  const stagedPhpDir = path.dirname(stagedPhpBin);
  const stagedExtDir = path.join(stagedPhpDir, 'ext');
  const iniLines = [
    '[PHP]',
    'display_errors = Off',
    'display_startup_errors = On',
    'error_reporting = E_ALL & ~E_DEPRECATED',
  ];
  if (existsSync(stagedExtDir)) {
    iniLines.push(`extension_dir = "${escapeIniValue(stagedExtDir)}"`);
    for (const ext of requiredExtensions) {
      const extFileName = isWindows ? `php_${ext}.dll` : `${ext}.so`;
      if (existsSync(path.join(stagedExtDir, extFileName))) {
        iniLines.push(`extension=${ext}`);
      }
    }
  }
  const probeIniPath = path.join(stagingRoot, 'staged-php-probe.ini');
  await writeFile(probeIniPath, `${iniLines.join('\n')}\n`, 'utf8');

  const systemRoot = process.env.SYSTEMROOT || 'C:\\Windows';
  const cleanEnv = isWindows
    ? {
        SYSTEMROOT: systemRoot,
        TEMP: process.env.TEMP || stagingRoot,
        TMP: process.env.TMP || stagingRoot,
        PATH: `${path.join(systemRoot, 'System32')};${systemRoot}`,
      }
    : {
        HOME: process.env.HOME || stagingRoot,
        TMPDIR: process.env.TMPDIR || stagingRoot,
        PATH: '/usr/bin:/bin',
      };

  const result = await new Promise((resolve, reject) => {
    const child = spawn(stagedPhpBin, ['-n', '-c', probeIniPath, '-m'], {
      cwd: stagedPhpDir,
      stdio: 'pipe',
      windowsHide: true,
      env: cleanEnv,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      resolve({ code, signal, stdout, stderr });
    });
  });

  if (result.code !== 0) {
    throw new Error(
      `Staged PHP probe failed (${result.signal || `exit ${String(result.code)}`}): ${(result.stderr || result.stdout).trim()}`,
    );
  }

  if (/unable to load dynamic library|php startup:/iu.test(result.stderr)) {
    throw new Error(`Staged PHP reported extension startup errors:\n${result.stderr.trim()}`);
  }

  const loadedModules = new Set();
  let inModulesSection = false;
  for (const rawLine of result.stdout.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line === '[PHP Modules]') {
      inModulesSection = true;
      continue;
    }
    if (line.startsWith('[')) {
      inModulesSection = false;
      continue;
    }
    if (inModulesSection && line) {
      loadedModules.add(line.toLowerCase());
    }
  }

  const missingLoaded = requiredExtensions.filter((ext) => !loadedModules.has(ext.toLowerCase()));
  if (missingLoaded.length > 0) {
    throw new Error(
      `Staged PHP (${stagedPhpBin}) failed to load required extensions: ${missingLoaded.join(', ')}.`
        + (result.stderr.trim() ? `\nstderr: ${result.stderr.trim()}` : ''),
    );
  }
}

const MACOS_BUILD = process.platform === 'darwin' && process.arch === 'arm64';
const NATIVE_PLATFORM = MACOS_BUILD ? 'darwin' : 'win32';
const NATIVE_ARCH = MACOS_BUILD ? 'arm64' : 'x64';
const NATIVE_BINDING_PACKAGE = MACOS_BUILD
  ? '@nimiplatform/kit-protected-local-darwin-arm64'
  : '@nimiplatform/kit-protected-local-win32-x64';
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputRoot = path.join(appRoot, 'dist-electron-package');
const requireFromApp = createRequire(path.join(appRoot, 'package.json'));

if (!MACOS_BUILD && (process.platform !== 'win32' || process.arch !== 'x64')) {
  throw new Error('Electron production packaging requires a windows-x86_64 or macos-aarch64 build host.');
}

const appPackage = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8'));
const APP_VERSION = appPackage.version;
const RESOURCE_VERSION = MACOS_BUILD ? APP_VERSION : resolveWindowsResourceVersion(APP_VERSION);
for (const sectionName of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
  if (Object.hasOwn(appPackage[sectionName] || {}, NATIVE_BINDING_PACKAGE)) {
    throw new Error('The protected native binding must arrive through the Kit optional dependency.');
  }
}

const electronPackage = JSON.parse(await readFile(requireFromApp.resolve('electron/package.json'), 'utf8'));
const kitEntry = requireFromApp.resolve('@nimiplatform/kit/shell/electron/main');
const kitRoot = await findPackageRoot(kitEntry, '@nimiplatform/kit');
const kitPackage = JSON.parse(await readFile(path.join(kitRoot, 'package.json'), 'utf8'));
if (!Object.hasOwn(kitPackage.optionalDependencies || {}, NATIVE_BINDING_PACKAGE)) {
  throw new Error('Kit does not declare the current-platform protected native binding as optional.');
}
const requireFromKit = createRequire(path.join(kitRoot, 'package.json'));
const nativeEntry = requireFromKit.resolve(NATIVE_BINDING_PACKAGE);
const nativePackageRoot = await findPackageRoot(nativeEntry, NATIVE_BINDING_PACKAGE);

await rm(outputRoot, { recursive: true, force: true });
const stagingParent = path.join(appRoot, '.nimi', 'local', 'build');
await mkdir(stagingParent, { recursive: true });
const stagingRoot = await realpath(await mkdtemp(path.join(stagingParent, 'electron-')));
const productionSourceRoot = path.join(stagingRoot, 'app');
const packagerTempRoot = path.join(stagingRoot, 'packager');
let packageCompleted = false;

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
];

const WINDOWS_PHP_REQUIRED_EXTS = new Set(
  REQUIRED_PHP_EXTENSIONS.map((ext) => `php_${ext}.dll`),
);

try {
  const icons = prepareElectronIcons(appRoot, { required: true });
  const mainBundlePath = path.join(appRoot, 'dist-electron/main.js');
  await build({
    entryPoints: [path.join(appRoot, 'src-electron/main.ts')],
    outfile: mainBundlePath,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: ['electron', 'original-fs', 'sharp', 'wlipsync', '@nimiplatform/kit-protected-local-win32-x64', '@nimiplatform/kit-protected-local-darwin-arm64'],
    banner: {
      js: "import { createRequire as __nimiCreateRequire } from 'node:module'; const require = __nimiCreateRequire(import.meta.url);",
    },
    define: { __NIMI_ELECTRON_PRODUCTION__: 'true' },
    logLevel: 'silent',
  });
  await verifyNodeSyntax(mainBundlePath);

  const rendererDist = path.join(appRoot, 'dist', 'renderer');
  await realpath(path.join(rendererDist, '_nimi', 'nimi-overlay.js'));
  await realpath(path.join(appRoot, 'dist-electron', 'preload.cjs'));
  const preloadCheck = await build({
    entryPoints: [path.join(appRoot, 'src-electron/preload.cts')],
    outfile: path.join(stagingRoot, 'preload-check.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['electron'],
    metafile: true,
    write: false,
    logLevel: 'silent',
  });
  for (const output of Object.values(preloadCheck.metafile?.outputs || {})) {
    for (const imp of output.imports || []) {
      if (imp.external && imp.path.startsWith('@nimiplatform/')) {
        throw new Error(`Electron preload bundle must not retain external Nimi import: ${imp.path}`);
      }
    }
  }

  await mkdir(path.join(productionSourceRoot, 'dist-electron'), { recursive: true });
  const productionManifest = {
    name: appPackage.name,
    version: APP_VERSION,
    type: 'module',
    main: 'dist-electron/main.js',
    ...(appPackage.license ? { license: appPackage.license } : {}),
    ...(appPackage.author ? { author: appPackage.author } : {}),
  };
  await writeFile(path.join(productionSourceRoot, 'package.json'), `${JSON.stringify(productionManifest, null, 2)}\n`);
  await cp(rendererDist, path.join(productionSourceRoot, 'dist', 'renderer'), { recursive: true, force: false });
  await copyFile(path.join(appRoot, 'LICENSE'), path.join(productionSourceRoot, 'LICENSE'));
  await copyFile(mainBundlePath, path.join(productionSourceRoot, 'dist-electron', 'main.js'));
  await copyFile(path.join(appRoot, 'dist-electron', 'preload.cjs'), path.join(productionSourceRoot, 'dist-electron', 'preload.cjs'));
  await copyFile(icons.png, path.join(productionSourceRoot, 'dist-electron', 'app-icon.png'));
  await copyFile(icons.macPng, path.join(productionSourceRoot, 'dist-electron', 'app-icon-macos.png'));
  await copyFile(icons.ico, path.join(productionSourceRoot, 'dist-electron', 'app-icon.ico'));

  const installedNativePackage = path.join(productionSourceRoot, 'node_modules', ...NATIVE_BINDING_PACKAGE.split('/'));
  const nativeDestination = MACOS_BUILD
    ? path.join(stagingRoot, 'nimi-native', 'protected-local')
    : installedNativePackage;
  await mkdir(path.dirname(nativeDestination), { recursive: true });
  await cp(nativePackageRoot, nativeDestination, { recursive: true, dereference: true, force: false });

  // Stage self-contained upstream Wallos PHP + SQLite3 runtime as extraResource
  const wallosRuntimeResource = path.join(stagingRoot, 'wallos-runtime');
  const wallosAppResource = path.join(wallosRuntimeResource, 'wallos');
  const wallosPhpResource = path.join(wallosRuntimeResource, 'php');
  await mkdir(wallosAppResource, { recursive: true });
  await mkdir(wallosPhpResource, { recursive: true });

  await copyFile(
    path.join(appRoot, 'src-electron', 'wallos-router.php'),
    path.join(wallosRuntimeResource, 'wallos-router.php'),
  );
  await copyFile(
    path.join(appRoot, 'src-electron', 'wallos-bootstrap.php'),
    path.join(wallosRuntimeResource, 'wallos-bootstrap.php'),
  );

  await cp(path.join(appRoot, 'upstream-wallos'), wallosAppResource, {
    recursive: true,
    dereference: true,
    filter: (sourcePath) => {
      const normalized = sourcePath.replace(/\\/gu, '/');
      const base = path.basename(sourcePath);
      if (base === '.git' || base === '.github' || base === 'Thumbs.db' || base === 'wallos.db' || base === 'setup_token.db') {
        return false;
      }
      if (normalized.endsWith('/.tmp')) {
        return false;
      }
      return true;
    },
  });

  if (!MACOS_BUILD) {
    const phpSourceDir = resolvePhpDirectoryForPackaging(appRoot);
    const phpEntries = await readdir(phpSourceDir, { withFileTypes: true });
    for (const entry of phpEntries) {
      if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (lower === 'php.exe' || lower === 'license.txt' || lower.endsWith('.dll')) {
          await copyFile(path.join(phpSourceDir, entry.name), path.join(wallosPhpResource, entry.name));
        }
      }
    }
    const stagedPhpExe = path.join(wallosPhpResource, 'php.exe');
    if (!existsSync(stagedPhpExe)) {
      throw new Error(`Windows PHP staging failed: php.exe was not found in ${phpSourceDir}.`);
    }
    const phpExtSrc = path.join(phpSourceDir, 'ext');
    const phpExtDst = path.join(wallosPhpResource, 'ext');
    await mkdir(phpExtDst, { recursive: true });
    const missingExtDlls = [];
    for (const extFile of WINDOWS_PHP_REQUIRED_EXTS) {
      const candidate = path.join(phpExtSrc, extFile);
      if (!existsSync(candidate)) {
        missingExtDlls.push(extFile);
      } else {
        await copyFile(candidate, path.join(phpExtDst, extFile));
      }
    }
    if (missingExtDlls.length > 0) {
      throw new Error(
        `Missing required Windows PHP extension DLL(s) in ${phpExtSrc}: ${missingExtDlls.join(', ')}`,
      );
    }
    await probeStagedPhpExtensions(stagedPhpExe, stagingRoot, REQUIRED_PHP_EXTENSIONS, true);
  } else {
    const macosPhpSourceDir = resolveMacosPhpDirectoryForPackaging(appRoot);
    await cp(macosPhpSourceDir, wallosPhpResource, {
      recursive: true,
      dereference: true,
      force: false,
    });
    const stagedPhpBin = path.join(wallosPhpResource, 'php');
    if (!existsSync(stagedPhpBin)) {
      throw new Error(`macOS PHP staging failed: php binary was not found in ${macosPhpSourceDir}.`);
    }
    await probeStagedPhpExtensions(stagedPhpBin, stagingRoot, REQUIRED_PHP_EXTENSIONS, false);
  }

  await mkdir(packagerTempRoot, { recursive: true });

  const cachedElectronZipDir = await findCachedElectronZipDir(electronPackage.version, NATIVE_PLATFORM, NATIVE_ARCH);
  const packagePaths = await packager({
    dir: productionSourceRoot,
    icon: MACOS_BUILD ? icons.icns : icons.ico,
    platform: NATIVE_PLATFORM,
    arch: NATIVE_ARCH,
    appBundleId: 'ai.nimi.apps.io.github.nimiplatform.wallos',
    name: APP_EXECUTABLE_NAME,
    executableName: APP_EXECUTABLE_NAME,
    appVersion: RESOURCE_VERSION,
    buildVersion: RESOURCE_VERSION,
    electronVersion: electronPackage.version,
    ...(cachedElectronZipDir ? { electronZipDir: cachedElectronZipDir } : {}),
    out: outputRoot,
    tmpdir: packagerTempRoot,
    overwrite: false,
    asar: { unpack: '*.{node,dylib,dll}' },
    extraResource: MACOS_BUILD
      ? [path.join(stagingRoot, 'nimi-native'), wallosRuntimeResource]
      : [wallosRuntimeResource],
    prune: false,
    quiet: true,
    derefSymlinks: true,
    ...(MACOS_BUILD ? {
      osxSign: {
        identity: '-',
        identityValidation: false,
        preAutoEntitlements: false,
        preEmbedProvisioningProfile: false,
        strictVerify: true,
        continueOnError: false,
        optionsForFile: () => ({ entitlements: [], hardenedRuntime: false, timestamp: 'none' }),
      },
    } : {}),
    beforeAsar: [async ({ buildPath }) => {
      const packagedManifestPath = path.join(buildPath, 'package.json');
      const packagedManifest = JSON.parse(await readFile(packagedManifestPath, 'utf8'));
      packagedManifest.version = APP_VERSION;
      await writeFile(packagedManifestPath, `${JSON.stringify(packagedManifest, null, 2)}\n`);
    }],
    win32metadata: {
      ...(appPackage.author ? {} : { CompanyName: APP_PRODUCT_NAME }),
      ProductName: APP_PRODUCT_NAME,
      FileDescription: APP_PRODUCT_NAME,
      InternalName: APP_EXECUTABLE_NAME,
      OriginalFilename: `${APP_EXECUTABLE_NAME}.exe`,
      'requested-execution-level': 'asInvoker',
    },
  });

  if (!Array.isArray(packagePaths) || packagePaths.length !== 1) {
    throw new Error('Electron packager returned an ambiguous production package.');
  }
  const expectedPackageRoot = path.join(outputRoot, `${APP_EXECUTABLE_NAME}-${NATIVE_PLATFORM}-${NATIVE_ARCH}`);
  if (path.resolve(packagePaths[0]).toLowerCase() !== path.resolve(expectedPackageRoot).toLowerCase()) {
    throw new Error('Electron packager returned an unexpected production package path.');
  }
  await realpath(MACOS_BUILD
    ? path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.app`, 'Contents', 'MacOS', APP_EXECUTABLE_NAME)
    : path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.exe`));
  const resourcesRoot = MACOS_BUILD
    ? path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.app`, 'Contents', 'Resources')
    : path.join(expectedPackageRoot, 'resources');
  await assertCleanAppBundle(resourcesRoot);
  packageCompleted = true;
  process.stdout.write(`[nimi-app] Electron production package: ${expectedPackageRoot}\n`);
} finally {
  const cleanupTasks = [rm(stagingRoot, { recursive: true, force: true })];
  if (!packageCompleted) cleanupTasks.push(rm(outputRoot, { recursive: true, force: true }));
  await Promise.all(cleanupTasks);
}

async function verifyNodeSyntax(scriptPath) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--check', scriptPath], { stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) { resolve(); return; }
      reject(new Error(`Node syntax check failed for ${scriptPath} (${signal || `exit ${String(code)}`}).`));
    });
  });
}

async function listAsarPaths(asarPath) {
  const handle = await open(asarPath, 'r');
  try {
    const headerPrefix = Buffer.alloc(16);
    const prefixRead = await handle.read(headerPrefix, 0, 16, 0);
    if (prefixRead.bytesRead !== 16) throw new Error('Invalid app.asar header.');
    const jsonLength = headerPrefix.readUInt32LE(12);
    if (jsonLength === 0 || jsonLength > 64 * 1024 * 1024) throw new Error('Invalid app.asar header length.');
    const jsonBuffer = Buffer.alloc(jsonLength);
    const jsonRead = await handle.read(jsonBuffer, 0, jsonLength, 16);
    if (jsonRead.bytesRead !== jsonLength) throw new Error('Truncated app.asar header.');
    const root = JSON.parse(jsonBuffer.toString('utf8'));
    const entries = [];
    const walk = (node, prefix) => {
      for (const [name, child] of Object.entries(node?.files || {})) {
        const next = prefix ? `${prefix}/${name}` : name;
        if (child && typeof child === 'object' && child.files) walk(child, next);
        else entries.push(next);
      }
    };
    walk(root, '');
    return entries;
  } finally {
    await handle.close();
  }
}

async function listTreePaths(rootDir, prefix = '') {
  let items;
  try {
    items = await readdir(rootDir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const paths = [];
  for (const item of items) {
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) paths.push(...(await listTreePaths(path.join(rootDir, item.name), rel)));
    else paths.push(rel);
  }
  return paths;
}

async function assertCleanAppBundle(resourcesRoot) {
  const asarPaths = await listAsarPaths(path.join(resourcesRoot, 'app.asar'));
  const unpackedPaths = await listTreePaths(path.join(resourcesRoot, 'app.asar.unpacked'));
  const allPaths = [...asarPaths, ...unpackedPaths];
  const forbiddenPatterns = [
    /(?:^|\/)@electron-internal(?:\/|$)/,
    /(?:^|\/)node_modules\/typescript(?:\/|$)/,
    /(?:^|\/)@img\/sharp-/,
    ...(MACOS_BUILD
      ? [/\.dll$/i, /(?:^|\/)kit-protected-local-win32-x64(?:\/|$)/, /win32-x64.*\.node$/i, /linux-.*\.node$/i]
      : [/\.dylib$/i, /(?:^|\/)kit-protected-local-darwin-arm64(?:\/|$)/, /darwin-arm64.*\.node$/i, /linux-.*\.node$/i]),
  ];
  for (const entryPath of allPaths) {
    for (const pattern of forbiddenPatterns) {
      if (pattern.test(entryPath)) {
        throw new Error(`Unexpected contaminated payload entry in Electron bundle: ${entryPath}`);
      }
    }
  }
}

async function findCachedElectronZipDir(version, platform, arch) {
  if (process.env.ELECTRON_ZIP_DIR) {
    return process.env.ELECTRON_ZIP_DIR;
  }
  const zipName = `electron-v${version}-${platform}-${arch}.zip`;
  const cacheRoot = process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || '', 'electron', 'Cache')
    : process.platform === 'darwin'
      ? path.join(process.env.HOME || '', 'Library', 'Caches', 'electron')
      : path.join(process.env.XDG_CACHE_HOME || path.join(process.env.HOME || '', '.cache'), 'electron');
  let entries;
  try {
    entries = await readdir(cacheRoot, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name === zipName) {
      return cacheRoot;
    }
    if (entry.isDirectory()) {
      const candidateDir = path.join(cacheRoot, entry.name);
      try {
        await realpath(path.join(candidateDir, zipName));
        return candidateDir;
      } catch {
        // Continue searching cache buckets.
      }
    }
  }
  return undefined;
}

async function findPackageRoot(entry, expectedName) {
  let current = path.dirname(await realpath(entry));
  for (;;) {
    const manifestPath = path.join(current, 'package.json');
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      if (manifest.name === expectedName) return current;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    const parent = path.dirname(current);
    if (parent === current) throw new Error(`Unable to locate installed package ${expectedName}.`);
    current = parent;
  }
}
