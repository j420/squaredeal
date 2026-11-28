/**
 * Test-only helpers for the fictional store e2e suite (lane D, F43/F28).
 * Builds apps/web when the store sources are newer than the build, and serves apps/web/dist from
 * a tiny loopback static server that sends a strict CSP (script-src 'self', no inline, no connect).
 */
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { AddressInfo } from 'node:net';
import { webViteBuild } from '../../scripts/node-bin.mjs';

export const WEB_DIST = resolve('apps/web/dist');
const STORE_SRC = resolve('apps/web/store');

/** Strict policy the hosted page must work under (the lead sets the real one in firebase.json). */
export const STRICT_CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'none'",
  "connect-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'",
  "frame-ancestors 'none'", "manifest-src 'none'", "media-src 'none'", "worker-src 'none'",
  "require-trusted-types-for 'script'", "trusted-types 'none'",
].join('; ');

function newestMtime(dir: string): number {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newestMtime(p) : statSync(p).mtimeMs);
  }
  return t;
}

export function ensureStoreBuilt(): void {
  const out = join(WEB_DIST, 'store', 'index.html');
  if (existsSync(out) && statSync(out).mtimeMs >= newestMtime(STORE_SRC)) return;
  { const b = webViteBuild(); execFileSync(b.cmd, b.args, { cwd: b.cwd, stdio: 'inherit' }); }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

export interface StaticServer { origin: string; storeUrl: string; close: () => Promise<void> }

export async function startStoreServer(): Promise<StaticServer> {
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const rel = path.endsWith('/') ? `${path}index.html` : path;
    const file = normalize(join(WEB_DIST, rel));
    const headers = {
      'Content-Security-Policy': STRICT_CSP, 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
    };
    if (!file.startsWith(WEB_DIST + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { ...headers, 'Content-Type': 'text/plain' }); res.end('not found'); return;
    }
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  return { origin, storeUrl: `${origin}/store/`, close: () => new Promise((r) => server.close(() => r())) };
}

/** Every scenario id the page offers (neutral ids; kept in sync with the page by a test). */
export const SCENARIO_IDS = [
  'trial-annual-a', 'trial-annual-b', 'trial-annual-c', 'trial-annual-d', 'trial-annual-e', 'trial-annual-f',
  'trial-annual-g', 'trial-annual-h', 'trial-annual-i', 'mealkit-intro-a', 'mealkit-intro-b', 'stream-monthly-a',
  'stream-monthly-b', 'stream-monthly-c', 'member-monthly-a',
] as const;

/** Every fictional account/cancellation-flow screen id the page offers (F36; neutral ids, kept in sync by escape-hatch.spec.ts). */
export const ACCOUNT_SCREEN_IDS = ['c1', 'c2', 'c3', 'c4', 'c5'] as const;
