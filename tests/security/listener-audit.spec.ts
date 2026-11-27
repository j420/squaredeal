/**
 * F35 "No Pay interception, verified by a DOM listener audit" (REVIEW_AND_PLAN §7).
 *
 * Real Chromium, the real test-build extension, the real built fictional store (apps/web/dist/store).
 * Before the content script is injected, EventTarget.prototype.addEventListener, the on<type>
 * property setters for the full activation/input list (HTMLElement, SVGElement, MathMLElement,
 * Document prototypes and window's own descriptors) and setAttribute/setAttributeNS/toggleAttribute
 * of on* attributes are wrapped in BOTH worlds of the store tab (a missing required descriptor fails
 * the test rather than silently narrowing the audit):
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
 * F25: a further test sends sd.showOnPage (shown / ambiguous / page_changed) after a capture and
 * requires ZERO new registrations of any event type in either world.
 *
 * SCOPE: this audits the CAPTURE and F25 SHOW-ON-PAGE paths (content.js capture + live revision observer + sd.showOnPage). It does not
 * cover F32 Disarm, which, when the user explicitly invokes it, does change one checkbox on the
 * fictional store (see disarm-content.spec.ts). Synthetic fictional content only.
 */
import { test, expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { launch, teardown, capture, SHOP, type Env } from '../fixtures/pages/_support/env.js';

type Reg = { type: string; target: string; capture: boolean; via: string };
declare global { var __sdAudit: Reg[] | undefined; var __sdAuditInstall: AuditInstall | undefined; var __sdBuy: { defaultPrevented: boolean }[] | undefined; }

/**
 * Activation/input events an interceptor of Pay would need (full list). Must equal the list inside
 * installAudit, which is serialized into another world and cannot see this module (asserted).
 */
const INTERCEPT = new Set(['click', 'auxclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'submit', 'touchstart', 'touchend']);
/** Touch handler properties exist only on touch-enabled builds; elsewhere assigning them registers nothing. */
const OPTIONAL_ON = new Set(['ontouchstart', 'ontouchend']);

type AuditInstall = { status: 'installed' | 'already' | 'failed'; types: string[]; wrapped: string[]; missing: string[]; skippedOptional: string[] };

/**
 * Installed in a world before content.js: logs every listener registration (type + coarse target,
 * no page text) through addEventListener, every on<type> property setter (HTMLElement, SVGElement,
 * MathMLElement and Document prototypes, and window's OWN descriptors — Window.prototype has none in
 * Chromium) and setAttribute/setAttributeNS/toggleAttribute of any on* attribute. A required
 * descriptor that is missing or cannot be wrapped makes it report 'failed' (the test then fails).
 */
function installAudit(): AuditInstall {
  const TYPES = ['click', 'auxclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'submit', 'touchstart', 'touchend'];
  const OPTIONAL = ['ontouchstart', 'ontouchend'];
  const g = globalThis as typeof globalThis & { __sdAudit?: Reg[] };
  if (g.__sdAudit) return { status: 'already', types: TYPES, wrapped: [], missing: [], skippedOptional: [] };
  const log: Reg[] = []; g.__sdAudit = log;
  const desc = (t: unknown): string => t === window ? 'window' : t === document ? 'document'
    : t instanceof Element ? `${t.tagName.toLowerCase()}${t.id ? `#${t.id}` : ''}${t.classList.length ? `.${[...t.classList].join('.')}` : ''}` : Object.prototype.toString.call(t);
  const orig = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, l: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) {
    log.push({ type: String(type), target: desc(this), capture: typeof o === 'boolean' ? o : o?.capture === true, via: 'addEventListener' });
    return orig.call(this, type, l, o);
  };
  const wrapped: string[] = [], missing: string[] = [], skippedOptional: string[] = [];
  const holders: [string, object][] = [['HTMLElement.prototype', HTMLElement.prototype], ['SVGElement.prototype', SVGElement.prototype], ['Document.prototype', Document.prototype], ['window', window]];
  const mathml = (globalThis as { MathMLElement?: { prototype: object } }).MathMLElement;
  if (mathml) holders.push(['MathMLElement.prototype', mathml.prototype]);
  for (const [name, holder] of holders) {
    for (const t of TYPES) {
      const p = `on${t}`;
      const d = Object.getOwnPropertyDescriptor(holder, p);
      if (!d?.set) { (OPTIONAL.includes(p) ? skippedOptional : missing).push(`${name}.${p}`); continue; }
      const set = d.set;
      try {
        Object.defineProperty(holder, p, { ...d, set(this: unknown, v: unknown) { log.push({ type: t, target: desc(this), capture: false, via: p }); set.call(this, v); } });
        wrapped.push(`${name}.${p}`);
      } catch { missing.push(`${name}.${p} (not wrappable)`); }
    }
  }
  const isOn = (n: unknown): boolean => /^on/i.test(String(n));
  const sa = Element.prototype.setAttribute, sans = Element.prototype.setAttributeNS, ta = Element.prototype.toggleAttribute;
  Element.prototype.setAttribute = function (this: Element, n: string, v: string) { if (isOn(n)) log.push({ type: String(n).slice(2).toLowerCase(), target: desc(this), capture: false, via: 'setAttribute' }); return sa.call(this, n, v); };
  Element.prototype.setAttributeNS = function (this: Element, ns: string | null, n: string, v: string) { const local = String(n).split(':').pop() ?? ''; if (isOn(local)) log.push({ type: local.slice(2).toLowerCase(), target: desc(this), capture: false, via: 'setAttributeNS' }); return sans.call(this, ns, n, v); };
  Element.prototype.toggleAttribute = function (this: Element, n: string, f?: boolean) { if (isOn(n)) log.push({ type: String(n).slice(2).toLowerCase(), target: desc(this), capture: false, via: 'toggleAttribute' }); return f === undefined ? ta.call(this, n) : ta.call(this, n, f); };
  wrapped.push('Element.prototype.setAttribute', 'Element.prototype.setAttributeNS', 'Element.prototype.toggleAttribute');
  const result: AuditInstall = { status: missing.length === 0 ? 'installed' : 'failed', types: TYPES, wrapped, missing, skippedOptional };
  (globalThis as typeof globalThis & { __sdAuditInstall?: AuditInstall }).__sdAuditInstall = result;
  return result;
}

/** The install must be complete and use the full list; otherwise the audit is not trusted (fail, never continue). */
function expectInstalled(r: AuditInstall, world: string): void {
  expect(r.missing, `${world}: expected on* descriptors missing or unwrappable`).toEqual([]);
  expect(r.status, world).toBe('installed');
  expect(new Set(r.types), `${world}: audit list`).toEqual(INTERCEPT);
  for (const h of ['HTMLElement.prototype', 'SVGElement.prototype', 'Document.prototype', 'window'])
    for (const t of INTERCEPT) if (!OPTIONAL_ON.has(`on${t}`)) expect(r.wrapped, world).toContain(`${h}.on${t}`);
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
  const isoInstall = await isolated(e, tabId, installAudit);
  const mainInstall = await page.evaluate(() => globalThis.__sdAuditInstall);
  console.log(`[observation] audit install: ISOLATED wrapped ${isoInstall.wrapped.length} (optional skipped: ${isoInstall.skippedOptional.join(', ') || 'none'}); MAIN wrapped ${mainInstall?.wrapped.length ?? 0}`);
  expectInstalled(isoInstall, 'ISOLATED');
  expect(mainInstall).toBeDefined();
  expectInstalled(mainInstall!, 'MAIN');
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

test('CONTROL: deliberate ISOLATED-world registrations (listener with preventDefault, on* properties, on* attribute) are all logged; the page sees defaultPrevented', async () => {
  const { page, tabId } = await openStore();
  expectInstalled(await isolated(e, tabId, installAudit), 'ISOLATED');
  await capture(e, tabId);
  await isolated(e, tabId, () => {
    document.addEventListener('click', (ev) => { if ((ev.target as Element | null)?.closest?.('button.buy')) ev.preventDefault(); }, true);
    // Each other registration path the audit wraps must be logged too (on* property on HTMLElement,
    // SVGElement and window's own descriptor; an on* attribute). These handlers do nothing.
    const buyBtn = document.querySelector('button.buy') as HTMLButtonElement;
    buyBtn.onclick = () => undefined;
    buyBtn.setAttribute('onmousedown', '');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.onpointerdown = () => undefined;
    window.onkeydown = () => undefined;
    return true;
  });
  await page.locator('button.buy').click();
  expect(await page.evaluate(() => globalThis.__sdBuy ?? [])).toEqual([{ defaultPrevented: true }]);
  const iso = await isolated(e, tabId, () => globalThis.__sdAudit ?? null);
  expect(iso!.filter((x) => INTERCEPT.has(x.type))).toEqual([
    { type: 'click', target: 'document', capture: true, via: 'addEventListener' },
    { type: 'click', target: 'button.buy', capture: false, via: 'onclick' },
    { type: 'mousedown', target: 'button.buy', capture: false, via: 'setAttribute' },
    { type: 'pointerdown', target: 'svg', capture: false, via: 'onpointerdown' },
    { type: 'keydown', target: 'window', capture: false, via: 'onkeydown' },
  ]);
  await page.close();
});

test('F25 Show on page registers NO listener of any type in either world (shown, ambiguous and page_changed paths)', async () => {
  const { page, tabId } = await openStore();
  expectInstalled(await isolated(e, tabId, installAudit), 'ISOLATED');
  const mainInstall = await page.evaluate(() => globalThis.__sdAuditInstall);
  expectInstalled(mainInstall!, 'MAIN');
  const r = await capture(e, tabId);
  const ev = r.snippets.find((s) => s.visibility === 'visible' && s.text.includes('then $119.88/year'));
  expect(ev).toBeDefined();
  const isoBefore = (await isolated(e, tabId, () => globalThis.__sdAudit ?? null))!;
  const mainBefore = await page.evaluate(() => globalThis.__sdAudit ?? []);
  // Sensitivity: the capture's own staleness listener is in the ISOLATED log already.
  expect(isoBefore.some((x) => x.type === 'change' && x.target === 'document' && x.capture)).toBe(true);
  const send = (msg: unknown) => e.harness.evaluate(async ([t, m]) => {
    try { const res = await chrome.tabs.sendMessage(t, m, { frameId: 0 }); return res === undefined ? 'no-reply' : res; } catch (err) { return `rejected:${String(err).slice(0, 60)}`; }
  }, [tabId, msg] as const);
  const base = { type: 'sd.showOnPage', revision: r.revision, evidenceId: ev!.evidenceId };
  expect(await send({ ...base, quote: 'then $119.88/year' })).toEqual({ status: 'shown' });
  expect(await send({ ...base, quote: '7-day free trial' })).toEqual({ status: 'ambiguous' });
  expect(await send({ ...base, revision: `sha256:${'0'.repeat(64)}`, quote: 'then $119.88/year' })).toEqual({ status: 'page_changed' });
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('then $119.88/year');
  const isoAfter = (await isolated(e, tabId, () => globalThis.__sdAudit ?? null))!;
  const mainAfter = await page.evaluate(() => globalThis.__sdAudit ?? []);
  console.log(`[observation] F25 registrations: ISOLATED +${isoAfter.length - isoBefore.length}, MAIN +${mainAfter.length - mainBefore.length}`);
  expect(isoAfter.slice(isoBefore.length)).toEqual([]);
  expect(mainAfter.slice(mainBefore.length)).toEqual([]);
  await page.close();
});
