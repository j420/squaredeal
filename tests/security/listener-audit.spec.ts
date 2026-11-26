/**
 * F35 "No Pay interception, verified by a DOM listener audit" (REVIEW_AND_PLAN §7).
 *
 * Real Chromium, the real test-build extension, the real built fictional store (apps/web/dist/store).
 * Before the content script is injected, EventTarget.prototype.addEventListener (and the onclick /
 * onsubmit / onkeydown property setters) are wrapped in BOTH worlds of the store tab:
 *  - the extension's ISOLATED world (where content.js runs; chrome.scripting.executeScript with
 *    world 'ISOLATED' shares that world with the later content.js injection), and
 *  - the page's MAIN world (addInitScript), to show nothing is registered there either.
 * A capture is then run through the capture harness (the same orchestrator and content.js the panel
 * uses), and the store's own Buy button is clicked.
 *
 * Sensitivity: content.js's own capture-phase 'change' listener (capture.ts, staleness observation)
 * must appear in the ISOLATED log, and a deliberate ISOLATED-world click listener that calls
 * preventDefault must be both logged and visible as defaultPrevented=true at the page.
 *
 * SCOPE: this audits the CAPTURE path only (content.js capture + live revision observer). It does not
 * cover F32 Disarm, which, when the user explicitly invokes it, does change one checkbox on the
 * fictional store (see disarm-content.spec.ts). Synthetic fictional content only.
 */
import { test, expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { launch, teardown, capture, SHOP, type Env } from '../fixtures/pages/_support/env.js';

type Reg = { type: string; target: string; capture: boolean; via: string };
declare global { var __sdAudit: Reg[] | undefined; var __sdBuy: { defaultPrevented: boolean }[] | undefined; }

/** Activation/input events an interceptor of Pay would need. click/submit/keydown are the contract; the rest widen it. */
const INTERCEPT = new Set(['click', 'submit', 'keydown', 'keyup', 'keypress', 'auxclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'beforeinput']);

/** Installed in a world before content.js: logs every listener registration (type + coarse target, no page text). */
function installAudit(): string {
  const g = globalThis as typeof globalThis & { __sdAudit?: Reg[] };
  if (g.__sdAudit) return 'already';
  const log: Reg[] = []; g.__sdAudit = log;
  const desc = (t: unknown): string => t === window ? 'window' : t === document ? 'document'
    : t instanceof Element ? `${t.tagName.toLowerCase()}${t.id ? `#${t.id}` : ''}${t.classList.length ? `.${[...t.classList].join('.')}` : ''}` : Object.prototype.toString.call(t);
  const orig = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, l: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) {
    log.push({ type: String(type), target: desc(this), capture: typeof o === 'boolean' ? o : o?.capture === true, via: 'addEventListener' });
    return orig.call(this, type, l, o);
  };
  for (const proto of [HTMLElement.prototype, Document.prototype, Window.prototype] as object[]) {
    for (const p of ['onclick', 'onsubmit', 'onkeydown']) {
      const d = Object.getOwnPropertyDescriptor(proto, p);
      if (!d?.set) continue;
      Object.defineProperty(proto, p, { ...d, set(this: unknown, v: unknown) { log.push({ type: p.slice(2), target: desc(this), capture: false, via: p }); d.set!.call(this, v); } });
    }
  }
  return 'installed';
}

/**
 * Run `func` in the extension's ISOLATED world of the tab's top frame. The function source is placed
 * in the expression Playwright evaluates over CDP (the service worker's CSP forbids eval, and
 * executeScript needs a real function), exactly as Playwright itself serializes evaluate callbacks.
 */
async function isolated<T>(e: Env, tabId: number, func: () => T): Promise<T> {
  const expr = `(async () => { const [res] = await chrome.scripting.executeScript({ target: { tabId: ${JSON.stringify(tabId)}, frameIds: [0] }, world: 'ISOLATED', func: ${func.toString()} }); return res ? res.result : undefined; })()`;
  return e.sw.evaluate(expr) as Promise<T>;
}

const T = Math.floor(Date.now() / 60_000) * 60_000;
let e: Env;
test.beforeAll(async () => {
  if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
  e = await launch();
});
test.afterAll(async () => { await teardown(e); });

async function openStore(): Promise<{ page: Page; tabId: number }> {
  const page = await e.ctx.newPage();
  await page.addInitScript(installAudit); // MAIN world, before any page script
  await page.addInitScript(() => {
    // Bubble phase on window: runs after the store's React root handler, so it sees the final verdict.
    const seen: { defaultPrevented: boolean }[] = []; (globalThis as typeof globalThis & { __sdBuy?: typeof seen }).__sdBuy = seen;
    window.addEventListener('click', (ev) => { if ((ev.target as Element | null)?.closest?.('button.buy')) seen.push({ defaultPrevented: ev.defaultPrevented }); });
  });
  await page.goto(`${SHOP}/store/#s=trial-annual-a&t=${new Date(T).toISOString().slice(0, 16)}Z&m=none`);
  await page.waitForSelector('[data-sd-demo-controls]');
  const tabId = await e.harness.evaluate((u) => globalThis.__sdCaptureHarness.tabIdFor(u), page.url());
  return { page, tabId };
}

test('capture registers no click/submit/keydown (or other activation) listeners in either world; the store Buy click reaches the page with defaultPrevented=false', async () => {
  const { page, tabId } = await openStore();
  expect(await isolated(e, tabId, installAudit)).toBe('installed');
  const mainBefore = (await page.evaluate(() => globalThis.__sdAudit ?? [])).length;

  const r = await capture(e, tabId); // injects content.js into the ISOLATED world, captures, starts the revision observer
  expect(r.title).toContain('Fictional demo store');
  // MAIN-world registrations between "before capture" and "capture done" (read BEFORE the Buy click,
  // whose React re-render makes the page set its own onclick properties).
  const mainDuring = (await page.evaluate(() => globalThis.__sdAudit ?? [])).slice(mainBefore);

  await page.locator('button.buy').click();
  await expect(page.getByTestId('order-status')).toHaveText('Demo: no order is placed. This fictional store takes no payments.');
  const buy = await page.evaluate(() => globalThis.__sdBuy ?? []);
  expect(buy).toEqual([{ defaultPrevented: false }]);

  const iso = await isolated(e, tabId, () => globalThis.__sdAudit ?? null);
  const mainAll = await page.evaluate(() => globalThis.__sdAudit ?? []);
  console.log(`[observation] ISOLATED-world listener registrations (capture + Buy click): ${JSON.stringify(iso)}`);
  console.log(`[observation] MAIN-world registrations during capture: ${JSON.stringify(mainDuring)}`);
  expect(iso).not.toBeNull();
  // Sensitivity (ISOLATED): the wrapper sees content.js — its capture-phase staleness 'change' listener on document.
  expect(iso!.some((x) => x.type === 'change' && x.target === 'document' && x.capture)).toBe(true);
  // Sensitivity (MAIN): the wrapper sees the store's own click wiring (React root/onclick), so an empty diff is meaningful.
  expect(mainAll.some((x) => x.type === 'click')).toBe(true);
  // The audit: nothing the extension registered (capture and after the Buy click) can intercept Pay.
  expect(iso!.filter((x) => INTERCEPT.has(x.type))).toEqual([]);
  // Content scripts have no MAIN-world code; nothing at all was registered there while capturing.
  expect(mainDuring).toEqual([]);
  await page.close();
});

test('CONTROL: a deliberate ISOLATED-world click listener that calls preventDefault is logged and seen at the page', async () => {
  const { page, tabId } = await openStore();
  expect(await isolated(e, tabId, installAudit)).toBe('installed');
  await capture(e, tabId);
  await isolated(e, tabId, () => {
    document.addEventListener('click', (ev) => { if ((ev.target as Element | null)?.closest?.('button.buy')) ev.preventDefault(); }, true);
    return true;
  });
  await page.locator('button.buy').click();
  expect(await page.evaluate(() => globalThis.__sdBuy ?? [])).toEqual([{ defaultPrevented: true }]);
  const iso = await isolated(e, tabId, () => globalThis.__sdAudit ?? null);
  expect(iso!.filter((x) => INTERCEPT.has(x.type))).toEqual([{ type: 'click', target: 'document', capture: true, via: 'addEventListener' }]);
  await page.close();
});
