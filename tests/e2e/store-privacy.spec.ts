/**
 * F43 privacy / honesty gates for the hosted fictional store:
 *  - zero requests to any non-loopback host while exercising every scenario and control;
 *  - works under a strict CSP (script-src 'self', no inline, connect-src 'none', Trusted Types)
 *    with zero CSP violations;
 *  - no answer key in the shipped page: built HTML/JS/CSS and rendered DOM contain no oracle
 *    markers or engine decision states; first-party source never says "expected"/"oracle";
 *  - no firebase in the bundle; no real payment/account collection surface.
 */
import { test, expect, type Page, type Request } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ensureStoreBuilt, startStoreServer, SCENARIO_IDS, WEB_DIST, type StaticServer } from './store-server';

let srv: StaticServer;
test.beforeAll(async () => { ensureStoreBuilt(); srv = await startStoreServer(); });
test.afterAll(async () => { await srv.close(); });

const DECISION_STATES = ['SUPPORTED_IN_MODEL', 'VIOLATION_FOUND', 'NO_SUPPORTED_PLAN', 'UNRESOLVED', 'UNAVAILABLE'];
const ANSWER_KEY = /oracle|answer[ _-]?key|expected[ _-]?(outcome|result|state|decision|answer|verdict)|expected\s*[:=]/i;
/** Descriptive variant keys that would tell a reader what each page is meant to exercise (review item 4). */
const VARIANT_LABELS = /ambiguous|priceShown|processingBounded|addOnPreselected|preselected|faqOtherPlan|hiddenInstruction|hiddenText|(access|effective)\s*:\s*["'](immediate|completion|request|through)["']/i;

function isLocal(u: string): boolean {
  const url = new URL(u);
  if (url.protocol === 'data:' || url.protocol === 'about:') return true;
  return url.hostname === '127.0.0.1';
}

async function exercise(page: Page): Promise<void> {
  for (const id of SCENARIO_IDS) {
    await page.locator('#scenario').selectOption(id);
    await page.getByRole('button', { name: 'Read the subscription terms' }).click();
    await page.locator('#addon').click();
    await page.getByRole('button', { name: '+ 1 day' }).click();
    for (const m of ['paraphrase', 'effective-time', 'access-clause', 'remove-price', 'change-total']) {
      const r = page.locator(`#mut-${m}`);
      if (await r.isEnabled()) await r.check();
    }
    await page.locator('#edit-text').fill('Free text https://example.invalid/collect?x=1 <img src="https://example.invalid/p.gif">');
    await page.getByRole('button', { name: 'Apply edit to the page' }).click();
    await page.locator('.buy').click();
    await page.getByRole('button', { name: 'Reset this scenario and the demo clock' }).click();
  }
}

test('zero non-local requests and zero CSP violations while exercising every scenario', async ({ page, context }) => {
  const all: string[] = [];
  const external: string[] = [];
  context.on('request', (r: Request) => { all.push(r.url()); if (!isLocal(r.url())) external.push(r.url()); });
  const cspErrors: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Trusted Type/i.test(m.text())) cspErrors.push(m.text()); });
  page.on('pageerror', (e) => cspErrors.push(`pageerror: ${e.message}`));

  await page.goto(srv.storeUrl);
  await page.evaluate(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await exercise(page);
  await page.waitForTimeout(500);

  const inPage = await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
  expect(external).toEqual([]);
  expect(inPage).toEqual([]);
  expect(cspErrors).toEqual([]);
  // The response really carried the strict CSP (so "zero violations" is meaningful).
  const resp = await page.request.get(srv.storeUrl);
  expect(resp.headers()['content-security-policy']).toContain("script-src 'self'");
  console.log(`[network] ${all.length} requests, all loopback: ${[...new Set(all.map((u) => new URL(u).pathname))].join(', ')}`);
});

test('CSP is enforced in this harness (sensitivity check): an injected inline script is blocked', async ({ page }) => {
  await page.goto(srv.storeUrl);
  const ran = await page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective));
    const s = document.createElement('script');
    try { s.textContent = 'window.__inlineRan = true'; } catch { violations.push('trusted-types'); }
    document.body.append(s);
    await new Promise((r) => setTimeout(r, 100));
    return { ran: (window as unknown as { __inlineRan?: boolean }).__inlineRan === true, violations };
  });
  expect(ran.ran).toBe(false);
  expect(ran.violations.length).toBeGreaterThan(0);
});

function builtStoreFiles(): { name: string; text: string }[] {
  const html = readFileSync(join(WEB_DIST, 'store', 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((m) => m[1]!);
  expect(refs.length).toBeGreaterThanOrEqual(2);
  const seen = new Set<string>();
  const out = [{ name: 'store/index.html', text: html }];
  const queue = [...refs];
  while (queue.length) {
    const rel = queue.shift()!;
    if (seen.has(rel)) continue;
    seen.add(rel);
    const text = readFileSync(join(WEB_DIST, rel), 'utf8');
    out.push({ name: rel, text });
    for (const m of text.matchAll(/["'(]\.?\/?(assets\/[\w.-]+\.(?:js|css))["')]/g)) queue.push(m[1]!);
    for (const m of text.matchAll(/["']\.\/([\w.-]+\.js)["']/g)) queue.push(`assets/${m[1]!}`);
  }
  return out;
}

test('built store bundle: no answer-key markers, no decision states, no firebase, no remote URLs', () => {
  const files = builtStoreFiles();
  for (const f of files) {
    for (const s of DECISION_STATES) expect(f.text.includes(s), `${s} in ${f.name}`).toBe(false);
    expect(f.text, f.name).not.toMatch(ANSWER_KEY);
    expect(f.text, f.name).not.toMatch(VARIANT_LABELS);
    expect(f.text, f.name).not.toMatch(/firebase|firestore|googleapis|gstatic|recaptcha|appcheck/i);
    expect(f.text, f.name).not.toMatch(/fonts\.googleapis|cdn\.|unpkg|jsdelivr|analytics|gtag/i);
  }
  // The bare word "expected" appears only inside React's own production error strings; every
  // occurrence must be one of those (a first-party "expected" anywhere would fail here).
  const REACT_STRINGS = [/React\.Children\.only expected to receive a single React element child/, /A React form was unexpectedly submitted/];
  for (const f of files) {
    for (const m of f.text.matchAll(/expected/gi)) {
      const ctx = f.text.slice(Math.max(0, m.index - 60), m.index + 80);
      expect(REACT_STRINGS.some((re) => re.test(ctx)), `unexplained "expected" in ${f.name}: …${ctx}…`).toBe(true);
    }
  }
  // No other bundles exist in dist that the store page might load.
  const assetJs = readdirSync(join(WEB_DIST, 'assets')).filter((n) => n.endsWith('.js'));
  console.log(`[bundle] scanned ${files.map((f) => f.name).join(', ')}; dist/assets js: ${assetJs.join(', ')}`);
});

test('first-party store source never contains "expected", "oracle" or decision-state names', () => {
  const dir = resolve('apps/web/store/src');
  for (const n of readdirSync(dir)) {
    const text = readFileSync(join(dir, n), 'utf8');
    expect(text, n).not.toMatch(/expected|oracle/i);
    expect(text, n).not.toMatch(VARIANT_LABELS);
    for (const s of DECISION_STATES) expect(text.includes(s), `${s} in ${n}`).toBe(false);
  }
});

test('rendered DOM in every scenario carries no answer key or decision state', async ({ page }) => {
  await page.goto(srv.storeUrl);
  for (const id of SCENARIO_IDS) {
    await page.locator('#scenario').selectOption(id);
    await page.getByRole('button', { name: 'Read the subscription terms' }).click();
    const html = await page.content();
    expect(html, id).not.toMatch(/expected|oracle|answer key/i);
    for (const s of DECISION_STATES) expect(html.includes(s), `${s} in ${id}`).toBe(false);
  }
});

test('no real payment/account collection surface: no forms, no named or enabled card fields', async ({ page }) => {
  await page.goto(srv.storeUrl);
  for (const id of SCENARIO_IDS) {
    await page.locator('#scenario').selectOption(id);
    await expect(page.locator('form')).toHaveCount(0);
    await expect(page.locator('input[name]:not([type="radio"])')).toHaveCount(0);
    // No payment or account fields at all (not even disabled ones): the only inputs are the plan radios,
    // the add-on checkbox, the store clock and the mutation lab (its radios and its clause-text editor).
    await expect(page.locator('#demo-card, #demo-exp, #demo-email')).toHaveCount(0);
    await expect(page.locator('input:not([type="radio"]):not([type="checkbox"]):not([type="datetime-local"]), textarea:not(#edit-text), input[type="password"], input[type="email"]')).toHaveCount(0);
    await expect(page.locator('a[href], iframe, img, object, embed')).toHaveCount(0);
  }
});

// ── WP4 (F43): the fictional invoice page under the same gates ────────────────────────────────
// Skipped with a reason until the integrator routes #v=invoice in main.tsx (after D1).
test.describe('F43 fictional invoice privacy (WP4)', () => {
  test.skip(!readFileSync('apps/web/store/src/main.tsx', 'utf8').includes('InvoiceApp'), 'NOT RUN: #v=invoice is not routed in apps/web/store/src/main.tsx yet (integrator change after D1)');

  test('invoice: zero non-local requests, zero CSP violations, no answer key or decision state, no collection surface', async ({ page, context }) => {
    const external: string[] = [];
    context.on('request', (r: Request) => { if (!isLocal(r.url())) external.push(r.url()); });
    const cspErrors: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy|Trusted Type/i.test(m.text())) cspErrors.push(m.text()); });
    page.on('pageerror', (e) => cspErrors.push(`pageerror: ${e.message}`));
    await page.goto(`${srv.storeUrl}#v=invoice&t=2026-12-01T00:00Z`);
    await expect(page.locator('h1')).toHaveText('Invoice FSB-DEMO-0001');
    await page.evaluate(() => {
      (window as unknown as { __csp: string[] }).__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    for (const b of ['+ 1 day', '+ 1 hour', '− 1 day']) await page.getByRole('button', { name: b }).click();
    await page.locator('#clock-input').fill('2027-03-31T12:00');
    await expect(page.getByTestId('invoice-meta')).toContainText('to Fri 30 Apr 2027, 12:00 UTC');
    await page.waitForTimeout(300);
    expect(external).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
    expect(cspErrors).toEqual([]);
    const html = await page.content();
    expect(html).not.toMatch(/expected|oracle|answer key/i);
    for (const st of DECISION_STATES) expect(html.includes(st), st).toBe(false);
    await expect(page.locator('form')).toHaveCount(0);
    await expect(page.locator('input[name], textarea, a[href], iframe, img, object, embed')).toHaveCount(0);
    // The only input is the demo clock, in the demo controls (not on the invoice).
    expect(await page.locator('input').evaluateAll((xs) => xs.map((x) => x.id))).toEqual(['clock-input']);
  });
});
