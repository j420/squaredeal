/**
 * Shared launcher for the capture e2e and content-egress security specs (lane C).
 *
 * - Fixture pages are served by a local HTTP server on fictional hosts (shop./frame.sd-fixture.test)
 *   with a strict page CSP (no inline/eval script), mapped via --host-resolver-rules. Every other
 *   hostname maps to the ground-truth egress sink (tests/security/sink.ts).
 * - The extension under test is the TEST build (apps/extension/dist/test) with content.js (built
 *   with --demo-origin=http://shop.sd-fixture.test) and the capture harness, copied to a temp dir
 *   with ONE manifest change: host_permissions for the two fictional fixture origins. This stands in for the activeTab grant Chrome gives on a real toolbar
 *   click, which Playwright cannot perform. The shipped manifest is not modified.
 */
import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { startSink } from '../../../security/sink.js';

export const SHOP = 'http://shop.sd-fixture.test';
export const FRAME = 'http://frame.sd-fixture.test';
const PAGES = resolve('tests/fixtures/pages');
const DIST = resolve('apps/extension/dist/test');
const WEB_DIST = resolve('apps/web/dist');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript' };
export const PAGE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; frame-src http://frame.sd-fixture.test; object-src 'none'; base-uri 'none'";

export type FixtureServer = { port: number; requests: string[]; close: () => Promise<void> };
export async function startFixtureServer(): Promise<FixtureServer> {
  const requests: string[] = [];
  const server: Server = createServer((req, res) => {
    requests.push(`${req.headers.host ?? ''}${req.url ?? ''}`);
    let path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    // /u/<anything>/<file>: serve <file>, so tests can put synthetic PII in the URL path (review M2).
    if (path.startsWith('/u/')) path = `/${path.split('/').pop() ?? ''}`;
    // Lane D's built fictional store (apps/web/dist), so capture can be checked on the real demo page.
    if (path === '/store/' || path.startsWith('/assets/')) {
      const f = resolve(WEB_DIST, path === '/store/' ? 'store/index.html' : `.${path}`);
      if (f.startsWith(WEB_DIST + sep) && TYPES[extname(f)] && existsSync(f)) {
        res.writeHead(200, { 'content-type': TYPES[extname(f)]!, 'content-security-policy': PAGE_CSP, 'cache-control': 'no-store' });
        res.end(readFileSync(f)); return;
      }
    }
    const file = resolve(PAGES, `.${path}`);
    const servable = file.startsWith(PAGES + sep) && !file.includes(`${sep}_support${sep}`) && !file.includes(`${sep}extension-harness${sep}`) && TYPES[extname(file)] && existsSync(file);
    if (!servable) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)]!, 'content-security-policy': PAGE_CSP, 'cache-control': 'no-store' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { port, requests, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

/** Test-build copy + simulated activeTab host grant for the fictional shop origin only. */
export function prepareExtension(): string {
  const how = `run: node apps/extension/build.mjs test && node apps/extension/content.build.mjs apps/extension/dist/test --harness --demo-origin=${SHOP}`;
  for (const f of ['manifest.json', 'content.js', 'test-pages/capture/capture-harness.html'])
    if (!existsSync(join(DIST, f))) throw new Error(`missing ${join(DIST, f)} — ${how}`);
  if (!readFileSync(join(DIST, 'content.js'), 'utf8').includes(JSON.stringify(SHOP).slice(1, -1))) throw new Error(`content.js was not built with the fixture demo-store origin — ${how}`);
  const dir = mkdtempSync(join(tmpdir(), 'sd-capture-ext-'));
  cpSync(DIST, dir, { recursive: true });
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  if (m.content_scripts !== undefined) throw new Error('test build unexpectedly declares content_scripts');
  m.host_permissions = [`${SHOP}/*`, `${FRAME}/*`];
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  return dir;
}

export const resolverArgs = (fixturePort: number, sinkPort: number): string[] => [
  `--host-resolver-rules=MAP shop.sd-fixture.test 127.0.0.1:${fixturePort}, MAP frame.sd-fixture.test 127.0.0.1:${fixturePort}, MAP * 127.0.0.1:${sinkPort}`,
  '--no-proxy-server',
  // Same as tests/security/egress.spec.ts: lets the UDP sink see WebRTC egress on Windows too.
  '--allow-loopback-in-peer-connection',
];

export type Env = {
  ctx: BrowserContext; sw: Worker; id: string; fixtures: FixtureServer; sink: Awaited<ReturnType<typeof startSink>>;
  profile: string; ext: string; harness: Page;
};

export async function launch(): Promise<Env> {
  const sink = await startSink();
  const fixtures = await startFixtureServer();
  const ext = prepareExtension();
  const profile = mkdtempSync(join(tmpdir(), 'sd-capture-profile-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...resolverArgs(fixtures.port, sink.port)],
  });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 10_000 });
  const id = new URL(sw.url()).host;
  const harness = await ctx.newPage();
  await harness.goto(`chrome-extension://${id}/test-pages/capture/capture-harness.html`);
  await harness.waitForFunction(() => document.title === 'capture-harness-ready');
  return { ctx, sw, id, fixtures, sink, profile, ext, harness };
}

export async function teardown(e: Env): Promise<void> {
  await e.ctx.close(); await e.sink.close(); await e.fixtures.close();
  rmSync(e.profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); rmSync(e.ext, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

export async function openFixture(e: Env, path: string, origin: string = SHOP): Promise<{ page: Page; tabId: number }> {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP) || p.url().startsWith(FRAME)) await p.close(); // one fixture tab at a time
  const page = await e.ctx.newPage();
  await page.goto(`${origin}/${path}`);
  await page.waitForLoadState('load');
  // Exact match on origin, path and query (several tabs may show the same fixture with different
  // queries); the fragment is ignored because pages such as the store rewrite it with replaceState.
  const tabId = await e.harness.evaluate((u) => globalThis.__sdCaptureHarness.tabIdFor(u), page.url());
  return { page, tabId };
}

export type HarnessCapture = { ok: true; result: CaptureResultLike } | { ok: false; code: string; message: string };
export type CaptureResultLike = {
  type: string; requestId: string; sanitizedUrl: string; revision: string; capturedAt: string; language: string; title: string;
  snippets: { evidenceId: string; role: string; text: string; visibility: 'visible' | 'suspicious'; order: number; controlId?: string }[];
  controls: { controlId: string; kind: string; labelEvidenceId: string; state: string; disabled: boolean; group: string | null }[];
  coverage: { crossOriginFrames: number; truncated: boolean; excludedSensitiveFields: number; redactions?: number; shadowRootsSkipped?: number };
};
export type HarnessApi = {
  tabIdFor: (url: string) => Promise<number>;
  capture: (tabId: number) => Promise<HarnessCapture>;
  captureTwiceConcurrently: (tabId: number) => Promise<[HarnessCapture, HarnessCapture]>;
  notices: { tabId: number; revision: string }[];
  acceptedRevision: (tabId: number) => string | null;
};
declare global { var __sdCaptureHarness: HarnessApi; }

export async function capture(e: Env, tabId: number): Promise<CaptureResultLike> {
  const r = await e.harness.evaluate((t) => globalThis.__sdCaptureHarness.capture(t), tabId);
  if (!r.ok) throw new Error(`capture failed: ${r.code} ${r.message}`);
  return r.result;
}
