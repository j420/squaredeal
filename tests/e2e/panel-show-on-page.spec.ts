/**
 * F25 "Show on page" in the REAL extension panel. Real Chromium, real unpacked TEST build (strict
 * extension CSP + Trusted Types), real content.js injected by the real orchestrator, real panel
 * (opened as a full tab, ADR-004 fallback), lane D's real built fictional store (apps/web/dist/store,
 * scenario trial-annual-a) on the fixture shop origin. No fakes. Every other hostname resolves to
 * the ground-truth egress sink. Synthetic fictional content only.
 *
 * What is proved:
 *  - "Show on page" on 'then $119.88/year' selects exactly that text on the store page (the page's
 *    own getSelection() equals the quote) and the panel says "Selected on the page.";
 *  - a quote that occurs more than once on the page gives the ambiguous message and selects nothing;
 *  - a MutationObserver on the store sees ZERO mutations while Show on page runs (selection and
 *    scrolling only), no element gains focus, the store's DOM is byte-identical;
 *  - after a page mutation the result is stale and no "Show on page" button remains; a forced
 *    sd.showOnPage with the old revision gets page_changed;
 *  - zero egress beyond the no-extension baseline (differential rule), the merchant origin sees only
 *    the page load, zero console errors; axe: no serious/critical violations on the panel.
 * The listener audit for this message is in tests/security/listener-audit.spec.ts.
 */
import { test, expect, chromium, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, teardown, startFixtureServer, resolverArgs, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import { startSink, type Hit } from '../security/sink.js';

const TITLE = 'Fictional demo store — Square Deal test checkout';
const RENEWAL = 'then $119.88/year';
const T = Math.floor(Date.now() / 60_000) * 60_000;
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
const STORE_PATH = `/store/#s=trial-annual-a&t=${utcMinute(T)}Z&m=none`;
const HORIZON = utcMinute(T + 395 * 86_400_000);
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;

type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);

type Watch = { mutations: string[]; focus: string[] };
declare global { var __sdWatch: Watch | undefined; }

let BASELINE_HOSTS = new Set<string>();
let e: Env;
test.beforeAll(async () => {
  if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
  // Differential baseline: the same store page in the same Chromium with NO extension.
  const sink = await startSink();
  const fx = await startFixtureServer();
  const dir = mkdtempSync(join(tmpdir(), 'sd-show-base-'));
  const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: resolverArgs(fx.port, sink.port) });
  const p = await ctx.newPage();
  await p.goto(`${SHOP}${STORE_PATH}`); await p.waitForTimeout(4000);
  await ctx.close(); await sink.close(); await fx.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  BASELINE_HOSTS = new Set(sink.hits.map(hostOf));
  e = await launch();
});
test.afterAll(async () => { await teardown(e); });

async function openStore(): Promise<Page> {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP)) await p.close();
  const store = await e.ctx.newPage();
  await store.setViewportSize({ width: 1000, height: 500 }); // short viewport: the quote must be scrolled to
  await store.goto(`${SHOP}${STORE_PATH}`);
  await store.waitForSelector('[data-sd-demo-controls]');
  return store;
}
/** MAIN-world watchers on the store: every DOM mutation outside the demo harness UI, and element focus changes. */
async function watchStore(store: Page): Promise<void> {
  await store.evaluate(() => {
    const w: Watch = { mutations: [], focus: [] };
    globalThis.__sdWatch = w;
    const outsideDemo = (n: Node): boolean => { const el = n instanceof Element ? n : n.parentElement; return !el?.closest('[data-sd-demo-controls]'); };
    new MutationObserver((rs) => { for (const r of rs) if (outsideDemo(r.target)) w.mutations.push(`${r.type}:${r.attributeName ?? ''}:${(r.target as Element).nodeName}`); })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true, attributeOldValue: true, characterDataOldValue: true });
    for (const t of ['focus', 'focusin', 'blur', 'focusout']) window.addEventListener(t, (ev) => { if (ev.target instanceof Element) w.focus.push(`${t}:${ev.target.nodeName}`); }, true);
  });
}
const watched = (store: Page): Promise<Watch> => store.evaluate(() => globalThis.__sdWatch ?? { mutations: ['watch missing'], focus: [] });
const storeHtml = (store: Page): Promise<string> => store.evaluate(() => document.body.outerHTML);
const pageSelection = (store: Page): Promise<string> => store.evaluate(() => document.getSelection()?.toString() ?? '');

async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}
async function checkAndConfirm(panel: Page): Promise<void> {
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill(HORIZON);
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash .sd-card__head .sd-pill__word').first()).toHaveText('Conflicts');
}
const quoteFig = (panel: Page, text: string) =>
  panel.locator('.sd-quote').filter({ has: panel.locator('blockquote', { hasText: `“${text}”` }) });
const showButtons = (panel: Page) => panel.getByRole('button', { name: 'Show on page' });
const status = (panel: Page) => panel.getByTestId('show-on-page-status');
/** Opens every collapsed <details> in the panel so all quote figures are reachable. */
const openAllDetails = (panel: Page) => panel.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });

test('F25 Show on page: selects the exact unique quote on the store, ambiguous quotes are refused, zero DOM mutations/focus/egress; stale after a page change; old revision → page_changed; axe clean', async () => {
  const sinkBefore = e.sink.hits.length;
  const reqBefore = e.fixtures.requests.length;
  const store = await openStore();
  await watchStore(store);
  const { panel, errors } = await openPanel();
  await checkAndConfirm(panel);
  await openAllDetails(panel);

  const offered = await panel.locator('.sd-quote').filter({ has: showButtons(panel) }).locator('blockquote').allTextContents();
  console.log(`[observation] quotes offering Show on page: ${JSON.stringify([...new Set(offered)])}`);
  const fig = quoteFig(panel, RENEWAL).filter({ has: showButtons(panel) }).first();
  await expect(fig).toHaveCount(1);
  await expect(status(panel)).toHaveText('');

  const htmlBefore = await storeHtml(store);
  const scrollBefore = await store.evaluate(() => window.scrollY);
  await fig.getByRole('button', { name: 'Show on page' }).click();
  await expect(status(panel)).toHaveText('Selected on the page.');
  expect(await pageSelection(store)).toBe(RENEWAL);
  const scrollAfter = await store.evaluate(() => window.scrollY);
  console.log(`[observation] store scrollY ${scrollBefore} → ${scrollAfter}`);
  // The selected text is in the viewport (scrollIntoView block:center).
  expect(await store.evaluate(() => { const r = document.getSelection()?.getRangeAt(0).getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= window.innerHeight; })).toBe(true);
  // Showing is not a page change.
  await panel.waitForTimeout(1500);
  await expect(panel.getByText('Page changed — check again')).toHaveCount(0);

  // A quote that appears more than once on the page: the panel says so and nothing is selected.
  await store.evaluate(() => document.getSelection()?.removeAllRanges()); // test-only reset, before the next click
  const dup = await findAmbiguous(panel, store);
  console.log(`[observation] ambiguous quote used: ${JSON.stringify(dup)}`);
  expect(dup).not.toBeNull();
  await expect(status(panel)).toHaveText('This text appears more than once, so we can’t point to one place.');
  expect(await pageSelection(store)).toBe('');

  // Zero DOM mutations, zero focus changes, byte-identical store DOM across every Show on page.
  const w = await watched(store);
  console.log(`[observation] store mutations outside the demo UI: ${w.mutations.length}; focus events: ${w.focus.length}`);
  expect(w.mutations).toEqual([]);
  expect(w.focus).toEqual([]);
  expect(await storeHtml(store)).toBe(htmlBefore);

  // axe on the populated panel with a status message showing.
  const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);

  // The forced-message oracle needs the tab id and the captured revision.
  const tabId = await e.harness.evaluate((u) => globalThis.__sdCaptureHarness.tabIdFor(u), store.url());
  const oldRevision = await e.harness.evaluate(async (t) => {
    const r = await globalThis.__sdCaptureHarness.capture(t);
    return r.ok ? r.result.revision : null;
  }, tabId);
  expect(oldRevision).toMatch(/^sha256:[0-9a-f]{64}$/);
  const evidenceId = await e.harness.evaluate(async (t) => {
    const r = await globalThis.__sdCaptureHarness.capture(t);
    return r.ok ? r.result.snippets.find((s) => s.visibility === 'visible' && s.text.includes('then $119.88/year'))?.evidenceId ?? null : null;
  }, tabId);
  const force = (revision: string) => panel.evaluate(async ([t, m]) => {
    try { const r = await chrome.tabs.sendMessage(t, m, { frameId: 0 }); return r === undefined ? 'no-reply' : r; } catch (err) { return `rejected:${String(err).slice(0, 80)}`; }
  }, [tabId, { type: 'sd.showOnPage', revision, evidenceId, quote: RENEWAL }] as const);
  // Same revision, forced: still shown (sanity for the oracle below).
  await store.evaluate(() => document.getSelection()?.removeAllRanges());
  expect(await force(oldRevision!)).toEqual({ status: 'shown' });
  expect(await pageSelection(store)).toBe(RENEWAL);
  // F08 never reads Square Deal's own selection back as the user's answer.
  const selReply = await panel.evaluate(async ([t]) => chrome.tabs.sendMessage(t, { type: 'sd.captureSelection', requestId: 'req_f25own0001', want: 'selection' }, { frameId: 0 }), [tabId] as const) as { status: string; selection: unknown };
  expect([selReply.status, selReply.selection]).toEqual(['square_deal_selection', null]);
  // Malformed requests get no reply at all.
  expect(await panel.evaluate(async ([t]) => { try { const r = await chrome.tabs.sendMessage(t, { type: 'sd.showOnPage', revision: 'x', evidenceId: 'ev_x', quote: 'x', selector: 'body' }, { frameId: 0 }); return r === undefined ? 'no-reply' : r; } catch (err) { return `rejected:${String(err).slice(0, 40)}`; } }, [tabId] as const)).toBe('no-reply');

  // The merchant page changes (store mutation lab) → the panel goes stale, no Show on page remains.
  await store.evaluate(() => document.getSelection()?.removeAllRanges());
  await store.locator('#mut-effective-time').check();
  await expect(panel.getByText('Page changed — check again').first()).toBeVisible({ timeout: 10_000 });
  // Sensitivity: the same observer DOES see the store's own change, so the zero above is meaningful.
  expect((await watched(store)).mutations.length).toBeGreaterThan(0);
  await openAllDetails(panel);
  await expect(showButtons(panel)).toHaveCount(0);
  await expect(status(panel)).toHaveText('');
  // A forced request with the old revision is refused and selects nothing.
  expect(await force(oldRevision!)).toEqual({ status: 'page_changed' });
  expect(await pageSelection(store)).toBe('');

  // Zero egress beyond the no-extension baseline; the merchant origin saw only the page load.
  await panel.waitForTimeout(1000);
  const leaks = e.sink.hits.slice(sinkBefore).map((h) => ({ host: hostOf(h), first: h.first, text: h.bytes.toString('latin1') }))
    .filter((h) => !BASELINE_HOSTS.has(h.host) || FORBIDDEN_HOST.test(h.host) || h.text.includes('119.88'));
  expect(leaks.map((h) => `${h.host} ${h.first}`)).toEqual([]);
  expect(e.sink.udp.filter((u) => u.bytes.toString('latin1').includes('119.88'))).toEqual([]);
  const extra = e.fixtures.requests.slice(reqBefore).filter((r) => !/^shop\.sd-fixture\.test\/(store\/|assets\/[A-Za-z0-9_.-]+|favicon\.ico)$/.test(r));
  expect(extra).toEqual([]);
  expect(errors).toEqual([]);
  await panel.close();
  await store.close();
});

/**
 * Clicks "Show on page" on the first offered quote that occurs more than once in the store's
 * visible text (the panel offers it: it is unique inside its own saved snippet). Returns the quote.
 */
async function findAmbiguous(panel: Page, store: Page): Promise<string | null> {
  const figs = panel.locator('.sd-quote').filter({ has: showButtons(panel) });
  const n = await figs.count();
  for (let i = 0; i < n; i++) {
    const f = figs.nth(i);
    const q = ((await f.locator('blockquote').textContent()) ?? '').replace(/^“|”$/g, '');
    const count = await store.evaluate((s) => document.body.innerText.split(s).length - 1, q);
    if (count < 2) continue;
    await f.getByRole('button', { name: 'Show on page' }).click();
    await expect(status(panel)).not.toHaveText('');
    if ((await status(panel).textContent())?.startsWith('This text appears more than once')) return q;
    await store.evaluate(() => document.getSelection()?.removeAllRanges()); // test-only reset
  }
  return null;
}
