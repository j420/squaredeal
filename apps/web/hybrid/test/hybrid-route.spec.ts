/**
 * D1 hybrid route in real Chromium, served with the EXACT `/hybrid/**` CSP from firebase.json.
 *
 *  1. Default build (no owner config, as deployed today): "Not configured", no model call, zero
 *     requests leave the origin, no CSP violation, no extension involvement, accessible.
 *  2. A throwaway build with a SYNTHETIC, non-working Firebase config (test-not-a-real-key): every
 *     request leaving the origin is recorded and aborted, or answered by a clearly labelled TEST-ONLY
 *     stub (reCAPTCHA script, App Check exchange); nothing reaches Google. Only Firebase AI Logic /
 *     App Check / reCAPTCHA hosts are ever attempted, no model request happens before the user clicks,
 *     a failed App Check exchange means no model request at all, and the one model request carries the
 *     App Check token and exactly the allowlisted fixture payload. The run then fails honestly (the
 *     model request is aborted), so no AI output is shown.
 * No real Nano and no real cloud inference run here (NOT RUN; see docs/owner-runbook-g0c.md §5b).
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { AddressInfo } from 'node:net';
import { webViteBuild } from '../../../../scripts/node-bin.mjs';

const WEB_DIST = resolve('apps/web/dist');
const CONFIGURED_DIST = resolve('test-results/hybrid-configured/dist');
const ALLOWLIST_SRC = readFileSync(resolve('apps/web/hybrid/src/allowlist.ts'), 'utf8');

/** The deployed policy for this route, read from firebase.json (not a copy). */
function hostingCsp(source: string): string {
  const cfg = JSON.parse(readFileSync(resolve('firebase.json'), 'utf8')) as { hosting: { headers: { source: string; headers: { key: string; value: string }[] }[] } };
  const v = cfg.hosting.headers.find((h) => h.source === source)?.headers.find((h) => h.key === 'Content-Security-Policy')?.value;
  if (!v) throw new Error(`no CSP for ${source} in firebase.json`);
  return v;
}
const CSP = hostingCsp('/hybrid/**');
/** Hosts the configured page may ATTEMPT (all aborted here): Firebase AI Logic, App Check, reCAPTCHA. */
const ALLOWED_HOSTS = new Set(['firebasevertexai.googleapis.com', 'content-firebaseappcheck.googleapis.com', 'www.google.com', 'www.gstatic.com', 'recaptcha.google.com']);
/** Strings that exist only in extension / private / test code. */
const FOREIGN_MARKERS: readonly (string | RegExp)[] = ['sd-private-local', 'is disabled in Square Deal private pages', 'GuardedLocalModel', 'makeFakeLanguageModel', 'gemini-0.0-fake-test-only', 'SDCANARY-', 'pk_sd-fixture-', 'fake-hybrid',
  // An ASSIGNMENT of the debug token (our DEV-only line), not the SDK's own read of it (`FIREBASE_APPCHECK_DEBUG_TOKEN==`).
  /FIREBASE_APPCHECK_DEBUG_TOKEN\s*=(?!=)/];

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
async function serve(root: string): Promise<{ origin: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const file = normalize(join(root, path.endsWith('/') ? `${path}index.html` : path));
    const headers = { 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404, headers); res.end(); return; }
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(() => r())) };
}

/** Records any use of extension messaging or window message listeners by the page. */
async function trapExtensionChannels(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __sdTouched: string[]; chrome?: Record<string, unknown> };
    w.__sdTouched = [];
    const rec = (n: string) => () => { w.__sdTouched.push(n); };
    w.chrome = { ...(w.chrome ?? {}), runtime: { sendMessage: rec('runtime.sendMessage'), connect: rec('runtime.connect'), onMessage: { addListener: rec('runtime.onMessage') } } };
    const add = window.addEventListener.bind(window);
    window.addEventListener = ((type: string, ...rest: unknown[]) => { if (type === 'message') w.__sdTouched.push('window.message'); return (add as (...a: unknown[]) => void)(type, ...rest); }) as typeof window.addEventListener;
  });
}

type Watch = { external: string[]; csp: string[]; errors: string[]; scripts: string[] };
function watch(page: Page, origin: string): Watch {
  const w: Watch = { external: [], csp: [], errors: [], scripts: [] };
  page.on('request', (r) => { if (!r.url().startsWith(origin)) w.external.push(r.url()); else if (r.url().endsWith('.js')) w.scripts.push(new URL(r.url()).pathname); });
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) w.csp.push(m.text()); });
  page.on('pageerror', (e) => w.errors.push(e.message));
  return w;
}

test.describe('D1 hybrid route — default build (no owner config)', () => {
  let srv: Awaited<ReturnType<typeof serve>>;
  test.beforeAll(async () => {
    test.skip(!existsSync(join(WEB_DIST, 'hybrid/index.html')), 'build apps/web first (pnpm build)');
    srv = await serve(WEB_DIST);
  });
  test.afterAll(async () => { await srv?.close(); });

  test('not configured: no model call, zero egress, no extension involvement, strict CSP, accessible', async ({ page }) => {
    await trapExtensionChannels(page);
    const w = watch(page, srv.origin);
    await page.goto(`${srv.origin}/hybrid/`);
    await expect(page.getByRole('status')).toContainText('Not configured');
    await expect(page.getByText('Matches the build-time allowlist')).toBeVisible();
    await expect(page.getByLabel('2. Deterministic result (no AI)')).toContainText(/Matches|Conflicts|Depends|No plan works|Can’t check/);
    for (const name of [/PREFER_ON_DEVICE/, /ONLY_IN_CLOUD/]) await expect(page.getByRole('button', { name })).toBeDisabled();
    await expect(page.locator('textarea, input[type="text"], input:not([type]), [contenteditable="true"]')).toHaveCount(0);
    const radios = page.getByRole('radio');
    await expect(radios).toHaveCount(4);
    for (let i = 0; i < 4; i++) { await radios.nth(i).check(); await expect(page.getByText('Matches the build-time allowlist')).toBeVisible(); }
    await expect(page.locator('.badge-cloud, .badge-device')).toHaveCount(0);
    // Checked before axe runs (axe-core itself adds a window 'message' listener for frames).
    expect(await page.evaluate(() => (window as unknown as { __sdTouched: string[] }).__sdTouched)).toEqual([]);
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    expect(w.external).toEqual([]);
    expect(w.csp).toEqual([]);
    expect(w.errors).toEqual([]);
    // The bundles this page loaded carry no extension, private-adapter or test-kit code.
    expect(w.scripts.length).toBeGreaterThan(0);
    for (const s of w.scripts) {
      const text = readFileSync(join(WEB_DIST, s), 'utf8');
      for (const m of FOREIGN_MARKERS) expect(typeof m === 'string' ? text.includes(m) : m.test(text), `${s} contains ${String(m)}`).toBe(false);
    }
    expect(w.scripts.some((s) => readFileSync(join(WEB_DIST, s), 'utf8').includes('prefer_on_device'))).toBe(true);
    // A9: the dist notices cover this page's bundled packages (the same check verify:release runs).
    const { checkNotices, NOTICES_INPUTS_FILE } = await import('../../../../scripts/third-party-notices.mjs') as { checkNotices: (d: string, l?: string) => string[]; NOTICES_INPUTS_FILE: string };
    expect(checkNotices(WEB_DIST, 'web')).toEqual([]);
    const modules = (JSON.parse(readFileSync(join(WEB_DIST, NOTICES_INPUTS_FILE), 'utf8')) as { modules: string[] }).modules;
    for (const pkg of ['@firebase/ai', '@firebase/app-check']) expect(modules.some((m) => m.includes(`/${pkg}/`)), `notices cover ${pkg}`).toBe(true);
  });
});

test.describe('D1 hybrid route — synthetic-config build (all external requests aborted)', () => {
  let srv: Awaited<ReturnType<typeof serve>>;
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    const b = webViteBuild(['--outDir', CONFIGURED_DIST, '--emptyOutDir', '--logLevel', 'warn']);
    execFileSync(b.cmd, b.args, {
      cwd: b.cwd, stdio: 'inherit',
      env: {
        ...process.env, SD_WEB_PAGES: 'hybrid',
        // Synthetic, non-working values: they identify no project and authorise nothing.
        VITE_FIREBASE_CONFIG: JSON.stringify({ apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' }),
        VITE_APPCHECK_SITE_KEY: 'sd-ci-synthetic-site-key', VITE_APPCHECK_DEBUG: '',
      },
    });
    srv = await serve(CONFIGURED_DIST);
  });
  test.afterAll(async () => { await srv?.close(); });

  /** Records then aborts every request leaving the origin; `stubRecaptcha` answers enterprise.js with a TEST-ONLY stub. */
  async function guard(page: Page, stubRecaptcha: boolean, stubAppCheck = false): Promise<{ w: Watch; modelBodies: string[]; modelHeaders: Record<string, string>[] }> {
    await trapExtensionChannels(page);
    const w = watch(page, srv.origin);
    const modelBodies: string[] = [];
    const modelHeaders: Record<string, string>[] = [];
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === srv.origin) { await route.continue(); return; }
      if (url.host === 'firebasevertexai.googleapis.com') { modelBodies.push(route.request().postData() ?? ''); modelHeaders.push(await route.request().allHeaders()); }
      if (stubAppCheck && url.host === 'content-firebaseappcheck.googleapis.com') {
        // TEST-ONLY stand-in for the App Check exchange, so the SDK proceeds to its (aborted) model request.
        await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ token: 'sd-test-stub-not-an-app-check-token', ttl: '3600s' }) });
        return;
      }
      if (stubRecaptcha && url.host === 'www.google.com' && url.pathname === '/recaptcha/enterprise.js') {
        // TEST-ONLY stand-in for Google's script, so App Check proceeds to its (aborted) token exchange.
        await route.fulfill({ status: 200, contentType: 'text/javascript', body: "self.grecaptcha={enterprise:{ready:function(f){f()},render:function(c,o){if(o&&o.callback)o.callback();return 0},execute:function(){return Promise.resolve('sd-test-stub-not-a-token')}}};" });
        return;
      }
      await route.abort('blockedbyclient');
    });
    return { w, modelBodies, modelHeaders };
  }
  const hostsOf = (w: Watch): string[] => [...new Set(w.external.map((u) => new URL(u).host))];
  function expectPayloadsAllowlisted(bodies: readonly string[]): void {
    for (const body of bodies) {
      const text = (JSON.parse(body) as { contents: { parts: { text: string }[] }[] }).contents[0]!.parts[0]!.text;
      const digest = createHash('sha256').update(text, 'utf8').digest('hex');
      expect(ALLOWLIST_SRC.includes(`payload: '${digest}'`), 'model request text is an allowlisted fixture payload').toBe(true);
    }
  }

  test('reCAPTCHA unreachable: only allowlisted hosts are attempted, no model request before or after the click, no AI output', async ({ page }) => {
    const { w, modelBodies } = await guard(page, false);
    await page.goto(`${srv.origin}/hybrid/`);
    await expect(page.getByRole('status')).toContainText('Configured');
    await expect(page.getByText('Matches the build-time allowlist')).toBeVisible();
    await page.waitForTimeout(1500);
    expect(modelBodies).toEqual([]);
    await page.getByRole('button', { name: /PREFER_ON_DEVICE/ }).click();
    await page.waitForTimeout(6000);
    await expect(page.locator('.badge-cloud, .badge-device')).toHaveCount(0);
    console.log(`[hybrid e2e] reCAPTCHA aborted: hosts attempted ${JSON.stringify(hostsOf(w))}; model requests ${modelBodies.length}`);
    for (const h of hostsOf(w)) expect(ALLOWED_HOSTS.has(h), `unexpected host ${h}`).toBe(true);
    expectPayloadsAllowlisted(modelBodies);
    expect(w.csp).toEqual([]);
    expect(w.errors).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __sdTouched: string[] }).__sdTouched)).toEqual([]);
  });

  test('App Check gates the model call: its token exchange fails, so no model request is sent and the page shows an honest failure', async ({ page }) => {
    const { w, modelBodies } = await guard(page, true);
    await page.goto(`${srv.origin}/hybrid/`);
    await expect(page.getByRole('status')).toContainText('Configured');
    await expect(page.getByText('Matches the build-time allowlist')).toBeVisible();
    await page.waitForTimeout(1000);
    expect(modelBodies).toEqual([]);
    await page.getByRole('button', { name: /PREFER_ON_DEVICE/ }).click();
    await expect(page.getByText(/No model result/)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.badge-cloud, .badge-device')).toHaveCount(0);
    const hosts = hostsOf(w);
    console.log(`[hybrid e2e] reCAPTCHA stubbed: hosts attempted ${JSON.stringify(hosts)}; model requests ${modelBodies.length}`);
    expect(hosts).toContain('content-firebaseappcheck.googleapis.com');
    for (const h of hosts) expect(ALLOWED_HOSTS.has(h), `unexpected host ${h}`).toBe(true);
    expectPayloadsAllowlisted(modelBodies);
    expect(w.csp).toEqual([]);
    expect(w.errors).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __sdTouched: string[] }).__sdTouched)).toEqual([]);
  });

  test('with an App Check token, the one model request goes to Firebase AI Logic only, carries the token and exactly the allowlisted fixture payload', async ({ page }) => {
    const { w, modelBodies, modelHeaders } = await guard(page, true, true);
    await page.goto(`${srv.origin}/hybrid/`);
    await expect(page.getByRole('status')).toContainText('Configured');
    await page.getByRole('radio', { name: /Meal Box/ }).check();
    await expect(page.getByText('Matches the build-time allowlist')).toBeVisible();
    await page.waitForTimeout(1000);
    expect(modelBodies).toEqual([]);
    await page.getByRole('button', { name: /PREFER_ON_DEVICE/ }).click();
    await expect(page.getByText(/No model result/)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.badge-cloud, .badge-device')).toHaveCount(0);
    const hosts = hostsOf(w);
    console.log(`[hybrid e2e] App Check stubbed: hosts attempted ${JSON.stringify(hosts)}; model requests ${modelBodies.length}; x-goog-api-client ${modelHeaders[0]?.['x-goog-api-client'] ?? '-'}`);
    for (const h of hosts) expect(ALLOWED_HOSTS.has(h), `unexpected host ${h}`).toBe(true);
    // PREFER_ON_DEVICE fell back to the cloud (this Chromium has no usable on-device model).
    expect(modelBodies).toHaveLength(1);
    expectPayloadsAllowlisted(modelBodies);
    expect(modelBodies[0]).toContain('Fictional Meal Box');
    expect(modelHeaders[0]?.['x-firebase-appcheck']).toBe('sd-test-stub-not-an-app-check-token');
    expect(modelHeaders[0]?.['x-goog-api-client']).toContain('hybrid');
    expect(w.csp).toEqual([]);
    expect(w.errors).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __sdTouched: string[] }).__sdTouched)).toEqual([]);
  });
});
