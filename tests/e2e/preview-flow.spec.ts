/**
 * Hosted no-install judge preview (/preview/, IMPLEMENTATION_PLAN §7.2(c)). Real Chromium, the real
 * built page (apps/web/dist) served from loopback with the same strict CSP as /store/ (script-src
 * 'self', no inline, connect-src 'none', Trusted Types 'none'). Real shared capture code, real
 * @sd/extract rules, real pure engine, real @sd/ui. No fakes, no model of any kind.
 *
 * Assertions are limited to properties that hold regardless of the concurrent capture fix (SP-1):
 * values that depend on it (due now, exit-plan latest time) are logged as observations, not asserted.
 */
import { test, expect, type Page, type Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { webViteBuild } from '../../scripts/node-bin.mjs';
import { startStoreServer, WEB_DIST, type StaticServer } from './store-server';
import { packDigest } from '../../packages/extract/src/pack/build';

const SHOTS = process.env.SD_PREVIEW_SHOTS ?? '';
const TITLE = 'Fictional demo store — Square Deal web preview';
const BANNER = 'Web preview on a fictional store · rules only (no AI) · nothing leaves this page — install the extension to use on-device AI on your own pages';
/** Demo clock used in docs/judge-instructions.md: trial ends Thu 3 Dec 2026, 12:00 UTC. */
const T = '2026-11-26T12:00Z';

function newest(dir: string): number {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}
function ensurePreviewBuilt(): void {
  const out = join(WEB_DIST, 'preview', 'index.html');
  const srcs = ['apps/web/preview', 'apps/web/store/src', 'apps/extension/src/content', 'apps/extension/src/panel', 'packages/ui/src', 'packages/extract/src', 'packages/engine/src']
    .map((d) => resolve(d));
  if (existsSync(out) && statSync(out).mtimeMs >= Math.max(...srcs.map(newest))) return;
  { const b = webViteBuild(); execFileSync(b.cmd, b.args, { cwd: b.cwd, stdio: 'inherit' }); }
}

type Watch = { external: string[]; all: string[]; errors: string[]; violations: () => Promise<string[]> };
async function watch(page: Page): Promise<Watch> {
  const w: Watch = { external: [], all: [], errors: [], violations: async () => [] };
  page.context().on('request', (r: Request) => {
    w.all.push(r.url());
    const u = new URL(r.url());
    if (!(u.protocol === 'data:' || u.protocol === 'about:' || u.hostname === '127.0.0.1')) w.external.push(r.url());
  });
  page.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Trusted Type/i.test(m.text())) w.errors.push(m.text()); });
  page.on('pageerror', (e) => w.errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    const g = globalThis as unknown as { __csp: string[] };
    g.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => g.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  w.violations = () => page.evaluate(() => (globalThis as unknown as { __csp: string[] }).__csp);
  return w;
}

const panel = (page: Page) => page.locator('#sd-preview-panel');
const crash = (page: Page) => panel(page).locator('.sd-crash').first();
const exitCard = (page: Page) => panel(page).locator('.sd-exit').first();
const pillOf = (card: ReturnType<typeof crash>) => card.locator('.sd-card__head .sd-pill__word').first();

async function check(page: Page): Promise<void> {
  await panel(page).getByRole('button', { name: 'Check this page' }).click();
  await expect(panel(page).getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
}
async function confirmIntent(page: Page): Promise<void> {
  const p = panel(page);
  await p.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await p.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await p.getByRole('button', { name: 'Review requirements' }).click();
  await p.getByRole('button', { name: 'Confirm requirements' }).click();
}
async function observe(page: Page, label: string): Promise<Record<string, string>> {
  const o = await panel(page).evaluate((root) => {
    const t = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const c = root.querySelector('.sd-crash');
    const x = root.querySelector('.sd-exit');
    const figs = [...root.querySelectorAll('.sd-total .sd-figure')].map((f) => `${t(f.querySelector('dt'))}=${t(f.querySelector('dd'))}`);
    return {
      crash: `${t(c?.querySelector('.sd-card__head .sd-pill__word'))} — ${t(c?.querySelector('.sd-headline'))}`,
      total: figs.join('; '),
      exit: `${t(x?.querySelector('.sd-card__head .sd-pill__word'))} — ${t(x?.querySelector('.sd-headline'))}`,
      exitLatest: x?.querySelector(':scope > .sd-latest time')?.getAttribute('datetime') ?? t(x?.querySelector(':scope > .sd-latest')),
      provenance: [...root.querySelectorAll('.sd-provenance .sd-lane')].map((l) => t(l)).join(' || '),
    };
  });
  console.log(`[observation] ${label}: ${JSON.stringify(o)}`);
  return o;
}

let srv: StaticServer;
let previewUrl: string;
test.beforeAll(async () => {
  ensurePreviewBuilt();
  srv = await startStoreServer();
  previewUrl = `${srv.origin}/preview/`;
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
});
test.afterAll(async () => { await srv.close(); });

test('honest trial: banner, rules-only provenance, Crash test "Conflicts" naming the $119.88 renewal; zero egress, zero CSP errors', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const w = await watch(page);
  await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
  await expect(panel(page).getByTestId('preview-banner')).toHaveText(BANNER);
  await expect(page.locator('#scenario')).toHaveValue('trial-annual-a');
  await expect(panel(page).getByText('Nothing read yet', { exact: false })).toBeVisible();

  // Layout ≥1100px: store on the left, panel on the right, side by side.
  const sb = await page.locator('#pv-store-root').boundingBox();
  const pb = await panel(page).boundingBox();
  expect(sb && pb && pb.x >= sb.x + sb.width - 1 && pb.y < sb.y + 200).toBeTruthy();

  await check(page);
  await expect(panel(page).locator('.sd-provenance').getByText('Rules only', { exact: true })).toBeVisible();
  await expect(panel(page).getByText(/Gemini Nano on this device/)).toHaveCount(0);
  await expect(panel(page).getByText('Check a page and confirm what you want to see the crash test.')).toBeVisible();

  await confirmIntent(page);
  await expect(pillOf(crash(page))).toHaveText('Conflicts');
  await expect(crash(page).locator('.sd-headline')).toHaveText('Conflicts with what you asked for');
  await expect(crash(page)).toContainText('$119.88');
  await expect(crash(page)).toContainText(/renewal charge of \$119\.88/);
  const o = await observe(page, 'trial-annual-a');
  expect(o.provenance).toContain('Rules only');

  // The capture is scoped to the store: the preview's own banner and the demo controls are never quoted.
  const quotes = (await panel(page).locator('.sd-quote, blockquote, q').allTextContents()).join(' ');
  expect(quotes).not.toContain('rules only (no AI)');
  expect(quotes).not.toContain('Mutation lab');

  // F02: "Due now" shows the real amount next to the projected (if you don't cancel) total.
  const figures = panel(page).locator('.sd-total .sd-figures');
  const fig = (dt: string | RegExp) => figures.locator('.sd-figure').filter({ has: page.locator('dt', { hasText: dt }) }).locator('dd');
  await expect(fig(/^Due now$/)).toHaveText('$0.00');
  await expect(fig(/^If you don’t cancel/)).toHaveText('$119.88');
  // FutureLab: the engine recomputes on a what-if cancellation time (no model). Before the modeled
  // cutoff the modeled total is $0.00 and the lab's due-now row still shows the real $0.00 beside it.
  const lab = panel(page).locator('.sd-lab');
  await lab.getByLabel('Exact time (UTC)').fill('2026-11-28T12:00:00Z');
  await lab.getByLabel('Exact time (UTC)').press('Enter');
  await expect(lab.locator('.sd-text-equivalent time')).toHaveAttribute('datetime', '2026-11-28T12:00:00Z');
  await expect(lab.locator('.sd-live .sd-lab__totals dd').first()).toHaveText('$0.00');
  const labDue = lab.locator('.sd-lab__totals > div').filter({ has: page.locator('dt', { hasText: /^Due now$/ }) }).locator('dd');
  await expect(labDue).toHaveText('$0.00');
  // The true total itself is the "don't cancel" projection and does not move with the what-if.
  await expect(fig(/^If you don’t cancel/)).toHaveText('$119.88');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'preview-1280-conflicts.png'), fullPage: true });

  await page.waitForTimeout(500);
  expect(w.external).toEqual([]);
  expect(await w.violations()).toEqual([]);
  expect(w.errors).toEqual([]);
  const resp = await page.request.get(previewUrl);
  expect(resp.headers()['content-security-policy']).toContain("connect-src 'none'");
  expect(resp.headers()['content-security-policy']).toContain("trusted-types 'none'");
  console.log(`[network] ${w.all.length} requests, all loopback: ${[...new Set(w.all.map((u) => new URL(u).pathname))].join(', ')}`);
});

test('ambiguous trial C: when cancelling takes effect is not stated, so the exit plan "Depends"', async ({ page }) => {
  const w = await watch(page);
  await page.goto(`${previewUrl}#s=trial-annual-c&t=${T}&m=none`);
  await check(page);
  await confirmIntent(page);
  await expect(crash(page)).toBeVisible();
  await expect(pillOf(exitCard(page))).toHaveText('Depends');
  await expect(exitCard(page).locator('.sd-headline')).toHaveText('Depends on something the page doesn’t say');
  await expect(pillOf(crash(page))).not.toHaveText('Matches');
  await observe(page, 'trial-annual-c');

  // Fill the gap: answering the clarification is recorded as the user's note and re-runs the engine only.
  const answers = panel(page).getByRole('group', { name: 'If you have checked, which is it?' });
  if (await answers.count()) {
    const before = await panel(page).locator('.sd-question').first().textContent();
    await answers.getByRole('button').first().click();
    await expect(panel(page).getByText(/You said: /).first()).toBeAttached();
    const after = await panel(page).locator('.sd-question').first().textContent().catch(() => null);
    console.log(`[observation] clarification answered: before="${before}" after="${after}"`);
    await observe(page, 'trial-annual-c + user answer');
  } else console.log('[observation] trial-annual-c: no clarification answers offered');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'preview-ambiguous-depends.png'), fullPage: true });
  expect(w.external).toEqual([]);
  expect(await w.violations()).toEqual([]);
  expect(w.errors).toEqual([]);
});

test('missing renewal price (trial D): Crash test "Depends", never $0; Fill the gap asks the top open question', async ({ page }) => {
  const w = await watch(page);
  await page.goto(`${previewUrl}#s=trial-annual-d&t=${T}&m=none`);
  await check(page);
  await confirmIntent(page);
  await expect(pillOf(crash(page))).toHaveText('Depends');
  await expect(crash(page).locator('.sd-headline')).toHaveText('Depends on something the page doesn’t say');
  await expect(panel(page).locator('.sd-clarify')).toContainText('Next question to check');
  await expect(panel(page)).not.toContainText(/renewal charge of \$0|Renews automatically at \$0/);
  await observe(page, 'trial-annual-d');
  expect(w.external).toEqual([]);
  expect(await w.violations()).toEqual([]);
  expect(w.errors).toEqual([]);
});

test('judge mutation: a preset edit and a free edit mark the result "Page changed — check again"; re-check updates', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const w = await watch(page);
  await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
  await check(page);
  await confirmIntent(page);
  await expect(pillOf(crash(page))).toHaveText('Conflicts');
  const before = await observe(page, 'trial-annual-a (before edit)');

  // Typing in the demo controls alone (not yet applied) does not change the page.
  await page.locator('#edit-text').fill('Draft text that is not applied yet.');
  await page.waitForTimeout(800);
  await expect(panel(page).getByText('Page changed — check again')).toHaveCount(0);

  // Preset edit → STALE.
  await page.locator('#mut-effective-time').check();
  await expect(panel(page).getByText('Page changed — check again').first()).toBeVisible({ timeout: 5_000 });
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'preview-stale.png'), fullPage: true });
  await check(page);
  await expect(panel(page).getByText('Page changed — check again')).toHaveCount(0);
  await expect(crash(page)).toBeVisible();
  const afterPreset = await observe(page, 'trial-annual-a + effective-time (re-checked)');

  // Free edit of one clause → STALE → re-check reads the judge's own text.
  await page.locator('#edit-clause').selectOption('renewal');
  await page.locator('#edit-text').fill('Your free 7-day trial ends soon. After it ends you will be charged $5.00 every year until you cancel.');
  await page.getByRole('button', { name: 'Apply edit to the page' }).click();
  await expect(panel(page).getByText('Page changed — check again').first()).toBeVisible({ timeout: 5_000 });
  await check(page);
  await expect(panel(page).getByText('Page changed — check again')).toHaveCount(0);
  await expect(crash(page)).toBeVisible();
  const afterFree = await observe(page, 'trial-annual-a + effective-time + free edit of renewal (re-checked)');
  // F28 (changing the computed result through a free edit of the renewal amount) is asserted in the
  // KNOWN GAP test below; this test only covers freshness (STALE → re-check).
  console.log(`[observation] crash outcome across edits (before, preset, preset+free edit): ${JSON.stringify([before.crash, afterPreset.crash, afterFree.crash])}`);

  // Reset restores the original page → STALE again.
  await page.getByRole('button', { name: 'Reset this scenario and the demo clock' }).click();
  await expect(panel(page).getByText('Page changed — check again').first()).toBeVisible({ timeout: 5_000 });

  await page.waitForTimeout(300);
  expect(w.external).toEqual([]);
  expect(await w.violations()).toEqual([]);
  expect(w.errors).toEqual([]);
});

/**
 * F28 free edit of the renewal AMOUNT. KNOWN GAP (WP1 found it; WP3 owns the extraction fix): the
 * rules extractor takes the renewal amount from the plan's price line only and never reads it from
 * an edited terms clause. (WP3 tried reading the "Unless you cancel before then, …" clause in waves
 * 7 rounds 1–4; integrator round 5 reverted it — it also exposed intro-limited / conditional prices
 * as the indefinite renewal price. See docs/known-limitations.md.) Today's behaviour is pinned by plain passing tests, one per case; the
 * desired behaviour is a separate test.fail() per case (expected failure until extraction is
 * fixed — then it "unexpectedly passes" and its marker must be removed, and the today-test
 * updated). Each case runs on its own, so one case failing never hides the other.
 */
const F28_EDIT = 'Your free 7-day trial ends on Thu 3 Dec 2026, 12:00 UTC. Unless you cancel before then, your Annual plan renews automatically: you will be charged $5.00 on Thu 3 Dec 2026, 12:00 UTC and every year after that.';
async function freeEditRenewalTo5(page: Page, m: 'none' | 'remove-price'): Promise<{ before: Record<string, string>; after: Record<string, string>; pill: string; crashText: string }> {
  await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=${m}`);
  await page.reload();
  await check(page);
  await confirmIntent(page);
  const before = await observe(page, `F28 ${m} before the free edit`);
  await page.locator('#edit-clause').selectOption('renewal');
  await page.locator('#edit-text').fill(F28_EDIT);
  await page.getByRole('button', { name: 'Apply edit to the page' }).click();
  await expect(panel(page).getByText('Page changed — check again').first()).toBeVisible({ timeout: 5_000 });
  await check(page);
  await expect(crash(page)).toBeVisible();
  const after = await observe(page, `F28 ${m} after the free edit to $5.00`);
  return { before, after, pill: (await pillOf(crash(page)).textContent())?.trim() ?? '', crashText: (await crash(page).textContent()) ?? '' };
}

test.describe('F28 free edit of the renewal amount (web preview)', () => {
  // WP3 round 5 (B1): the edited clause now carries an amount the rules do not read, so the page's
  // "no minimum term" / "no cancellation fee" are no longer confirmed and the projection fails closed
  // (unknown) instead of silently modelling $119.88. The $5.00 itself is still not modelled (gap).
  test('today (documented gap), original page: the clause says $5.00; the $5.00 is not modelled, and the projection is no longer the silent $119.88 (unknown)', async ({ page }) => {
    const r = await freeEditRenewalTo5(page, 'none');
    expect(r.before.total).toContain('If you don’t cancel, up to 1 Dec 2027, 00:00 UTC=$119.88');
    expect(r.after.total).toContain('If you don’t cancel, up to 1 Dec 2027, 00:00 UTC=unknown');
    expect(r.crashText).not.toContain('$5.00');
    expect(r.pill).toBe('Conflicts'); // the budget conflict; never a definite pass
  });

  test('today (documented gap), "Remove the price": the only amount on the page is the clause’s $5.00, yet the renewal stays unknown', async ({ page }) => {
    const r = await freeEditRenewalTo5(page, 'remove-price');
    expect(r.after.total).toContain('If you don’t cancel, up to 1 Dec 2027, 00:00 UTC=unknown');
    expect(r.after.total).toBe(r.before.total);
    expect(r.crashText).not.toContain('$5.00');
    expect(r.pill).toBe('Depends');
  });

  test.fail('KNOWN GAP F28 (original page): the $5.00 clause changes the computed result — modeled, or shown as a conflict', async ({ page }) => {
    const r = await freeEditRenewalTo5(page, 'none');
    expect(r.crashText.includes('$5.00') || r.pill === 'Depends').toBe(true);
  });

  test.fail('KNOWN GAP F28 ("Remove the price"): the $5.00 clause is modeled as the renewal amount', async ({ page }) => {
    const r = await freeEditRenewalTo5(page, 'remove-price');
    expect(r.after.total).toContain('$5.00');
  });
});

type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);

for (const width of [1280, 390]) {
  test(`axe: zero serious/critical violations at ${width}px (before and after a check)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const w = await watch(page);
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await expect(panel(page).getByTestId('preview-banner')).toBeVisible();
    const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
    // CSP/console checks are taken before axe runs: axe-core's own injected script is not page code.
    const preAxeViolations = await w.violations();
    const r0 = await new AxeBuilder({ page }).withTags(tags).analyze();
    expect(severe(r0.violations as AxeViolation[])).toEqual([]);

    if (width < 1100) {
      // Stacked: the panel is below the store; the top strip's button moves focus to it.
      const sb = await page.locator('#pv-store-root').boundingBox();
      const pb = await panel(page).boundingBox();
      expect(sb && pb && pb.y >= sb.y + sb.height - 1).toBeTruthy();
      await expect(page.getByText('Rules only (no AI); nothing leaves this page.', { exact: false })).toBeInViewport();
      await page.getByRole('button', { name: 'Go to the Square Deal panel' }).click();
      await expect(panel(page)).toBeFocused();
      const scrollW = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollW).toBeLessThanOrEqual(width);
    }
    await check(page);
    await confirmIntent(page);
    await expect(pillOf(crash(page))).toHaveText('Conflicts');
    await panel(page).evaluate((root) => { for (const d of root.querySelectorAll('details')) d.open = true; });
    const r1 = await new AxeBuilder({ page }).withTags(tags).analyze();
    expect(severe(r1.violations as AxeViolation[])).toEqual([]);
    console.log(`[axe] ${width}px: ${r1.passes.length} rules passed, ${r1.violations.length} violations of lower impact: ${r1.violations.map((v) => `${v.id}/${v.impact}`).join(', ') || 'none'}`);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `preview-${width}-checked.png`), fullPage: true });
    expect(w.external).toEqual([]);
    expect(preAxeViolations).toEqual([]);
  });
}

// ── WP4 (F02): FutureLab operated by keyboard only, in real Chromium ─────────────────────────────
// Demo clock T = 26 Nov 2026 12:00 UTC; trial A ends 3 Dec 2026 12:00 UTC; cancelling counts once
// processed, up to 72 h. So a request at or before 30 Nov 2026 11:59:59 UTC avoids the $119.88 renewal
// (the exit-plan latest time); between then and the renewal the outcome is a range (processing may be
// faster); a request after the renewal instant is exactly $119.88. Horizon (confirmIntent): 1 Dec 2027
// 00:00 UTC, before the second renewal, so the modeled total after the cutoff is exactly one renewal.
test.describe('F02 FutureLab keyboard (WP4)', () => {
  const lab = (page: Page) => panel(page).locator('.sd-lab');
  const live = (page: Page) => lab(page).locator('.sd-live');
  const focusedLabel = (page: Page) => page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    if (!a) return '';
    const l = a.id ? document.querySelector(`label[for="${CSS.escape(a.id)}"]`) : null;
    return (l?.textContent ?? a.textContent ?? '').trim();
  });
  async function tabTo(page: Page, name: string, key: 'Tab' | 'Shift+Tab', max = 80): Promise<void> {
    for (let i = 0; i < max; i++) {
      if (await focusedLabel(page) === name) return;
      await page.keyboard.press(key);
    }
    throw new Error(`could not reach "${name}" with ${key} in ${max} presses; at "${await focusedLabel(page)}"`);
  }

  test('F02 keyboard: Exact time + Enter across the cutoff ($0.00 → $119.88), "1 h later" by Enter, out-of-horizon alert, horizon + due-now rows, axe clean', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const w = await watch(page);
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await check(page);
    await confirmIntent(page);
    await expect(pillOf(crash(page))).toHaveText('Conflicts');
    await expect(lab(page)).toBeVisible();

    // Keyboard only from here: focus sits on the step-2 "Crash test" heading; Tab forward to the exact-time field.
    await tabTo(page, 'Exact time (UTC)', 'Tab');
    const exact = lab(page).getByLabel('Exact time (UTC)');
    await expect(exact).toBeFocused();

    // Before the modeled cutoff → $0.00.
    await page.keyboard.type('2026-11-30T11:59:59Z');
    await page.keyboard.press('Enter');
    await expect(lab(page).locator('.sd-text-equivalent time')).toHaveAttribute('datetime', '2026-11-30T11:59:59Z');
    await expect(live(page)).toHaveAttribute('aria-live', 'polite');
    await expect(live(page).locator('.sd-lab__totals dd')).toHaveText('$0.00');
    await expect(live(page)).toContainText('Modeled total if you request cancellation at');

    // Inside the processing window (processing takes UP TO 72 h, so it may or may not finish before the
    // renewal): never a definite figure — the engine's bounded range.
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('2026-11-30T12:00:01Z');
    await page.keyboard.press('Enter');
    await expect(lab(page).locator('.sd-text-equivalent time')).toHaveAttribute('datetime', '2026-11-30T12:00:01Z');
    await expect(live(page).locator('.sd-lab__totals dd')).toHaveText('$0.00 to $119.88, depending on the case');

    // After the renewal instant itself (3 Dec 2026 12:00 UTC) → exactly $119.88 (one renewal inside the horizon).
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('2026-12-03T12:00:01Z');
    await page.keyboard.press('Enter');
    await expect(lab(page).locator('.sd-text-equivalent time')).toHaveAttribute('datetime', '2026-12-03T12:00:01Z');
    await expect(live(page).locator('.sd-lab__totals dd')).toHaveText('$119.88');
    console.log(`[observation] F02 after cutoff live region: ${(await live(page).textContent())?.replace(/\s+/g, ' ').trim()}`);

    // Shift+Tab back to the "1 h later" stepper; Enter activates it (12:00:01 → 13:00:01, still $119.88).
    await tabTo(page, '1 h later', 'Shift+Tab');
    await expect(lab(page).getByRole('button', { name: '1 h later' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(lab(page).locator('.sd-text-equivalent time')).toHaveAttribute('datetime', '2026-12-03T13:00:01Z');
    await expect(live(page).locator('.sd-lab__totals dd')).toHaveText('$119.88');

    // Out of horizon: refused with role=alert; the modeled request time is unchanged.
    await tabTo(page, 'Exact time (UTC)', 'Tab');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('2028-06-01T00:00:00Z');
    await page.keyboard.press('Enter');
    const alert = lab(page).getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('after the end of the period you’re checking');
    await expect(exact).toHaveAttribute('aria-invalid', 'true');
    await expect(lab(page).locator('.sd-text-equivalent time')).toHaveAttribute('datetime', '2026-12-03T13:00:01Z');

    // Explicit horizon line and the due-now row.
    const horizon = lab(page).locator('.sd-lab__horizon');
    await expect(horizon).toBeVisible();
    await expect(horizon).toContainText('Period checked:');
    await expect(horizon).toContainText('1 Dec 2027');
    await expect(horizon).toContainText('Nothing is modeled beyond it.');
    const dueNow = lab(page).locator('.sd-lab__totals > div').filter({ has: page.locator('dt', { hasText: /^Due now$/ }) });
    await expect(dueNow).toBeVisible();
    // Since the F03 merge, DecisionFlow passes the true total to FutureLab: the row shows the real figure.
    await expect(dueNow).toContainText('$0.00');
    await expect(dueNow).not.toContainText('shown in the true total');
    console.log(`[observation] F02 FutureLab due-now row: ${(await dueNow.textContent())?.trim()}`);

    const preAxe = await w.violations();
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(r.violations as AxeViolation[])).toEqual([]);
    console.log(`[axe] F02 FutureLab after keyboard use: ${r.passes.length} passed, lower-impact: ${r.violations.map((v) => `${v.id}/${v.impact}`).join(', ') || 'none'}`);
    expect(w.external).toEqual([]);
    expect(preAxe).toEqual([]);
    expect(w.errors).toEqual([]);
  });
});

// ── Judge walkthrough (UX polish): focus after "Confirm requirements" ────────────────────────────
// The form (and its focused Confirm button) is replaced by a summary; focus must land on the step-2
// "Crash test" heading, never on <body>, and Tab must continue inside the result.
test('keyboard: Enter on "Confirm requirements" moves focus to the Crash test heading (not <body>); Tab continues in step 2', async ({ page }) => {
  const w = await watch(page);
  await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
  await check(page);
  const p = panel(page);
  await p.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await p.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await p.getByRole('button', { name: 'Review requirements' }).focus();
  await page.keyboard.press('Enter');
  const confirmBtn = p.getByRole('button', { name: 'Confirm requirements' });
  await confirmBtn.focus();
  await page.keyboard.press('Enter');
  await expect(confirmBtn).toHaveCount(0);
  const heading = p.getByRole('heading', { level: 2, name: 'Crash test' });
  await expect(heading).toBeFocused();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  await expect(heading).toHaveAttribute('tabindex', '-1');
  await expect(pillOf(crash(page))).toHaveText('Conflicts');
  await page.keyboard.press('Tab');
  const inStep2 = await page.evaluate(() => {
    const a = document.activeElement;
    const step = [...document.querySelectorAll('#sd-preview-panel .sd-step')][1];
    return !!a && a !== document.body && !!step && step.contains(a);
  });
  expect(inStep2).toBe(true);
  expect(w.external).toEqual([]);
  expect(w.errors).toEqual([]);
});

// Review of 7fd495e: focus never drops to <body> after "Change requirements", "Confirm my choice" or
// "Choose again"; the confirmed replay exposes no live-looking radios/checkboxes in the AX tree.
test('keyboard: Change requirements / Confirm my choice / Choose again keep focus in place; confirmed replay has no form controls in the AX tree', async ({ page }) => {
  const w = await watch(page);
  await page.goto(`${previewUrl}#s=mealkit-intro-a&t=${T}&m=none`);
  await check(page);
  await confirmIntent(page);
  const p = panel(page);
  const notBody = async (): Promise<void> => { expect(await page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body)).toBe(true); };

  await p.getByRole('button', { name: 'Change requirements' }).focus();
  await page.keyboard.press('Enter');
  await expect(p.getByRole('heading', { name: 'What you want' })).toBeFocused();
  await notBody();
  await confirmIntent(page);
  await expect(p.getByRole('heading', { level: 2, name: 'Crash test' })).toBeFocused();

  await p.locator('summary', { hasText: 'Choose for yourself, with nothing preselected' }).click();
  const replay = p.locator('.sd-replay');
  const radios = replay.getByRole('radio');
  await radios.nth(1).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await expect(replay.getByRole('heading', { name: 'Your choice' })).toBeFocused();
  await notBody();
  // AX tree of the confirmed state: a static summary, no radio/checkbox roles, quotes and Show on page kept.
  const ax = await replay.ariaSnapshot();
  console.log(`[observation] confirmed replay AX tree:\n${ax}`);
  expect(ax).not.toMatch(/\b(radio|checkbox)\b/);
  await expect(replay.getByRole('radio')).toHaveCount(0);
  await expect(replay.getByRole('checkbox')).toHaveCount(0);
  const done = replay.getByTestId('replay-confirmed');
  await expect(done.getByRole('heading', { name: 'What you confirmed' })).toBeVisible();
  await expect(done).toContainText('Option:');
  await expect(done.locator('blockquote').first()).toBeVisible();
  for (const b of await done.getByRole('button', { name: 'Show on page' }).all()) await expect(b).toBeEnabled();

  await replay.getByRole('button', { name: 'Choose again' }).focus();
  await page.keyboard.press('Enter');
  await expect(radios.first()).toBeFocused();
  for (const r of await radios.all()) await expect(r).not.toBeChecked();
  const r = await new AxeBuilder({ page }).include('#sd-preview-panel .sd-replay').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(r.violations as AxeViolation[])).toEqual([]);
  expect(w.external).toEqual([]);
  expect(w.errors).toEqual([]);
});

// ── F03 Promise Tests (WP2; appended) ───────────────────────────────────────────────────────
// stream-monthly-a has two plans and states "You can
// cancel at any time." once for the whole page, attributed to neither plan. Extraction fails closed
// on such unscoped text (review B1), so the preview shows the labelled section with no tested cases.
test('F03 promise tests: page-level wording on a two-plan page and paraphrased wording are not tested (fail closed); section is labelled and accessible', async ({ page }) => {
  const w = await watch(page);
  const promises = () => panel(page).locator('.sd-promises');
  for (const m of ['none', 'paraphrase']) {
    await page.goto(`${previewUrl}#s=stream-monthly-a&t=${T}&m=${m}`);
    await page.reload();
    await check(page);
    await confirmIntent(page);
    await expect(crash(page)).toBeVisible();
    await expect(promises().getByRole('heading', { name: 'Promise tests: “cancel anytime”' })).toBeVisible();
    await expect(promises()).toContainText('nothing to test');
    await expect(promises().locator('.sd-promise-case')).toHaveCount(0);
    await expect(promises()).toContainText('model-based check');
    await expect(promises()).toContainText('not legal advice');
    await expect(promises()).not.toContainText(/guarantee|Holds|Fails/i);
  }
  const ax = await new AxeBuilder({ page }).include('#sd-preview-panel').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);
  expect(w.external).toEqual([]);
  expect(await w.violations()).toEqual([]);
  expect(w.errors).toEqual([]);
});

// ── F25 "Show on page" in the web preview (WP-A; appended) ─────────────────────────────────────
// Real Chromium, real built page under the strict CSP. The highlight is the CSS Custom Highlight
// API styled by a stylesheet ::highlight() rule: no element, attribute or inline style is added to
// the store's DOM. After a page edit only the saved excerpt with the "Page changed" badge remains.
test.describe('F25 Show on page (web preview)', () => {
  const RENEWAL = 'then $119.88/year';
  const quoteFig = (page: Page, text: string) =>
    panel(page).locator('.sd-quote').filter({ visible: true }).filter({ has: page.locator('blockquote', { hasText: `“${text}”` }) });
  const highlighted = (page: Page) => page.evaluate(() => {
    const reg = (globalThis as unknown as { CSS: { highlights?: Map<string, Iterable<Range>> } }).CSS.highlights;
    const h = reg?.get('sd-show-on-page');
    return h ? [...h].map((r) => ({ text: r.toString(), inStore: document.getElementById('pv-store-root')?.contains(r.commonAncestorContainer) ?? false })) : [];
  });
  const storeHtml = (page: Page) => page.locator('#pv-store-root').evaluate((el) => el.outerHTML);

  test("'Show on page' highlights and focuses the exact renewal quote; after a page edit only the saved excerpt + STALE shows", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const w = await watch(page);
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await check(page);
    await confirmIntent(page);
    await expect(pillOf(crash(page))).toHaveText('Conflicts');

    // The stylesheet rule exists (no inline style is needed or used).
    const rule = await page.evaluate(() => [...document.styleSheets].some((s) => {
      try { return [...s.cssRules].some((r) => r.cssText.includes('::highlight(sd-show-on-page)')); } catch { return false; }
    }));
    expect(rule).toBe(true);
    expect(await page.evaluate(() => 'highlights' in CSS && typeof (globalThis as unknown as { Highlight?: unknown }).Highlight === 'function')).toBe(true);

    const fig = quoteFig(page, RENEWAL).first();
    await expect(fig).toBeVisible();
    const before = await storeHtml(page);
    await fig.getByRole('button', { name: 'Show on page' }).click();
    await expect(panel(page).getByTestId('show-on-page-status')).toHaveText('The quote is highlighted on the page.');
    expect(await highlighted(page)).toEqual([{ text: RENEWAL, inStore: true }]);
    // Focus moves to the existing control of the label that holds the quote (no tabindex added).
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('plan-annual');
    await expect(page.locator('#plan-annual')).toBeInViewport();
    expect(await storeHtml(page)).toBe(before); // no DOM writes to the merchant content
    await expect(panel(page).getByText('Page changed — check again')).toHaveCount(0); // highlighting is not a page change
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'preview-show-on-page.png') });

    // A quote that occurs more than once on the page is never highlighted (when the panel offers it).
    const dup = quoteFig(page, '7-day free trial').first();
    if (await dup.count() && await dup.getByRole('button', { name: 'Show on page' }).count()) {
      await dup.getByRole('button', { name: 'Show on page' }).click();
      await expect(panel(page).getByTestId('show-on-page-status')).toContainText('found more than once');
      expect(await highlighted(page)).toEqual([]);
    } else console.log('[observation] no "7-day free trial" quote with Show on page in the panel');

    // Mark the renewal again, then the merchant page changes.
    await fig.getByRole('button', { name: 'Show on page' }).click();
    expect(await highlighted(page)).toEqual([{ text: RENEWAL, inStore: true }]);
    await page.locator('#mut-effective-time').check();
    await expect(panel(page).getByText('Page changed — check again').first()).toBeVisible({ timeout: 5_000 });
    await expect.poll(() => highlighted(page)).toEqual([]);
    await expect(panel(page).getByTestId('show-on-page-status')).toHaveText('');
    await expect(panel(page).getByRole('button', { name: 'Show on page' })).toHaveCount(0);
    // The stale result keeps the quotes in the plain-language view: saved excerpt + badge, no button.
    await panel(page).locator('summary', { hasText: 'Plain-language view of the terms' }).click();
    const saved = quoteFig(page, RENEWAL).first();
    await expect(saved).toBeVisible();
    await expect(saved.getByRole('button', { name: 'Show on page' })).toHaveCount(0);
    await expect(saved).toContainText('Page changed — saved excerpt');

    await page.waitForTimeout(300);
    expect(w.external).toEqual([]);
    expect(await w.violations()).toEqual([]);
    expect(w.errors).toEqual([]);
  });
});

test.describe('F14 Consent Replay (web preview)', () => {
  const replay = (page: Page) => panel(page).locator('.sd-replay');
  const open = async (page: Page): Promise<void> => {
    await panel(page).locator('summary', { hasText: 'Choose for yourself, with nothing preselected' }).click();
    await expect(replay(page)).toBeVisible();
  };
  const storeState = (page: Page) => page.locator('#pv-store-root').evaluate((el) => ({
    html: el.outerHTML,
    checked: [...el.querySelectorAll('input')].map((i) => `${i.id}:${String(i.checked)}`).join(','),
  }));
  const totals = (page: Page) => panel(page).locator('.sd-total .sd-figures').first().textContent();

  for (const [scenario, label] of [['trial-annual-a', 'trial A'], ['mealkit-intro-a', 'meal kit']] as const) {
    test(`${label}: nothing preselected; choices explained neutrally, keyboard only; page, price and terms unchanged; Skip; axe clean`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      const w = await watch(page);
      await page.goto(`${previewUrl}#s=${scenario}&t=${T}&m=none`);
      await check(page);
      await confirmIntent(page);
      await expect(panel(page).locator('.sd-total .sd-figures').first()).toBeVisible();
      const storeBefore = await storeState(page);
      const totalsBefore = await totals(page);
      await open(page);

      const radios = replay(page).getByRole('radio');
      const boxes = replay(page).getByRole('checkbox');
      const nRadios = await radios.count();
      expect(nRadios).toBeGreaterThan(0);
      for (const l of [...await radios.all(), ...await boxes.all()]) await expect(l).not.toBeChecked();
      const optionLabels = await replay(page).locator('input[type=radio] + label').allTextContents();
      const addOnLabels = await replay(page).locator('input[type=checkbox] + label').allTextContents();
      console.log(`[observation] ${scenario} replay options: ${JSON.stringify(optionLabels)}; add-ons: ${JSON.stringify(addOnLabels)}`);
      await expect(replay(page).getByRole('group', { name: 'Which option do you want?' })).toBeVisible();
      await expect(replay(page).locator('.sd-replay__choice blockquote').first()).toBeVisible();

      // Keyboard only: focus the first radio, Space selects, Enter submits the form.
      await radios.first().focus();
      await page.keyboard.press('Space');
      await expect(radios.first()).toBeChecked();
      await page.keyboard.press('Enter');
      const result = replay(page).getByTestId('replay-result');
      await expect(result).toContainText(/You chose |Same as what the page had selected\./);
      const firstText = (await result.textContent()) ?? '';
      console.log(`[observation] ${scenario} first choice: ${firstText}`);
      expect(firstText).not.toMatch(/score|manipulat|dark pattern|trick|decept|misleading/i);

      // Choose again with every option: each result is one of the two neutral templates; with ≥ 2
      // options at least one differs from the page's selection.
      const seen: string[] = [];
      for (let i = 0; i < nRadios; i++) {
        await replay(page).getByRole('button', { name: 'Choose again' }).click();
        await radios.nth(i).check();
        await replay(page).getByRole('button', { name: 'Confirm my choice' }).click();
        seen.push((await result.textContent()) ?? '');
      }
      console.log(`[observation] ${scenario} per-option results: ${JSON.stringify(seen)}`);
      for (const s of seen) expect(s).toMatch(/Same as what the page had selected\.|You chose [^;]+; the page had [^.]+ selected\./);
      if (nRadios >= 2) expect(seen.some((s) => s.includes('You chose'))).toBe(true);

      await expect(replay(page).getByTestId('replay-unchanged-totals')).toContainText('Price and terms are unchanged.');
      expect(await totals(page)).toBe(totalsBefore);
      expect(await storeState(page)).toEqual(storeBefore);
      await expect(panel(page).getByText('Page changed — check again')).toHaveCount(0);

      const axe = await new AxeBuilder({ page }).include('#sd-preview-panel .sd-replay').analyze();
      expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

      await replay(page).getByRole('button', { name: 'Skip this' }).focus();
      await page.keyboard.press('Enter');
      await expect(replay(page).getByRole('status')).toHaveText('Skipped. Nothing was recorded.');
      await expect(replay(page).getByRole('radio')).toHaveCount(0);
      expect(await storeState(page)).toEqual(storeBefore);

      await page.waitForTimeout(300);
      expect(w.external).toEqual([]);
      expect(await w.violations()).toEqual([]);
      expect(w.errors).toEqual([]);
    });
  }
});

// ── WP1: synthetic demo pack, two intents, scan findings, pack file import (web preview) ──────
// Real built preview page, real shared importer, real packToEngineHints and engine, real @sd/ui.
// The demo pack is the extension test build's synthetic fixture pack (developer-authored, not
// reviewed). No model runs anywhere in these tests.
test.describe('WP1 demo pack in the web preview (F21/F23/F01)', () => {
  const PACK_ID = 'pk_sd-fixture-shop-brightline';
  const packTests = (page: Page) => crash(page).locator('.sd-pack-tests');
  async function confirmWith(page: Page, accessUntil: string | null): Promise<void> {
    const p = panel(page);
    await p.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
    await p.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
    if (accessUntil) await p.getByLabel('I need access until (UTC, optional)').fill(accessUntil);
    await p.getByRole('button', { name: 'Review requirements' }).click();
    await p.getByRole('button', { name: 'Confirm requirements' }).click();
    await expect(crash(page)).toBeVisible();
  }
  const rowTexts = async (page: Page) => (await packTests(page).locator('li.sd-pack-test').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());

  test('the preview shows the pack’s trust (bundled, not reviewed), version, digest, validTo and cache state; its tests run, none definite', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const w = await watch(page);
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    const card = panel(page).getByTestId('preview-pack');
    await expect(card.getByRole('heading', { name: 'Synthetic demo pack' })).toBeVisible();
    await expect(card).toContainText(`${PACK_ID} v1.2.0 — bundled with this page, not reviewed (trust: bundled-unreviewed)`);
    await expect(card).toContainText('Candidate tests only: they are conditional, never definite, and never change the result.');
    await expect(card.locator('dd code').first()).toHaveText('sha256:f2a50351…6c732cd3');
    await expect(card).toContainText('Valid until2027-11-20');
    await expect(card).toContainText('Built2026-11-20');
    await expect(card.getByTestId('preview-pack-cache')).toHaveText('none: the pack is part of this page; nothing was downloaded or cached. Checked when the page loaded (demo clock 2026-11-26 12:00:00 UTC).');

    await check(page);
    await confirmWith(page, null);
    await expect(pillOf(crash(page))).toHaveText('Conflicts'); // baseline unchanged by the pack
    await expect(packTests(page).getByRole('heading', { name: 'Extra tests from a pack: Bundled, not yet reviewed' })).toBeVisible();
    await expect(packTests(page)).toContainText('No result from this pack is definite.');
    await expect(packTests(page)).not.toContainText('in every reading of this test');
    await expect(packTests(page).getByTestId('pack-baseline')).toContainText('Standard check (from this page): conflicts with your budget, your renewal preference');
    // Provenance strip names the pack and its candidate trust; the local lane is still rules only.
    const prov = panel(page).locator('.sd-provenance');
    await expect(prov).toContainText(`${PACK_ID} v1.2.0`);
    await expect(prov).toContainText('Bundled, not yet reviewed: a synthetic test pack that can add test cases, not facts');
    await expect(prov.getByText('Rules only', { exact: true })).toBeVisible();
    await expect(panel(page)).not.toContainText(/reviewed pack(?! \()/);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'preview-demo-pack.png'), fullPage: true });
    await page.waitForTimeout(300);
    expect(w.external).toEqual([]);
    expect(await w.violations()).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test('F23: one pack, two synthetic intents → different candidate witnesses (labelled candidate)', async ({ page }) => {
    const w = await watch(page);
    // Intent 1: no access date. The access test cannot run; no new conflict.
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await check(page);
    await confirmWith(page, null);
    await expect(packTests(page).locator('.sd-pack-tests__count')).toHaveText('2 of 3 tests ran. New conflicts the standard check did not already find: 0.');
    const a = await rowTexts(page);
    expect(a.some((r) => r.startsWith('Keeping access. Not applicable: you did not say you need access until a date.'))).toBe(true);
    expect(a.some((r) => /the date you need access until/.test(r))).toBe(false);

    // Intent 2: access needed until 2 Dec 12:00 UTC. The same pack's access-reading test now adds a
    // conditional conflict the standard check did not find; the access test runs.
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await page.reload();
    await check(page);
    await confirmWith(page, '2026-12-02T12:00');
    await expect(packTests(page).locator('.sd-pack-tests__count')).toHaveText('3 of 3 tests ran. New conflicts the standard check did not already find: 1.');
    const b = await rowTexts(page);
    expect(b[0]).toContain('Conflicts with your budget, your renewal preference, the date you need access until (conditional: only under some readings). The standard check did not find this one.');
    expect(b[0]).toContain('Changed condition: cancel 2 days before the trial ends; reading: access ends when you ask to cancel.');
    expect(b.some((r) => r.startsWith('Keeping access: cancel request at'))).toBe(true);
    expect(b).not.toEqual(a);
    for (const r of [...a, ...b]) expect(r).not.toContain('in every reading of this test');
    console.log(`[observation] F23 intent 1 rows: ${JSON.stringify(a)}`);
    console.log(`[observation] F23 intent 2 rows: ${JSON.stringify(b)}`);
    expect(w.external).toEqual([]);
    expect(await w.violations()).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test('F01: the candidate row shows its changed condition, consequence, the pack’s quote and assumption, ranked right after the baseline row', async ({ page }) => {
    const w = await watch(page);
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await check(page);
    await confirmWith(page, '2026-12-02T12:00');
    const sec = packTests(page);
    const baseline = sec.getByTestId('pack-baseline');
    const first = sec.locator('li.sd-pack-test').first();
    // Baseline row first, then the ranked candidates.
    const order = await sec.evaluate((el) => {
      const b = el.querySelector('[data-testid=pack-baseline]');
      const li = el.querySelector('li.sd-pack-test');
      return b && li ? Boolean(b.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_FOLLOWING) : false;
    });
    expect(order).toBe(true);
    await expect(baseline).toBeVisible();
    await expect(first).toHaveAttribute('data-rank', '0');
    await expect(first.locator('.sd-pack-test__changed')).toHaveText('Changed condition: cancel 2 days before the trial ends; reading: access ends when you ask to cancel.');
    await expect(first).toContainText('Conflicts with your budget, your renewal preference, the date you need access until (conditional: only under some readings).');
    await expect(first.locator('.sd-pack-test__quote')).toHaveText(['Members keep access until the end of the current trial or billing period.', 'Brightline offers a 7-day free trial for new members.']);
    await expect(first).toContainText('From the pack’s own source text, not from this page (its wording may name a different merchant):');
    await expect(first.locator('.sd-pack-test__assumption')).toHaveText('The pack’s assumption (not checked against this page): Request two days before the trial ends, reading the access clause as ending access when the request is made.');
    const ranks = await sec.locator('li.sd-pack-test').evaluateAll((ls) => ls.map((l) => Number(l.getAttribute('data-rank'))));
    expect([...ranks].sort((x, y) => x - y)).toEqual(ranks);
    if (SHOTS) await sec.screenshot({ path: join(SHOTS, 'preview-pack-rows.png') });
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(r.violations as AxeViolation[])).toEqual([]);
    expect(w.external).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test('a judge edit that changes the page marks pack tests stale with the result (none shown for an old revision)', async ({ page }) => {
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await check(page);
    await confirmWith(page, null);
    await expect(packTests(page)).toBeVisible();
    await page.locator('#mut-access-clause').check();
    await expect(panel(page).getByText('Page changed — check again').first()).toBeVisible({ timeout: 5_000 });
    await expect(panel(page).locator('.sd-pack-tests')).toHaveCount(0);
  });
});

test.describe('WP1 F29 scan findings in the web preview', () => {
  test('trial G: the preselected optional add-on is noted with its quotes; trial A: nothing to note', async ({ page }) => {
    const w = await watch(page);
    await page.goto(`${previewUrl}#s=trial-annual-g&t=${T}&m=none`);
    await check(page);
    const scan = panel(page).locator('section', { has: page.getByRole('heading', { name: 'How this page presents its terms' }) });
    await expect(scan).toBeVisible();
    await expect(scan).toContainText('Optional add-on already ticked');
    await expect(scan).toContainText('“Add Priority Support — $4.99/month”');
    await expect(scan).toContainText('“Optional”');
    await expect(scan).not.toContainText('Nothing to note for these checks on this page.');
    console.log(`[observation] F29 trial G: ${(await scan.innerText()).replace(/\s+/g, ' ').slice(0, 400)}`);

    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await page.reload();
    await check(page);
    const scanA = panel(page).locator('section', { has: page.getByRole('heading', { name: 'How this page presents its terms' }) });
    await expect(scanA).toContainText('Nothing to note for these checks on this page.');
    await expect(scanA).not.toContainText('Optional add-on already ticked');
    expect(w.external).toEqual([]);
    expect(await w.violations()).toEqual([]);
    expect(w.errors).toEqual([]);
  });
});

test.describe('WP1 pack file import in the web preview (F21/F23)', () => {
  const STUDIO_EXPORT = 'evidence/WP1/studio-export-fake-adapter.candidate.json';
  const FIXTURE = 'apps/extension/src/panel/packs/pk_sd-fixture-shop-brightline.json';
  const status = (page: Page) => panel(page).getByTestId('pack-import-status');
  async function pick(page: Page, name: string, buffer: Buffer): Promise<void> {
    await panel(page).locator('summary', { hasText: 'Use a policy pack file (optional)' }).click();
    await panel(page).getByLabel('Pack file (JSON, up to 256 KB)').setInputFiles({ name, mimeType: 'application/json', buffer });
  }

  test('studio export (fake adapter, not real inference) → preview import: accepted as an imported candidate; not used on this store (other merchant); no network', async ({ page }) => {
    const w = await watch(page);
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await pick(page, 'pk_fictional-fitness-plus-terms-v1-0.1.0.candidate.json', readFileSync(STUDIO_EXPORT));
    await expect(status(page)).toContainText('Using imported pack (candidate, not reviewed): pk_fictional-fitness-plus-terms-v1 v0.1.0');
    await expect(status(page)).toContainText('For merchantfictional-fitness-plus');
    await expect(panel(page).getByTestId('preview-pack')).toContainText('Not in use now: you imported pk_fictional-fitness-plus-terms-v1 v0.1.0');
    await check(page);
    await confirmIntent(page);
    await expect(status(page)).toContainText('Not used on this page: it is for a different merchant, plan or region.');
    await expect(crash(page).locator('.sd-pack-tests')).toHaveCount(0);
    await expect(panel(page).locator('.sd-provenance')).toContainText('No public pack');
    await page.waitForTimeout(300);
    expect(w.external).toEqual([]);
    expect(await w.violations()).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test('importing the fixture pack file: its tests run as an imported candidate (downgraded from bundled); Stop restores the demo pack', async ({ page }) => {
    const w = await watch(page);
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await check(page);
    await confirmIntent(page);
    await expect(crash(page).locator('.sd-pack-tests').getByRole('heading', { name: 'Extra tests from a pack: Bundled, not yet reviewed' })).toBeVisible();
    await pick(page, 'brightline.json', readFileSync(FIXTURE));
    await expect(status(page)).toContainText('Using imported pack (candidate, not reviewed): pk_sd-fixture-shop-brightline v1.2.0');
    await expect(crash(page).locator('.sd-pack-tests').getByRole('heading', { name: 'Extra tests from a pack: Unreviewed (candidate)' })).toBeVisible();
    await expect(crash(page).locator('.sd-pack-tests')).toContainText('No result from this pack is definite.');
    await panel(page).getByRole('button', { name: 'Stop using this pack' }).click();
    await expect(crash(page).locator('.sd-pack-tests').getByRole('heading', { name: 'Extra tests from a pack: Bundled, not yet reviewed' })).toBeVisible();
    expect(w.external).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test('UI negatives: tampered, oversize, stale-by-clock and forged-review files', async ({ page }) => {
    const w = await watch(page);
    const text = readFileSync(FIXTURE, 'utf8');
    await page.goto(`${previewUrl}#s=trial-annual-a&t=${T}&m=none`);
    await pick(page, 'edited.json', Buffer.from(text.replace('within 72 hours', 'within 24 hours')));
    await expect(status(page)).toContainText('Not used: edited.json failed the checks. Nothing changed.');
    await expect(status(page)).toContainText('Codes: digest_mismatch');
    await panel(page).getByLabel('Pack file (JSON, up to 256 KB)').setInputFiles({ name: 'big.json', mimeType: 'application/json', buffer: Buffer.alloc(256 * 1024 + 1, 0x20) });
    await expect(status(page)).toContainText('the file is larger than 256 KB');
    // Forged "reviewed", digest recomputed by the forger: accepted only as a candidate, claim ignored.
    const raw = JSON.parse(text) as Record<string, unknown>;
    delete raw['digest'];
    raw['reviewState'] = 'reviewed';
    const signed = { ...raw, digest: await packDigest(raw as never) };
    await panel(page).getByLabel('Pack file (JSON, up to 256 KB)').setInputFiles({ name: 'forged.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(signed)) });
    await expect(status(page)).toContainText('Using imported pack (candidate, not reviewed)');
    await expect(status(page)).toContainText('The file says it is “reviewed”. That is ignored');
    // Stale by the demo clock: the same pack after its validTo.
    await page.goto(`${previewUrl}#s=trial-annual-a&t=2027-11-21T00:00Z&m=none`);
    await page.reload();
    await pick(page, 'brightline.json', Buffer.from(text));
    await expect(status(page)).toContainText('the pack is out of date');
    await expect(status(page)).toContainText('Codes: scope:stale');
    expect(w.external).toEqual([]);
    expect(w.errors).toEqual([]);
  });
});
