import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distRendererDir = path.join(appRoot, 'dist', 'renderer');

const buildResult = spawnSync(
  process.execPath,
  [path.join(appRoot, 'scripts', 'build-overlay.mjs')],
  { cwd: appRoot, stdio: 'inherit', windowsHide: true },
);
if (buildResult.status !== 0) {
  process.exit(buildResult.status ?? 1);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', 'http://127.0.0.1:4443');
  const pathname = reqUrl.pathname === '/' ? '/index.html' : decodeURIComponent(reqUrl.pathname);
  const candidate = path.resolve(distRendererDir, `.${pathname}`);
  const within = process.platform === 'win32'
    ? candidate.toLowerCase().startsWith(`${distRendererDir.toLowerCase()}${path.sep}`)
    : candidate.startsWith(`${distRendererDir}${path.sep}`);
  if (!within || !existsSync(candidate) || !statSync(candidate).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(candidate).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  createReadStream(candidate).pipe(res);
});

server.listen(4443, '127.0.0.1', () => {
  process.stdout.write('[wallos] Dev overlay asset server listening on http://127.0.0.1:4443\n');
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
