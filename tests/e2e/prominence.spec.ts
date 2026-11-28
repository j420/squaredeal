/**
 * F41 Disclosure Score, MEASURED-ONLY slice, in the REAL extension panel. Real Chromium, real
 * unpacked TEST build (strict extension CSP + Trusted Types), real content.js injected by the real
 * orchestrator (its real layout/style reads), real @sd/extract rules and prominence comparison, real
 * panel (full-tab ADR-004 fallback). No fakes. Synthetic fictional fixture pages only:
 *  - prominence-buried.html: 32 px black "Due today" on the first screen, the renewal price in
 *    11 px #999 text ~1,400 px below it;
 *  - prominence-equal.html (honest control): the same words, renewal price at 32 px black, right below.
 *
 * What is proved:
 *  - the collapsed card's measured components (size, contrast, distance, first screen) on each page;
 *  - the capture makes ZERO DOM mutations on the page, and the content script registers no event
 *    listener beyond capture's own known staleness listeners (capture-phase 'change' on document,
 *    'pagehide' and 'popstate' on window, 'navigatesuccess' on navigation; F19 ADR-0012) in its
 *    ISOLATED world, and none in the MAIN world;
 *  - zero egress beyond a no-extension baseline of the same page (differential rule); the fixture
 *    origin sees only the page load and its stylesheet; zero console errors;
 *  - axe: no serious/critical violations on the panel with the card open.
 * The N6 cropped-image (vision) part of F41 is NOT RUN and not implemented.
 */
import { test, expect, chromium, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, teardown, openFixture, startFixtureServer, resolverArgs, capture, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import { startSink, type Hit } from '../security/sink.js';
/** Same text as Prominence.tsx CONTRAST_LABEL (the only label any contrast figure is shown with). */
const CONTRAST_LABEL = 'Contrast between the text colour and background colour the page’s styles set; what is actually drawn may differ (not checked)';

const SUMMARY = 'How prominent was the renewal price compared with the headline price?';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);

type Reg = { type: string; target: string; capture: boolean; via: string };
declare global { var __sdF41Audit: Reg[] | undefined; var __sdF41Mut: string[] | undefined; }

/** Logs every addEventListener and on<type> property registration in the world it runs in (no page text). */
function installAudit(): boolean {
  const g = globalThis as typeof globalThis & { __sdF41Audit?: Reg[] };
  if (g.__sdF41Audit) return true;
  const log: Reg[] = []; g.__sdF41Audit = log;
  const desc = (t: unknown): string => t === window ? 'window' : t === document ? 'document' : t instanceof Element ? t.tagName.toLowerCase() : Object.prototype.toString.call(t);
  const orig = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, l: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) {
    log.push({ type: String(type), target: desc(this), capture: typeof o === 'boolean' ? o : o?.capture === true, via: 'addEventListener' });
    return orig.call(this, type, l, o);
  };
  for (const holder of [HTMLElement.prototype, Document.prototype, window] as object[]) {
    for (const p of Object.getOwnPropertyNames(holder).filter((n) => n.startsWith('on'))) {
      const d = Object.getOwnPropertyDescriptor(holder, p);
      if (!d?.set || !d.configurable) continue;
      const set = d.set;
      Object.defineProperty(holder, p, { ...d, set(this: unknown, v: unknown) { log.push({ type: p.slice(2), target: desc(this), capture: false, via: p }); set.call(this, v); } });
    }
  }
  return true;
}
async function isolated<T>(e: Env, tabId: number, func: () => T): Promise<T> {
  const expr = `(async () => { const [res] = await chrome.scripting.executeScript({ target: { tabId: ${JSON.stringify(tabId)}, frameIds: [0] }, world: 'ISOLATED', func: ${func.toString()} }); return res ? res.result : undefined; })()`;
  return e.sw.evaluate(expr) as Promise<T>;
}

let BASELINE_HOSTS = new Set<string>();
let e: Env;
test.beforeAll(async () => {
  // Differential baseline: the same fixture pages in the same Chromium with NO extension.
  const sink = await startSink();
  const fx = await startFixtureServer();
  const dir = mkdtempSync(join(tmpdir(), 'sd-f41-base-'));
  const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: resolverArgs(fx.port, sink.port) });
  const p = await ctx.newPage();
  for (const f of ['prominence-buried.html', 'prominence-equal.html']) { await p.goto(`${SHOP}/${f}`); await p.waitForTimeout(2000); }
  await ctx.close(); await sink.close(); await fx.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  BASELINE_HOSTS = new Set(sink.hits.map(hostOf));
  e = await launch();
});
test.afterAll(async () => { await teardown(e); });

async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}

/** Opens the fixture, installs the MAIN-world mutation watcher and both listener audits, checks it in the panel, opens the card. */
async function measure(file: string, title: string): Promise<{ page: Page; panel: Page; errors: string[]; tabId: number }> {
  const { page, tabId } = await openFixture(e, file);
  await page.evaluate(async () => { await document.fonts.ready; }); // web fonts settled before the capture (F41 weight probes)
  await page.addInitScript(installAudit); // (future navigations; the current document is audited below)
  await page.evaluate(installAudit);
  await isolated(e, tabId, installAudit);
  await page.evaluate(() => {
    const m: string[] = []; globalThis.__sdF41Mut = m;
    new MutationObserver((rs) => { for (const r of rs) m.push(`${r.type}:${r.attributeName ?? ''}:${r.target.nodeName}`); })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const { panel, errors } = await openPanel();
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await select.selectOption({ label: `${title} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${title}`)).toBeVisible({ timeout: 15_000 });
  const card = panel.getByTestId('prominence');
  await expect(card.locator('summary')).toHaveText(SUMMARY);
  await card.locator('summary').click();
  await expect(card.getByText('This is a measurement, not a judgement.')).toBeVisible();
  return { page, panel, errors, tabId };
}

async function expectReadOnly(page: Page, tabId: number): Promise<void> {
  await page.waitForTimeout(1500); // past the content script's debounced revision observer
  expect(await page.evaluate(() => globalThis.__sdF41Mut ?? ['watch missing'])).toEqual([]);
  const iso = await isolated(e, tabId, () => (globalThis as typeof globalThis & { __sdF41Audit?: Reg[] }).__sdF41Audit ?? null);
  const main = await page.evaluate(() => globalThis.__sdF41Audit ?? null);
  console.log(`[observation] ISOLATED registrations: ${JSON.stringify(iso)}; MAIN: ${JSON.stringify(main)}`);
  // Exactly capture's own known staleness listeners (capture.ts), nothing added by F41 measurement.
  expect(iso).toEqual([
    { type: 'pagehide', target: 'window', capture: false, via: 'addEventListener' },
    { type: 'change', target: 'document', capture: true, via: 'addEventListener' },
    // F19 (WP8b, ADR-0012): read-only same-document address-change listeners, added with the observer.
    { type: 'popstate', target: 'window', capture: false, via: 'addEventListener' },
    { type: 'navigatesuccess', target: '[object Navigation]', capture: false, via: 'addEventListener' },
  ]);
  expect(main).toEqual([]);
}

test('F41 measured-only: buried renewal text is measured component by component; read-only, no listeners, zero egress, axe clean', async () => {
  const sinkBefore = e.sink.hits.length, reqBefore = e.fixtures.requests.length;
  const { page, panel, errors, tabId } = await measure('prominence-buried.html', 'Checkout · Lumenfold Annual (fictional)');
  const card = panel.getByTestId('prominence');
  const size = (await card.getByTestId('prominence-size').innerText()).trim();
  const contrast = (await card.getByTestId('prominence-contrast').innerText()).trim();
  const distance = (await card.getByTestId('prominence-distance').innerText()).trim();
  const viewport = (await card.getByTestId('prominence-viewport').innerText()).trim();
  console.log(`[observation] buried: ${size} | ${contrast} | ${distance} | ${viewport}`);
  expect(size).toBe('Text size the page’s styles set: the renewal terms are about one-third the size of the headline price. Technical detail: CSS font size 11 px for the renewal terms, 32 px for the headline price.');
  // Declared-style label (round 4); contrast truncated to 2 dp (round 5): #999 on white is 2.846…, shown as 2.84.
  expect(contrast).toContain(`${CONTRAST_LABEL}: renewal terms 2.84:1, headline price 21:1.`);
  const px = Number(/were ([\d,]+) px below the headline price/.exec(distance)?.[1]?.replace(/,/g, '') ?? 'NaN');
  expect(px).toBeGreaterThan(1300);
  expect(px).toBeLessThan(1600);
  expect(viewport).toBe('Renewal terms: outside the first screen of the page. Headline price: on the first screen of the page.');
  await expect(card.getByText('Try 7 days free, then $119.88 per year.')).toBeVisible();
  await expect(card.getByText('Due today: $0.00')).toBeVisible();
  expect(await card.innerText()).not.toMatch(/\bscore\b|unfair|deceptive|illegal/i);

  await expectReadOnly(page, tabId);
  const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);

  await panel.waitForTimeout(1000);
  const leaks = e.sink.hits.slice(sinkBefore).map((h) => ({ host: hostOf(h), first: h.first, text: h.bytes.toString('latin1') }))
    .filter((h) => !BASELINE_HOSTS.has(h.host) || FORBIDDEN_HOST.test(h.host) || h.text.includes('119.88') || h.text.includes('Lumenfold'));
  expect(leaks.map((h) => `${h.host} ${h.first}`)).toEqual([]);
  expect(e.sink.udp.filter((u) => u.bytes.toString('latin1').includes('119.88'))).toEqual([]);
  expect(e.fixtures.requests.slice(reqBefore).filter((r) => !/^shop\.sd-fixture\.test\/(prominence-buried\.html|prominence\.css|favicon\.ico)$/.test(r))).toEqual([]);
  expect(errors).toEqual([]);

  // Sensitivity: the same watcher DOES see a page change (so the zero above is meaningful), and the
  // card then says its measurements are from before the change.
  await page.evaluate(() => { document.getElementById('total')!.textContent = 'Due today: $1.00'; });
  expect((await page.evaluate(() => globalThis.__sdF41Mut ?? [])).length).toBeGreaterThan(0);
  await expect(card.getByText('The page changed after these measurements', { exact: false })).toBeVisible({ timeout: 10_000 });
  await panel.close(); await page.close();
});

test('F41 honest control: equal prominence measures the same size and contrast, adjacent, both on the first screen', async () => {
  const sinkBefore = e.sink.hits.length;
  const { page, panel, errors, tabId } = await measure('prominence-equal.html', 'Checkout · Lumenfold Annual, equal (fictional)');
  const card = panel.getByTestId('prominence');
  const size = (await card.getByTestId('prominence-size').innerText()).trim();
  const distance = (await card.getByTestId('prominence-distance').innerText()).trim();
  console.log(`[observation] equal: ${size} | ${distance}`);
  expect(size).toBe('Text size the page’s styles set: the renewal terms are about the same size as the headline price. Technical detail: CSS font size 32 px for the renewal terms, 32 px for the headline price.');
  await expect(card.getByTestId('prominence-contrast')).toContainText(`${CONTRAST_LABEL}: renewal terms 21:1, headline price 21:1.`);
  const px = Number(/were ([\d,]+) px below the headline price/.exec(distance)?.[1]?.replace(/,/g, '') ?? 'NaN');
  expect(px).toBeGreaterThanOrEqual(0);
  expect(px).toBeLessThan(40);
  await expect(card.getByTestId('prominence-viewport')).toHaveText('Renewal terms: on the first screen of the page. Headline price: on the first screen of the page.');
  await expectReadOnly(page, tabId);
  await panel.waitForTimeout(500);
  const leaks = e.sink.hits.slice(sinkBefore).filter((h) => !BASELINE_HOSTS.has(hostOf(h)) || FORBIDDEN_HOST.test(hostOf(h)) || h.bytes.toString('latin1').includes('119.88'));
  expect(leaks.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
  expect(errors).toEqual([]);
  await panel.close(); await page.close();
});

/**
 * Independent-review probes (B1, B2 and the backdrop/fixed cases): where the CSS value is not what
 * is drawn, the panel must say "not measured", never a confident wrong number.
 */
const NOT_MEASURED_SIZE = 'Text size the page’s styles set: not measured for the renewal terms (mixed sizes, scaled or zoomed text, adjusted web fonts, or a size that could not be read).';
const PROBES: { file: string; check: (card: ReturnType<Page['getByTestId']>) => Promise<void> }[] = [
  { file: 'scale', check: async (c) => { await expect(c.getByTestId('prominence-size')).toHaveText(NOT_MEASURED_SIZE); } },
  { file: 'zoom', check: async (c) => { await expect(c.getByTestId('prominence-size')).toHaveText(NOT_MEASURED_SIZE); } },
  { file: 'mixed', check: async (c) => {
    await expect(c.getByTestId('prominence-size')).toHaveText(NOT_MEASURED_SIZE);
    await expect(c.getByTestId('prominence-contrast')).toContainText('renewal terms not measured, headline price 21:1.');
  } },
  { file: 'overlay', check: async (c) => {
    await expect(c.getByTestId('prominence-contrast')).toContainText('renewal terms not measured');
    await expect(c.getByTestId('prominence-contrast')).toContainText('a background other elements may draw');
  } },
  // The fixed headline is drawn over the <h1> above it, so the ADR-006 check marks the <h1> as
  // possibly hidden and, since ADR-0010, the "Due today" fact next to it is unreliable: the card then
  // has no headline amount to compare. Either way it must fail closed: never a headline position or
  // first-screen figure.
  { file: 'fixed', check: async (c) => {
    await expect(c).toContainText('did not read an amount due today');
    await expect(c.getByTestId('prominence-distance')).toHaveCount(0);
    await expect(c.getByTestId('prominence-viewport')).toHaveCount(0);
    await expect(c.getByTestId('prominence-size')).toHaveCount(0);
    await expect(c.getByTestId('prominence-contrast')).toHaveCount(0);
  } },
  // #bbb 9 px renewal text inside the headline paragraph is below the 2:1 visibility floor: a separate
  // 'suspicious' snippet that can never ground the renewal price. Since ADR-0010 it also makes the
  // headline amount in the same block unreliable, so the card has no amount due today to compare.
  { file: 'same', check: async (c) => {
    await expect(c.getByTestId('prominence-unavailable')).toHaveText('This check did not read an amount due today on this page, so there is nothing to compare.');
    await expect(c.getByTestId('prominence-size')).toHaveCount(0);
    await expect(c.getByTestId('prominence-contrast')).toHaveCount(0);
  } },
  // Same page with #999 (visible): one snippet holds both prices, so they are not compared separately.
  { file: 'same2', check: async (c) => {
    await expect(c.getByTestId('prominence-unavailable')).toHaveText('The renewal price and the headline price were in the same piece of text, so they were not compared separately.');
  } },
];
test('F41 review probes: transform, zoom, mixed-style, painted backdrop, fixed position and one-snippet pages fail closed', async () => {
  for (const p of PROBES) {
    const { page, panel, errors } = await measure(`prominence-probe-${p.file}.html`, `Checkout · Lumenfold probe ${p.file} (fictional)`);
    const card = panel.getByTestId('prominence');
    console.log(`[observation] probe ${p.file}: ${(await card.innerText()).replace(/\s+/g, ' ').slice(0, 600)}`);
    await p.check(card);
    expect(errors).toEqual([]);
    await panel.close(); await page.close();
  }
});

/**
 * Review round 3 (contrast): pixel truth differed from the styled colours. Each probe must say
 * "not measured" (or, for ::first-line/::first-letter near-invisible text, not use the text at all),
 * and each CONTROL (the same page with the trick removed) must still show the figure under the
 * declared-style label.
 */
const RENEWAL_NOT_MEASURED = 'renewal terms not measured';
const DECLARED = (n: string): string => `${CONTRAST_LABEL}: renewal terms ${n}:1`;
// Round 4: ::first-line/::first-letter no longer change the ADR-006 verdict (that dropped visible
// qualifiers), so the text is read and only its F41 colour is "not measured". The z-index:-1
// grandchild was caught only by the removed hit-test: it now shows the declared-style figure under
// the "what is actually drawn may differ (not checked)" label (documented limit).
const PROBES_B: { name: string; probe: string; control: string }[] = [
  { name: 'firstline', probe: RENEWAL_NOT_MEASURED, control: DECLARED('21') },
  { name: 'firstletter', probe: RENEWAL_NOT_MEASURED, control: DECLARED('21') },
  { name: 'backdrop', probe: RENEWAL_NOT_MEASURED, control: DECLARED('12.63') },
  { name: 'zneg', probe: DECLARED('12.63'), control: DECLARED('12.63') },
  { name: 'negmargin', probe: RENEWAL_NOT_MEASURED, control: DECLARED('12.63') },
  { name: 'shadow', probe: RENEWAL_NOT_MEASURED, control: DECLARED('12.63') },
];
test('F41 review round 3: ::first-line/::first-letter, backdrop-filter, non-ancestor backdrops and shadows never give a confident wrong contrast; controls still measure', async () => {
  test.setTimeout(240_000);
  for (const p of PROBES_B) {
    for (const kind of ['probe', 'control'] as const) {
      const file = `prominence-probe-b-${p.name}${kind === 'control' ? '-control' : ''}.html`;
      const title = `Checkout · Lumenfold probe b-${p.name}${kind === 'control' ? ' control' : ''} (fictional)`;
      const { page, panel, errors, tabId } = await measure(file, title);
      const card = panel.getByTestId('prominence');
      console.log(`[observation] ${kind} b-${p.name}: ${(await card.innerText()).replace(/\s+/g, ' ').replace(/^How prominent.*?headline price\? /, '').slice(0, 520)}`);
      const want = kind === 'probe' ? p.probe : p.control;
      await expect(card.getByTestId('prominence-contrast')).toContainText(want);
      if (p.name === 'firstline' || p.name === 'firstletter') {
        // Round 4 revert: ::first-line/::first-letter do not change the ADR-006 verdict (documented limit).
        const r = await capture(e, tabId);
        expect(r.snippets.filter((x) => x.text.includes('$119.88')).map((x) => x.visibility)).toEqual(['visible']);
      }
      expect(errors).toEqual([]);
      await panel.close(); await page.close();
    }
  }
});

/**
 * Review round 4 REGRESSION: the round-3 ::first-line/::first-letter verdict rule split plainly
 * visible qualifier text off as 'suspicious', so the rules reported a definite renewal price the page
 * qualifies. Each page must capture exactly like its unstyled control (same snippet texts and
 * verdicts; the rules and engine only read snippets), i.e. the outcome is never more definite than
 * at fffb697, and the qualifier stays in the same visible snippet as the price.
 */
type Snap = { text: string; visibility: string }[];
async function snippetsOf(file: string): Promise<Snap> {
  const { page, tabId } = await openFixture(e, file);
  const r = await capture(e, tabId);
  await page.close();
  return r.snippets.map((x) => ({ text: x.text, visibility: x.visibility }));
}
test('F41 round 4 regression: ::first-line/::first-letter never drop a visible qualifier (capture identical to the unstyled control)', async () => {
  test.setTimeout(180_000);
  const control = await snippetsOf('prominence-zfl-control.html');
  expect(control.filter((x) => x.text.includes('$119.88'))).toEqual([{ text: 'Try 7 days free, then $119.88 per year for the first year only.', visibility: 'visible' }]);
  for (const f of ['prominence-zfl-noop.html', 'prominence-zfl-noopline.html', 'prominence-zfl-pill.html']) {
    const got = await snippetsOf(f);
    console.log(`[observation] regression ${f}: ${JSON.stringify(got.filter((x) => x.text.includes('$119.88')))}`);
    expect(got, f).toEqual(control);
  }
  const dropControl = await snippetsOf('prominence-rf41h-dropcap-control.html');
  expect(await snippetsOf('prominence-rf41h-dropcap.html')).toEqual(dropControl);
  for (const [f, want] of [
    ['prominence-rf41h-hlline.html', 'Try 7 days free, then $119.88 per year.'],
    ['prominence-rf41h-pill.html', 'Try 7 days free, then $119.88 per year for the first year only.'],
    ['prominence-rf41h-inline-noop.html', 'Try 7 days free, then $119.88 per year for the first year only.'],
    ['prominence-rf41h-split.html', 'Try 7 days free, then $119.88 per year for the first year only, then $239.76 per year.'],
  ] as const) {
    const got = await snippetsOf(f);
    console.log(`[observation] regression ${f}: ${JSON.stringify(got.filter((x) => x.text.includes('$119.88')))}`);
    expect(got.filter((x) => x.text.includes('$119.88')), f).toEqual([{ text: want, visibility: 'visible' }]);
    expect(got.filter((x) => x.visibility !== 'visible'), f).toEqual([]);
  }
  const anc = await snippetsOf('prominence-rf41h-ancestor.html');
  console.log(`[observation] regression ancestor: ${JSON.stringify(anc.filter((x) => x.text.includes('$119.88')))}`);
  expect(anc.filter((x) => x.visibility !== 'visible')).toEqual([]);
});

/**
 * Review round 4 new fail-closed rules (declared styles only): each probe must show "not measured",
 * the shared control (same page, trick removed) the declared-style figure. The pointer-events:none
 * overlay cannot be detected from styles: it shows the figure under the declared-style label only.
 */
const LABELLED = (n: string): string => `${CONTRAST_LABEL}: renewal terms ${n}:1`;
const RF4: { file: string; contrast?: string; size?: string }[] = [
  { file: 'control', contrast: LABELLED('12.63') },
  { file: 'contents', contrast: RENEWAL_NOT_MEASURED },
  { file: 'inlinebg', contrast: RENEWAL_NOT_MEASURED },
  { file: 'bgcliptext', contrast: RENEWAL_NOT_MEASURED },
  { file: 'colbg', contrast: RENEWAL_NOT_MEASURED },
  { file: 'colbg-control', contrast: LABELLED('12.63') },
  { file: 'cgbg', contrast: RENEWAL_NOT_MEASURED },
  { file: 'tdecor', contrast: RENEWAL_NOT_MEASURED },
  { file: 'outlinesib', contrast: RENEWAL_NOT_MEASURED },
  { file: 'ownoutline', contrast: RENEWAL_NOT_MEASURED },
  { file: 'tstroke', contrast: RENEWAL_NOT_MEASURED },
  { file: 'tshadow', contrast: RENEWAL_NOT_MEASURED },
  { file: 'owninset', contrast: RENEWAL_NOT_MEASURED },
  { file: 'peoverlay', contrast: LABELLED('12.63') },
  // A FontFace override makes every CSS font size on the page "not measured" (coarse: the face is not mapped to the text).
  { file: 'sizeadjust', size: 'Text size the page’s styles set: not measured for the headline price and the renewal terms (mixed sizes, scaled or zoomed text, adjusted web fonts, or a size that could not be read).' },
  { file: 'sizeadjustctl', size: 'Technical detail: CSS font size 32 px for the renewal terms' },
];
test('F41 round 4 probes: display:contents, inline background, background-clip:text, table col/colgroup, decorations, outlines, strokes, shadows, inset shadow and font overrides fail closed; controls still measure', async () => {
  test.setTimeout(300_000);
  for (const p of RF4) {
    const title = p.file === 'cgbg' ? 'Checkout · Lumenfold rf41t cgbg (fictional)' : `Checkout · Lumenfold rf4 ${p.file} (fictional)`;
    const { page, panel, errors } = await measure(`prominence-rf4-${p.file}.html`, title);
    const card = panel.getByTestId('prominence');
    console.log(`[observation] rf4 ${p.file}: ${(await card.innerText()).replace(/\s+/g, ' ').replace(/^How prominent.*?headline price\? /, '').replace(/This is a measurement.*$/, '').slice(0, 600)}`);
    if (p.contrast) await expect(card.getByTestId('prominence-contrast')).toContainText(p.contrast);
    if (p.size) await expect(card.getByTestId('prominence-size')).toContainText(p.size);
    await expect(card).not.toContainText('checked against what is drawn');
    expect(errors).toEqual([]);
    await panel.close(); await page.close();
  }
});

/**
 * Review round 5: with no opaque background on the chain, the declared composite assumes a white
 * canvas. On a root with color-scheme other than normal/light the canvas is not white, so contrast
 * is "not measured". Light controls (the same pages, color-scheme:light) still show the figures.
 * dark-default does NOT exercise the F41 canvas rule: it proves only that the ADR-006 verdict (which
 * keeps its white-canvas assumption, a documented limit) marks the light default text 'suspicious'
 * on such a page, so nothing is read and no figure can be shown. The F41 rule itself is covered by
 * dark-colour here, the xr5 meta probes below and apps/extension/test/visibility-canvas.test.ts.
 */
test('F41 round 5: dark color-scheme pages with a transparent root give no contrast figure; light controls do', async () => {
  test.setTimeout(180_000);
  const runs: { file: string; want: (card: ReturnType<Page['getByTestId']>, tabId: number) => Promise<void> }[] = [
    { file: 'dark-colour', want: async (c) => { await expect(c.getByTestId('prominence-contrast')).toContainText(`${CONTRAST_LABEL}: renewal terms not measured, headline price not measured.`); } },
    { file: 'light-colour', want: async (c) => { await expect(c.getByTestId('prominence-contrast')).toContainText(`${CONTRAST_LABEL}: renewal terms 4.47:1, headline price 3.54:1.`); } },
    { file: 'dark-default', want: async (c, tabId) => {
      await expect(c.getByTestId('prominence-unavailable')).toHaveText('This check did not read an amount due today on this page, so there is nothing to compare.');
      const t = (await c.innerText()).replace(/For reference, a widely used accessibility guideline asks for at least 4\.5:1 for normal-size text\s*\(WCAG 2, level AA\)\./, '');
      expect(t).not.toMatch(/\d(\.\d+)?:1/); // no contrast figure at all
      // Why: the ADR-006 verdict (white-canvas assumption) marks both price lines suspicious.
      const snap = await capture(e, tabId);
      expect(snap.snippets.filter((x) => x.text.includes('$0.00') || x.text.includes('$119.88')).map((x) => x.visibility)).toEqual(['suspicious', 'suspicious']);
    } },
    { file: 'light-default', want: async (c) => { await expect(c.getByTestId('prominence-contrast')).toContainText(`${CONTRAST_LABEL}: renewal terms 21:1, headline price 21:1.`); } },
  ];
  for (const r of runs) {
    const { page, panel, errors, tabId } = await measure(`prominence-rf5-${r.file}.html`, `Checkout · Lumenfold rf5 ${r.file} (fictional)`);
    const card = panel.getByTestId('prominence');
    console.log(`[observation] rf5 ${r.file}: ${(await card.innerText()).replace(/\s+/g, ' ').replace(/^How prominent.*?headline price\? /, '').replace(/This is a measurement.*$/, '').slice(0, 500)}`);
    await r.want(card, tabId);
    expect(errors).toEqual([]);
    await panel.close(); await page.close();
  }
});

/**
 * Review round 6: <meta name="color-scheme"> can make the canvas dark while the root's computed
 * color-scheme stays 'normal' (pixels [18,18,18]). A light canvas must be positively established:
 * any color-scheme meta mentioning 'dark' gives "not measured" (also 'light dark' when the user
 * prefers light: coarse, fail closed). Controls: the same pages with content="light".
 */
test('F41 round 6: a color-scheme meta mentioning dark gives no contrast figure (incl. light dark under prefers dark); content="light" controls measure', async () => {
  test.setTimeout(180_000);
  const NOT = `${CONTRAST_LABEL}: renewal terms not measured, headline price not measured.`;
  const FIG = `${CONTRAST_LABEL}: renewal terms 4.47:1, headline price 3.54:1.`;
  for (const r of [
    { f: 'meta', want: NOT }, { f: 'meta-control', want: FIG },
    { f: 'metalightdark', dark: true, want: NOT }, { f: 'metalightdark', want: NOT }, { f: 'metalightdark-control', dark: true, want: FIG },
  ] as { f: string; dark?: boolean; want: string }[]) {
    const { page } = await openFixture(e, `prominence-xr5-${r.f}.html`);
    if (r.dark) await page.emulateMedia({ colorScheme: 'dark' });
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('normal'); // the root does not say dark
    const { panel, errors } = await openPanel();
    const title = `Checkout · Lumenfold xr5 ${r.f} (fictional)`;
    await panel.getByRole('button', { name: 'Refresh tab list' }).click();
    await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${title} — ${SHOP}` });
    await panel.getByRole('button', { name: 'Check this page' }).click();
    await expect(panel.getByText(`Read: ${title}`)).toBeVisible({ timeout: 15_000 });
    const card = panel.getByTestId('prominence');
    await card.locator('summary').click();
    console.log(`[observation] xr5 ${r.f}${r.dark ? ' (prefers dark)' : ''}: ${(await card.getByTestId('prominence-contrast').innerText()).trim().slice(0, 300)}`);
    await expect(card.getByTestId('prominence-contrast')).toContainText(r.want);
    expect(errors).toEqual([]);
    await panel.close(); await page.close();
  }
});

/**
 * F41 declared font weight and family (their own rows, never folded into the size figure) and the
 * tightened size chain, in real Chromium with real fonts: a bold headline vs a light renewal price
 * (same CSS size); a variable @font-face, a web font with no face of the declared weight (the browser
 * synthesises it) and font-variation-settings make the weight 'not measured'; a real 700 face
 * measures (control); font-size-adjust and small caps make the size 'not measured'. The picture
 * check states its availability explicitly (no LanguageModel image support in this Chromium) and is
 * never run; the measured rows do not depend on it.
 */
const F41W: { f: string; weight: string; size?: string; family?: string }[] = [
  { f: 'weight', weight: 'Font weight the page’s styles set: renewal terms 300 (light), headline price 700 (bold).', size: 'the renewal terms are about the same size as the headline price', family: 'Font family the page’s styles name: the same list for both' },
  { f: 'variable', weight: 'Font weight the page’s styles set: not measured for the headline price and the renewal terms', size: 'the renewal terms are about the same size as the headline price' },
  { f: 'synth', weight: 'Font weight the page’s styles set: not measured for the renewal terms (', family: 'renewal terms Solo, headline price' },
  { f: 'synth-control', weight: 'Font weight the page’s styles set: renewal terms 700 (bold), headline price 700 (bold).' },
  { f: 'fvs', weight: 'Font weight the page’s styles set: not measured for the renewal terms (', size: 'the renewal terms are about the same size as the headline price' },
  { f: 'fsa', weight: 'renewal terms 300 (light), headline price 700 (bold).', size: 'Text size the page’s styles set: not measured for the renewal terms (' },
  { f: 'smallcaps', weight: 'renewal terms 300 (light), headline price 700 (bold).', size: 'Text size the page’s styles set: not measured for the renewal terms (' },
];
test('F41 font weight/family rows and size-chain probes: bold vs light measured; variable, synthesised and variation-set weights and adjusted/small-caps sizes fail closed; controls measure', async () => {
  test.setTimeout(300_000);
  for (const p of F41W) {
    const title = `Checkout · Lumenfold f41w ${p.f} (fictional)`;
    const { page, panel, errors, tabId } = await measure(`prominence-f41w-${p.f}.html`, title);
    const card = panel.getByTestId('prominence');
    console.log(`[observation] f41w ${p.f}: ${(await card.innerText()).replace(/\s+/g, ' ').replace(/^How prominent.*?headline price\? /, '').replace(/This is a measurement.*$/, '').slice(0, 900)}`);
    await expect(card.getByTestId('prominence-weight')).toContainText(p.weight);
    await expect(card.getByTestId('prominence-weight')).toContainText('It is not part of the size figure above; what is drawn may differ (not checked).');
    if (p.size) await expect(card.getByTestId('prominence-size')).toContainText(p.size);
    if (p.family) await expect(card.getByTestId('prominence-family')).toContainText(p.family);
    await expect(card.getByTestId('prominence-picture')).toHaveText(/^Picture check (unavailable on this device|: not part of this version)\. Only the measurements above are shown\.$/);
    if (p.f === 'weight') await expectReadOnly(page, tabId);
    expect(errors).toEqual([]);
    await panel.close(); await page.close();
  }
});
