/**
 * F36 Escape Hatch, rules-only slice. Real Chromium.
 *
 *  A. The fictional account/cancellation flow on the built store (apps/web/dist, strict CSP, no
 *     extension): every screen renders with the fictional banner, no form, no link, no leftover
 *     token, axe clean; the in-page buttons move through the flow; the checkout opens it.
 *  B. The real unpacked TEST extension (strict extension CSP + Trusted Types, real content.js, real
 *     panel opened as a full tab) reads each screen on the fixture shop origin: the classification
 *     shown matches the screen (expected kinds live HERE only), nothing on the page is clicked,
 *     focused, typed or navigated by the extension, a record event is added only on an explicit
 *     click, and there is zero egress beyond a no-extension baseline (differential rule, ADR-0004).
 * N7 (on-device classification): only its fail-closed path — this Chromium has no on-device model, so
 * the real guard refuses before any model exists and the panel says so (real Gemini Nano NOT RUN).
 */
import { test, expect, chromium, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACCOUNT_SCREEN_IDS, ensureStoreBuilt, startStoreServer, type StaticServer } from './store-server';
import { launch, teardown, openFixture, startFixtureServer, resolverArgs, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import { startSink, type Hit } from '../security/sink.js';

/** A demo-clock time in the past: dated confirmation wording is only accepted up to the capture time. */
const CLOCK = '2026-11-02T00:00Z';
const hashFor = (c: string): string => `#v=account&c=${c}&t=${encodeURIComponent(CLOCK)}`;
const BANNER = 'Fictional demo store — no real payments, no real accounts.';
const TITLE = 'Fictional demo store — Square Deal test checkout';
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
const STEP_COUNT = /\bstep\s*\d|\b\d+\s+(?:more\s+)?steps?\b|\b(?:one|two|three|four|five)\s+(?:more\s+)?steps?\b|\bof\s+\d+\b/i;

/** Expected classification per screen (test-only answer key; never shipped in the page or extension). */
const EXPECT: Record<(typeof ACCOUNT_SCREEN_IDS)[number], { heading: string; kind: string; quote: string; offer: string | null }> = {
  c1: { heading: 'Your account', kind: 'An account page with a way to start cancelling', quote: 'Cancel plan', offer: null },
  c2: { heading: 'Before you go', kind: 'An offer to keep your plan', quote: 'Stay with us and get 50% off your next 3 months: $4.99 per month instead of $9.99.', offer: null },
  c3: { heading: 'Confirm cancellation', kind: 'A screen asking you to confirm that you want to cancel', quote: 'Confirm cancellation', offer: null },
  c4: { heading: 'Request received', kind: 'A message that your cancellation request was received', quote: 'We’ve received your cancellation request on Mon 2 Nov 2026, 00:00 UTC.', offer: 'Add to my record: I requested cancellation' },
  c5: { heading: 'Cancellation complete', kind: 'A message that your cancellation has taken effect', quote: 'Your subscription has been cancelled.', offer: 'Add to my record: I saw a cancellation confirmation' },
};

// ------------------------------------------------------------------------------------ A. store only

test.describe('A. fictional cancellation flow on the built store (strict CSP, no extension)', () => {
  let srv: StaticServer;
  test.beforeAll(async () => { ensureStoreBuilt(); srv = await startStoreServer(); });
  test.afterAll(async () => { await srv.close(); });
  test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date('2026-12-01T00:00:30Z')); });

  test('the screen switcher offers exactly the account screen set, with neutral labels', async ({ page }) => {
    await page.goto(`${srv.storeUrl}${hashFor('c1')}`);
    const values = await page.locator('#account-screen option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(values).toEqual([...ACCOUNT_SCREEN_IDS]);
    const labels = await page.locator('#account-screen option').allTextContents();
    expect(labels).toEqual(ACCOUNT_SCREEN_IDS.map((_, i) => `Account flow — screen ${i + 1}`));
  });

  for (const id of ACCOUNT_SCREEN_IDS) {
    test(`${id}: banner, no form or link, no leftover tokens, zero serious axe violations`, async ({ page }) => {
      const errors: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (err) => errors.push(err.message));
      await page.goto(`${srv.storeUrl}${hashFor(id)}`);
      await expect(page.locator('#account-screen')).toHaveValue(id);
      await expect(page.getByRole('note')).toContainText(BANNER);
      await expect(page.locator('h1')).toHaveText(EXPECT[id].heading);
      await expect(page.locator('form')).toHaveCount(0);
      await expect(page.locator('a, iframe, img, object, embed')).toHaveCount(0);
      expect(await page.locator('main').textContent()).not.toMatch(/\{[a-zA-Z0-9]+\}/);
      expect(await page.locator('main').textContent()).not.toMatch(STEP_COUNT);
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze();
      expect(severe(r.violations as AxeViolation[])).toEqual([]);
      console.log(`[axe] store account ${id}: ${r.violations.length} violations of any impact`);
      expect(errors).toEqual([]);
    });
  }

  test('request-received and effective wording are distinct screens, with dates from the demo clock', async ({ page }) => {
    await page.goto(`${srv.storeUrl}${hashFor('c4')}`);
    await expect(page.locator('main')).toContainText('We’ve received your cancellation request on Mon 2 Nov 2026, 00:00 UTC.');
    await expect(page.locator('main')).toContainText('Your subscription is not cancelled yet.');
    await expect(page.locator('main')).not.toContainText('has been cancelled');
    await page.getByRole('button', { name: '+ 1 day' }).click();
    await page.locator('#account-screen').selectOption('c5');
    await expect(page.locator('main')).toContainText('Your subscription has been cancelled.');
    await expect(page.locator('main')).toContainText('Cancellation took effect on Tue 3 Nov 2026, 00:00 UTC.');
    await expect(page.locator('main')).not.toContainText('received your cancellation request');
    expect(new URL(page.url()).hash).toBe('#v=account&c=c5&t=2026-11-03T00%3A00Z');
  });

  test('the user moves through the flow with the page’s own buttons; nothing is submitted', async ({ page }) => {
    await page.goto(`${srv.storeUrl}${hashFor('c1')}`);
    await page.getByRole('button', { name: 'Cancel plan' }).click();
    await expect(page.locator('h1')).toHaveText('Before you go');
    await expect(page.locator('h1')).toBeFocused();
    await page.getByRole('button', { name: 'Accept offer' }).click();
    await expect(page.getByTestId('account-status')).toHaveText('Demo: nothing is changed. This fictional store has no real accounts.');
    await page.getByRole('button', { name: 'Continue to cancel' }).click();
    await expect(page.locator('h1')).toHaveText('Confirm cancellation');
    await page.getByRole('button', { name: 'Confirm cancellation' }).click();
    await expect(page.locator('h1')).toHaveText('Request received');
    await expect(page.locator('#account-screen')).toHaveValue('c4');
  });

  test('the checkout’s demo controls open the account page and come back', async ({ page }) => {
    await page.goto(`${srv.storeUrl}#s=stream-monthly-a`);
    await expect(page.locator('#scenario')).toHaveValue('stream-monthly-a');
    await page.getByRole('button', { name: 'Open the fictional account page (cancellation flow)' }).click();
    await expect(page.locator('h1')).toHaveText('Your account');
    expect(new URL(page.url()).hash).toBe('#v=account&c=c1&t=2026-12-01T00%3A00Z');
    await page.getByRole('button', { name: 'Back to the fictional checkout' }).click();
    await expect(page.locator('#scenario')).toBeVisible();
  });

  test('an unknown screen id falls back to the account page and says so', async ({ page }) => {
    await page.goto(`${srv.storeUrl}#v=account&c=zz`);
    await expect(page.locator('h1')).toHaveText('Your account');
    await expect(page.getByText('This link had an unknown screen value, so the default was used.')).toBeVisible();
  });
});

// ------------------------------------------------------------------------------------ B. extension

test.describe('B. Escape Hatch in the real TEST extension on the fixture shop origin', () => {
  test.describe.configure({ mode: 'serial' });
  let e: Env;
  let BASELINE_HOSTS = new Set<string>();

  test.beforeAll(async () => {
    if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
    // Differential baseline: same browser and pages, NO extension.
    const sink = await startSink();
    const fx = await startFixtureServer();
    const dir = mkdtempSync(join(tmpdir(), 'sd-escape-base-'));
    const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: resolverArgs(fx.port, sink.port) });
    const p = await ctx.newPage();
    for (const id of ACCOUNT_SCREEN_IDS) { await p.goto(`${SHOP}/store/${hashFor(id)}`); await p.waitForLoadState('load'); }
    await p.waitForTimeout(3000);
    await ctx.close(); await sink.close(); await fx.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    BASELINE_HOSTS = new Set(sink.hits.map(hostOf));
    console.log(`[baseline] hosts contacted with NO extension: ${[...BASELINE_HOSTS].join(', ') || '(none)'}`);
    e = await launch();
  });
  test.afterAll(async () => { if (e) await teardown(e); });

  type Guards = { submits: number; clicks: number; inputs: number; changes: number; focus: number; keys: number; pointer: number; hashchanges: number };
  async function installGuards(page: Page): Promise<void> {
    await page.evaluate(() => {
      const g = { submits: 0, clicks: 0, inputs: 0, changes: 0, focus: 0, keys: 0, pointer: 0, hashchanges: 0 };
      (window as unknown as { __sdGuards: typeof g }).__sdGuards = g;
      const on = (t: string, f: (ev: Event) => void): void => { window.addEventListener(t, f, true); };
      on('submit', () => { g.submits += 1; });
      on('hashchange', () => { g.hashchanges += 1; });
      for (const t of ['click', 'auxclick', 'dblclick', 'contextmenu']) on(t, () => { g.clicks += 1; });
      for (const t of ['focus', 'focusin', 'blur', 'focusout']) on(t, (ev) => { if (ev.target instanceof Element) g.focus += 1; });
      for (const t of ['keydown', 'keyup', 'keypress']) on(t, () => { g.keys += 1; });
      for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']) on(t, () => { g.pointer += 1; });
      on('input', () => { g.inputs += 1; });
      on('change', () => { g.changes += 1; });
    });
  }
  const guards = (page: Page): Promise<Guards> => page.evaluate(() => (window as unknown as { __sdGuards: Guards }).__sdGuards);
  const ZERO: Guards = { submits: 0, clicks: 0, inputs: 0, changes: 0, focus: 0, keys: 0, pointer: 0, hashchanges: 0 };

  async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
    const panel = await e.ctx.newPage();
    const errors: string[] = [];
    panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    panel.on('pageerror', (err) => errors.push(err.message));
    await panel.goto(`chrome-extension://${e.id}/panel.html`);
    await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
    return { panel, errors };
  }
  /**
   * Pick the fixture tab by its id (from the harness), not by title: several fixture tabs share the
   * store's title, and Chrome's tab list can briefly still contain a tab the previous test closed.
   */
  async function pick(panel: Page, title: string, tabId: number): Promise<void> {
    const select = panel.getByRole('combobox', { name: 'Tab to check' });
    const option = select.locator(`option[value="${tabId}"]`);
    for (let i = 0; i < 20 && (await option.count()) === 0; i++) {
      await panel.getByRole('button', { name: 'Refresh tab list' }).click();
      if ((await option.count()) === 0) await panel.waitForTimeout(100);
    }
    await expect(option).toHaveText(`${title} — ${SHOP}`);
    await select.selectOption(String(tabId));
  }
  const hatch = (panel: Page) => panel.locator('details.sd-panel__escape');
  async function readScreen(panel: Page): Promise<void> {
    const d = hatch(panel);
    if (!(await d.evaluate((x) => (x as HTMLDetailsElement).open))) await d.locator('summary').click();
    await d.getByRole('button', { name: 'Read this screen' }).click();
    await expect(d.getByRole('heading', { name: 'What this screen appears to be' })).toBeVisible({ timeout: 15_000 });
  }
  /** Open one screen in a fresh fixture tab, guard it, and read it from the panel. */
  async function readStoreScreen(panel: Page, hash: string): Promise<Page> {
    const { page, tabId } = await openFixture(e, `store/${hash}`);
    await expect(page.locator('h1')).toBeVisible();
    await installGuards(page);
    await pick(panel, TITLE, tabId);
    await readScreen(panel);
    return page;
  }

  test('save a record, then read every account screen: classification, quoted evidence, explicit-click event only; nothing on the page is touched; zero egress; axe clean', async () => {
    test.setTimeout(120_000);
    const sinkBefore = e.sink.hits.length;
    const reqBefore = e.fixtures.requests.length;
    const { panel, errors } = await openPanel();

    // A saved record to add to (existing step-4 flow on the fictional fixture checkout).
    const checkout = await openFixture(e, 'panel-honest-trial.html');
    await pick(panel, 'Checkout · Brightline Annual (fictional)', checkout.tabId);
    await panel.getByRole('button', { name: 'Check this page' }).click();
    await expect(panel.getByText('Read: Checkout · Brightline Annual (fictional)')).toBeVisible({ timeout: 15_000 });
    await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
    await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
    await panel.getByRole('button', { name: 'Review requirements' }).click();
    await panel.getByRole('button', { name: 'Confirm requirements' }).click();
    await panel.getByRole('button', { name: 'Save a record on this device' }).click();
    await panel.getByRole('button', { name: 'Save the selected fields' }).click(); // F33 preview: keep the default selection
    await expect(panel.getByRole('region', { name: 'Your record' })).toBeVisible();

    for (const id of ACCOUNT_SCREEN_IDS) {
      const want = EXPECT[id];
      const page = await readStoreScreen(panel, hashFor(id));
      const d = hatch(panel);
      await expect(d.getByText(want.kind, { exact: true })).toBeVisible();
      await expect(d.locator('q', { hasText: want.quote }).first()).toBeVisible();
      await expect(d.getByText('I can’t tell — which screen is this?')).toHaveCount(0);
      await expect(d.locator('a, [href]')).toHaveCount(0);
      expect(await d.innerText()).not.toMatch(STEP_COUNT);
      const buttons = (await d.getByRole('button').allInnerTexts()).map((t) => t.trim());
      expect(buttons, id).toEqual(['Read this screen', ...(want.offer ? [want.offer] : [])]);
      if (id === 'c4') {
        // Request received: never offered as a confirmation; added only on the explicit click.
        expect(buttons).not.toContain('Add to my record: I saw a cancellation confirmation');
        await expect(panel.getByText('You reported a cancellation request.')).toHaveCount(0);
        await d.getByRole('button', { name: want.offer! }).click();
        await expect(d.getByText('Added to your record as your report. Your record now shows: Cancel requested (not yet confirmed).')).toBeVisible();
        await expect(panel.getByText('You reported a cancellation request.')).toBeVisible();
        await expect(panel.getByText('You reported seeing a cancellation confirmation.')).toHaveCount(0);
      }
      console.log(`[observation] ${id}: ${want.kind}`);
      // The extension read the page; it did not click, focus, type, change or navigate anything.
      await page.waitForTimeout(300);
      expect(await guards(page), id).toEqual(ZERO);
      await expect(page.locator('h1')).toHaveText(want.heading);
      expect(new URL(page.url()).hash).toBe(`#v=account&c=${id}&t=2026-11-02T00%3A00Z`);
    }
    // c5 was read but its offer not clicked: still no confirmation event.
    await expect(panel.getByText('You reported seeing a cancellation confirmation.')).toHaveCount(0);

    await hatch(panel).scrollIntoViewIfNeeded();
    const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(ax.violations as AxeViolation[])).toEqual([]);
    const shots = process.env.SD_PANEL_SHOTS;
    if (shots) await panel.screenshot({ path: `${shots}/escape-hatch.png`, fullPage: true });

    await panel.waitForTimeout(1500);
    expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
    const leaks = e.sink.hits.slice(sinkBefore).filter((h) => FORBIDDEN_HOST.test(hostOf(h)) || !BASELINE_HOSTS.has(hostOf(h)) || /Stream Box|Brightline/.test(h.bytes.toString('latin1')));
    expect(leaks.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
    const extra = e.fixtures.requests.slice(reqBefore).filter((r) => !/^shop\.sd-fixture\.test\/(store\/|assets\/[A-Za-z0-9_.-]+|panel-honest-trial\.html|fixture\.css|favicon\.ico)$/.test(r));
    expect(extra, 'the merchant origin saw only the page loads themselves').toEqual([]);
    await panel.close();
  });

  test('screens read so far (c1 → c3 → c4, then an unknown screen): read order, no total; the unknown screen shows the saved checkout’s own cancellation wording; N7 not available → rules only; zero egress', async () => {
    test.setTimeout(120_000);
    const sinkBefore = e.sink.hits.length;
    const { panel, errors } = await openPanel();
    const checkout = await openFixture(e, 'panel-honest-trial.html');
    const checkoutText = (await checkout.page.locator('body').innerText()).replace(/\s+/g, ' ');
    await pick(panel, 'Checkout · Brightline Annual (fictional)', checkout.tabId);
    await panel.getByRole('button', { name: 'Check this page' }).click();
    await expect(panel.getByText('Read: Checkout · Brightline Annual (fictional)')).toBeVisible({ timeout: 15_000 });
    await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
    await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
    await panel.getByRole('button', { name: 'Review requirements' }).click();
    await panel.getByRole('button', { name: 'Confirm requirements' }).click();
    await panel.getByRole('button', { name: 'Save a record on this device' }).click();
    await panel.getByRole('button', { name: 'Save the selected fields' }).click(); // F33 preview: keep the default selection
    await expect(panel.getByRole('region', { name: 'Your record' })).toBeVisible();

    const d = hatch(panel);
    const seen = d.locator('section', { has: panel.getByRole('heading', { name: 'Screens you have read so far' }) });
    const said = d.locator('section', { has: panel.getByRole('heading', { name: 'What the checkout page said about cancelling' }) });
    for (const id of ['c1', 'c3', 'c4'] as const) {
      const page = await readStoreScreen(panel, hashFor(id));
      await expect(d.getByText(EXPECT[id].kind, { exact: true })).toBeVisible();
      await expect(said).toHaveCount(0); // recognised screens never show it
      await page.waitForTimeout(200);
      expect(await guards(page), id).toEqual(ZERO);
    }
    await expect(seen.locator('li')).toHaveText([`Appeared to be: ${EXPECT.c1.kind}`, `Appeared to be: ${EXPECT.c3.kind}`, `Appeared to be: ${EXPECT.c4.kind}`]);
    await expect(seen.getByText('Square Deal only knows the screens you have read; it doesn’t know how many more there are.', { exact: false })).toBeVisible();
    await expect(seen.locator('ol')).toHaveCount(0);

    // An unrecognised screen on the same site (the store's checkout page).
    const unknownPage = await readStoreScreen(panel, '#s=trial-annual-a&t=2026-12-01T00%3A00Z&m=none');
    await expect(d.getByText('I can’t tell — which screen is this?')).toBeVisible();
    await expect(seen.locator('li')).toHaveText([`Appeared to be: ${EXPECT.c1.kind}`, `Appeared to be: ${EXPECT.c3.kind}`, `Appeared to be: ${EXPECT.c4.kind}`, 'A screen Square Deal didn’t recognise']);
    expect(await seen.innerText()).not.toMatch(/\d/);
    const quotes = (await said.locator('q').allInnerTexts()).map((t) => t.trim());
    console.log(`[observation] saved checkout cancellation quotes: ${JSON.stringify(quotes)}`);
    expect(quotes.length).toBeGreaterThan(0);
    // Verbatim from the saved checkout page (panel-honest-trial.html), never paraphrased.
    for (const q of quotes) expect(checkoutText, q).toContain(q);
    expect(quotes.some((q) => /processed within 72 hours/.test(q))).toBe(true);
    // N7: Chromium here has no on-device model, so the guard refuses before any model exists: rules only, said plainly.
    await expect(d.getByText('The on-device model was not used for this screen (not available on this device, or its answer could not be checked).')).toBeVisible();
    await expect(d.getByText('Suggestion from the on-device model', { exact: false })).toHaveCount(0);
    await expect(d.locator('a, [href]')).toHaveCount(0);
    expect(await d.innerText()).not.toMatch(STEP_COUNT);
    expect((await d.getByRole('button').allInnerTexts()).map((t) => t.trim())).toEqual(['Read this screen', 'Use my answer']);
    await unknownPage.waitForTimeout(200);
    expect(await guards(unknownPage)).toEqual(ZERO);

    const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(ax.violations as AxeViolation[])).toEqual([]);
    await panel.waitForTimeout(1500);
    expect(errors).toEqual([]);
    const leaks = e.sink.hits.slice(sinkBefore).filter((h) => FORBIDDEN_HOST.test(hostOf(h)) || !BASELINE_HOSTS.has(hostOf(h)) || /Stream Box|Brightline/.test(h.bytes.toString('latin1')));
    expect(leaks.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
    await panel.close();
  });

  test('the page changes after it was read → the result and its offer are cleared (revision binding)', async () => {
    const { panel, errors } = await openPanel();
    const page = await readStoreScreen(panel, hashFor('c4'));
    const d = hatch(panel);
    await expect(d.getByText(EXPECT.c4.kind, { exact: true })).toBeVisible();
    // The USER (this test) switches the fictional page to another screen; the content script reports the new revision.
    await page.locator('#account-screen').selectOption('c3');
    await expect(d.getByText('The page changed after it was read, so this result was cleared. Read the screen again.')).toBeVisible({ timeout: 10_000 });
    await expect(d.getByRole('heading', { name: 'What this screen appears to be' })).toHaveCount(0);
    expect((await d.getByRole('button').allInnerTexts()).map((t) => t.trim())).toEqual(['Read this screen']);
    await d.getByRole('button', { name: 'Read this screen' }).click();
    await expect(d.getByText(EXPECT.c3.kind, { exact: true })).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
    await panel.close();
  });

  test('a checkout page is not a cancellation screen: "I can’t tell — which screen is this?"; the answer is the user’s report; no record button without a saved record', async () => {
    const { panel, errors } = await openPanel();
    const page = await readStoreScreen(panel, '#s=trial-annual-a&t=2026-12-01T00%3A00Z&m=none');
    const d = hatch(panel);
    await expect(d.getByText('I can’t tell — which screen is this?')).toBeVisible();
    await expect(d.getByText('No wording Square Deal recognises from a cancellation screen.')).toBeVisible();
    await d.getByLabel('A message that your cancellation request was received').check();
    await d.getByRole('button', { name: 'Use my answer' }).click();
    await expect(d.getByText('Your answer: A message that your cancellation request was received. This is your report; Square Deal did not check it.', { exact: false })).toBeVisible();
    await expect(d.getByText('To keep this in a record, save a record of the purchase first.')).toBeVisible();
    expect((await d.getByRole('button').allInnerTexts()).map((t) => t.trim())).toEqual(['Read this screen', 'Use my answer']);
    await page.waitForTimeout(300);
    expect(await guards(page)).toEqual(ZERO);
    await expect(page.getByTestId('order-status')).toHaveText('');
    const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(ax.violations as AxeViolation[])).toEqual([]);
    expect(errors).toEqual([]);
    await panel.close();
  });
});
