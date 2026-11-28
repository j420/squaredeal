/**
 * F14 Consent Replay in the REAL extension panel. Real Chromium, real unpacked TEST build (strict
 * extension CSP + Trusted Types + boot.ts guard), real content script, real @sd/extract rules, real
 * pure engine, real @sd/ui ConsentReplay. No fakes, no model. Fictional store, synthetic text only.
 *
 * For trial-annual-a and mealkit-intro-a:
 *  - every radio and checkbox in "Choose for yourself" starts unchecked (nothing preselected);
 *  - a choice that differs from the page's selection gives the neutral "You chose …; the page had …
 *    selected." sentence (no score, no judgement words);
 *  - a MAIN-world MutationObserver on the store sees ZERO mutations outside the demo harness UI
 *    from before the check to the end, and the store's DOM is byte-identical;
 *  - zero egress beyond the same page in the same Chromium with NO extension (differential rule),
 *    no forbidden host, no page text; same-origin requests to the fixture server are only the
 *    store's own page load and static assets, none carrying page text; zero console errors;
 *  - axe: no serious/critical violations on the panel with the replay open and a result shown.
 */
import { test, expect, chromium, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, teardown, startFixtureServer, resolverArgs, openFixture, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import { startSink, type Hit } from '../security/sink.js';

const TITLE = 'Fictional demo store — Square Deal test checkout';
const T = Math.floor(Date.now() / 60_000) * 60_000;
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
const storePath = (scenario: string): string => `/store/#s=${scenario}&t=${utcMinute(T)}Z&m=none`;
const HORIZON = utcMinute(T + 395 * 86_400_000);
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
/** Synthetic page text that must never leave the browser. */
const PAGE_TEXT = ['SDCANARY', '119.88', 'Fictional demo store', 'renews automatically'];
const SCENARIOS = [
  { scenario: 'trial-annual-a', label: 'trial A', meal: false },
  { scenario: 'mealkit-intro-a', label: 'meal kit', meal: true },
] as const;

type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);

type Watch = { mutations: string[] };
declare global { var __sdReplayWatch: Watch | undefined; }

let BASELINE_HOSTS = new Set<string>();
let e: Env;
test.beforeAll(async () => {
  if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
  // Differential baseline: the same store pages in the same Chromium with NO extension.
  const sink = await startSink();
  const fx = await startFixtureServer();
  const dir = mkdtempSync(join(tmpdir(), 'sd-replay-base-'));
  const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: resolverArgs(fx.port, sink.port) });
  for (const s of SCENARIOS) { const p = await ctx.newPage(); await p.goto(`${SHOP}${storePath(s.scenario)}`); await p.waitForTimeout(2000); await p.close(); }
  await ctx.close(); await sink.close(); await fx.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  BASELINE_HOSTS = new Set(sink.hits.map(hostOf));
  e = await launch();
});
test.afterAll(async () => { await teardown(e); });

async function openStore(scenario: string): Promise<Page> {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP)) await p.close(); // one store tab at a time
  const store = await e.ctx.newPage();
  await store.goto(`${SHOP}${storePath(scenario)}`);
  await store.waitForSelector('[data-sd-demo-controls]');
  return store;
}
/** MAIN-world watcher on the store: every DOM mutation outside the demo harness UI. */
async function watchStore(store: Page): Promise<void> {
  await store.evaluate(() => {
    const w: Watch = { mutations: [] };
    globalThis.__sdReplayWatch = w;
    const outsideDemo = (n: Node): boolean => { const el = n instanceof Element ? n : n.parentElement; return !el?.closest('[data-sd-demo-controls]'); };
    new MutationObserver((rs) => { for (const r of rs) if (outsideDemo(r.target)) w.mutations.push(`${r.type}:${r.attributeName ?? ''}:${(r.target as Element).nodeName}`); })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true, attributeOldValue: true, characterDataOldValue: true });
  });
}
const watched = (store: Page): Promise<Watch> => store.evaluate(() => globalThis.__sdReplayWatch ?? { mutations: ['watch missing'] });
const storeState = (store: Page) => store.evaluate(() => ({
  html: document.body.outerHTML,
  checked: [...document.querySelectorAll('input')].map((i) => `${i.id}:${String(i.checked)}`).join(','),
}));

async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}
async function checkAndConfirm(panel: Page, meal: boolean): Promise<void> {
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill(meal ? '25.00' : '0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill(HORIZON);
  if (meal) {
    await panel.getByLabel('Requirement').selectOption('eq');
    await panel.getByLabel('Units').fill('1');
  }
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible();
}

for (const { scenario, label, meal } of SCENARIOS) {
  test(`F14 panel, ${label}: nothing preselected; a different choice is described neutrally; store unchanged (0 mutations); zero egress; axe clean`, async () => {
    const sinkBefore = e.sink.hits.length;
    const udpBefore = e.sink.udp.length;
    const reqBefore = e.fixtures.requests.length;
    const store = await openStore(scenario);
    await watchStore(store);
    const storeBefore = await storeState(store);
    const { panel, errors } = await openPanel();
    await checkAndConfirm(panel, meal);

    await panel.locator('summary', { hasText: 'Choose for yourself, with nothing preselected' }).click();
    const replay = panel.locator('.sd-replay');
    await expect(replay).toBeVisible();
    await expect(replay.getByRole('heading', { name: 'Choose for yourself' })).toBeVisible();
    await expect(replay.getByRole('group', { name: 'Which option do you want?' })).toBeVisible();

    // Nothing preselected.
    const radios = replay.getByRole('radio');
    const boxes = replay.getByRole('checkbox');
    const nRadios = await radios.count();
    expect(nRadios).toBeGreaterThan(1);
    for (const c of [...await radios.all(), ...await boxes.all()]) await expect(c).not.toBeChecked();
    const optionLabels = await replay.locator('input[type=radio] + label').allTextContents();
    const addOnLabels = await replay.locator('input[type=checkbox] + label').allTextContents();
    console.log(`[observation] ${scenario} panel replay options: ${JSON.stringify(optionLabels)}; add-ons: ${JSON.stringify(addOnLabels)}`);
    // The page's own words come first for each choice.
    await expect(replay.locator('.sd-replay__choice blockquote').first()).toBeVisible();

    // Try each option; at least one differs from the page's selection and is described neutrally.
    const result = replay.getByTestId('replay-result');
    const seen: string[] = [];
    for (let i = 0; i < nRadios; i++) {
      if (i > 0) await replay.getByRole('button', { name: 'Choose again' }).click();
      await radios.nth(i).check();
      await replay.getByRole('button', { name: 'Confirm my choice' }).click();
      await expect(result).toContainText(/You chose |Same as what the page had selected\./);
      seen.push(((await result.textContent()) ?? '').replace(/\s+/g, ' '));
    }
    console.log(`[observation] ${scenario} panel per-option results: ${JSON.stringify(seen)}`);
    const different = seen.filter((s) => /You chose [^;]+; the page had [^.]+ selected\./.test(s));
    expect(different.length).toBeGreaterThan(0);
    for (const s of seen) {
      expect(s).toMatch(/Same as what the page had selected\.|You chose [^;.]+[;.]/);
      expect(s).not.toMatch(/score|manipulat|dark pattern|trick|decept|misleading|could not be read/i);
    }
    // Leave a "different" result on screen for the axe pass.
    const diffIndex = seen.findIndex((s) => different.includes(s));
    await replay.getByRole('button', { name: 'Choose again' }).click();
    for (const c of [...await radios.all(), ...await boxes.all()]) await expect(c).not.toBeChecked(); // reset to nothing selected
    await radios.nth(diffIndex).check();
    await replay.getByRole('button', { name: 'Confirm my choice' }).click();
    await expect(result).toContainText(/You chose [^;]+; the page had [^.]+ selected\./);
    await expect(replay.getByText('Kept in this panel only. It is not saved and nothing is sent.')).toBeVisible();

    const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(ax.violations as AxeViolation[])).toEqual([]);

    await replay.getByRole('button', { name: 'Skip this' }).click();
    await expect(replay.getByRole('status').first()).toHaveText('Skipped. Nothing was recorded.');

    // The store page is unchanged: zero mutations outside the demo UI, byte-identical DOM and controls.
    await panel.waitForTimeout(1000);
    const w = await watched(store);
    console.log(`[observation] ${scenario} store mutations outside the demo UI: ${w.mutations.length}`);
    expect(w.mutations).toEqual([]);
    expect(await storeState(store)).toEqual(storeBefore);
    await expect(panel.getByText('Page changed — check again')).toHaveCount(0);

    // Zero egress beyond the no-extension baseline.
    const leaks = e.sink.hits.slice(sinkBefore).map((h) => ({ host: hostOf(h), first: h.first, text: h.bytes.toString('latin1') }))
      .filter((h) => !BASELINE_HOSTS.has(h.host) || FORBIDDEN_HOST.test(h.host) || PAGE_TEXT.some((t) => h.text.includes(t)));
    expect(leaks.map((h) => `${h.host} ${h.first}`)).toEqual([]);
    expect(e.sink.udp.slice(udpBefore).filter((u) => PAGE_TEXT.some((t) => u.bytes.toString('latin1').includes(t)))).toEqual([]);
    // Same-origin requests to the fixture server (the sink above never sees these): only the store's
    // own page load and static assets, and no request line carries page text.
    const sameOrigin = e.fixtures.requests.slice(reqBefore);
    console.log(`[observation] ${scenario} fixture-server requests during the run: ${JSON.stringify(sameOrigin)}`);
    expect(sameOrigin.filter((r) => !/^shop\.sd-fixture\.test\/(store\/|assets\/[A-Za-z0-9_.-]+|favicon\.ico)$/.test(r))).toEqual([]);
    const decoded = (r: string): string => { try { return decodeURIComponent(r); } catch { return r; } };
    expect(sameOrigin.filter((r) => PAGE_TEXT.some((t) => r.includes(t) || decoded(r).includes(t)))).toEqual([]);
    expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);

    // Sensitivity: the same observer does see a change the store itself makes.
    await store.evaluate(() => { document.body.setAttribute('data-sd-test-probe', '1'); });
    await expect.poll(async () => (await watched(store)).mutations.length).toBeGreaterThan(0);
    await panel.close(); await store.close();
  });
}

/*
 * F14 'could not be read' path in the REAL panel: a fictional page with two plan radios and NEITHER
 * selected (the page's selection cannot be observed) and an add-on mentioned in text only. Every
 * choice must say the page's selected option "could not be read, so it can't be compared" — never
 * "Same as what the page had selected." and never "the page had … selected" — with zero page
 * mutations and zero egress. (A text-only add-on is not proposed by the rules extractor, so the
 * real rules-only panel never lists it as a choice; its 'could not be read' sentence stays covered
 * on the real compiler in packages/ui/test/consent-replay-observed.test.tsx.)
 */
test('F14 panel, selection not observed (both plan radios unchecked): every choice "could not be read, so it can’t be compared", never "Same…"; page unchanged (0 mutations); zero egress', async () => {
  const sinkBefore = e.sink.hits.length;
  const udpBefore = e.sink.udp.length;
  const reqBefore = e.fixtures.requests.length;
  const { page } = await openFixture(e, 'replay-unread.html');
  await page.evaluate(() => {
    const w: Watch = { mutations: [] };
    globalThis.__sdReplayWatch = w;
    new MutationObserver((rs) => { for (const r of rs) w.mutations.push(`${r.type}:${r.attributeName ?? ''}:${(r.target as Element).nodeName}`); })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const before = await storeState(page);
  expect(before.checked).toBe('plan-intro:false,plan-onetime:false');
  const { panel, errors } = await openPanel();
  const title = 'Replay unread selection (fictional)';
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${title} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${title}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('30.00');
  await panel.getByLabel('Check charges up to (UTC)').fill(HORIZON);
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible();

  await panel.locator('summary', { hasText: 'Choose for yourself, with nothing preselected' }).click();
  const replay = panel.locator('.sd-replay');
  await expect(replay).toBeVisible();
  const radios = replay.getByRole('radio');
  const n = await radios.count();
  expect(n).toBe(2);
  for (const c of await radios.all()) await expect(c).not.toBeChecked();
  const result = replay.getByTestId('replay-result');
  const seen: string[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0) await replay.getByRole('button', { name: 'Choose again' }).click();
    await radios.nth(i).check();
    await replay.getByRole('button', { name: 'Confirm my choice' }).click();
    await expect(result).toContainText('The page’s selected option could not be read, so it can’t be compared.');
    seen.push(((await result.textContent()) ?? '').replace(/\s+/g, ' '));
  }
  console.log(`[observation] replay-unread per-option results: ${JSON.stringify(seen)}`);
  for (const s of seen) {
    expect(s).toMatch(/You chose “[^”]+”\. The page’s selected option could not be read, so it can’t be compared\./);
    expect(s).not.toContain('Same as what the page had selected.');
    expect(s).not.toMatch(/the page had [^.]* selected/i);
    expect(s).not.toMatch(/score|manipulat|dark pattern|trick|decept|misleading/i);
  }

  // The page is unchanged: zero mutations, byte-identical DOM, both radios still unchecked.
  await panel.waitForTimeout(1000);
  expect((await watched(page)).mutations).toEqual([]);
  expect(await storeState(page)).toEqual(before);
  // Zero egress: nothing reached the sink (every non-fixture host resolves to it), and the fixture
  // server saw only this page and its stylesheet.
  expect(e.sink.hits.slice(sinkBefore).map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
  expect(e.sink.udp.slice(udpBefore)).toEqual([]);
  expect(e.fixtures.requests.slice(reqBefore).filter((r) => !/^shop\.sd-fixture\.test\/(replay-unread\.html|fixture\.css|favicon\.ico)$/.test(r))).toEqual([]);
  expect(errors).toEqual([]);
  // Sensitivity: the same observer does see a change the page itself makes.
  await page.evaluate(() => { document.body.setAttribute('data-sd-test-probe', '1'); });
  await expect.poll(async () => (await watched(page)).mutations.length).toBeGreaterThan(0);
  await panel.close(); await page.close();
});
