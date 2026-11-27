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
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startStoreServer, WEB_DIST, type StaticServer } from './store-server';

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
  execFileSync('pnpm', ['--filter', '@sd/web', 'build'], { stdio: 'inherit' });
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

  // FutureLab: the engine recomputes on a what-if cancellation time (no model). Just exercise it.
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
  console.log(`[observation] crash outcome across edits (before, preset, preset+free edit): ${JSON.stringify([before.crash, afterPreset.crash, afterFree.crash])}`);

  // Reset restores the original page → STALE again.
  await page.getByRole('button', { name: 'Reset this scenario and the demo clock' }).click();
  await expect(panel(page).getByText('Page changed — check again').first()).toBeVisible({ timeout: 5_000 });

  await page.waitForTimeout(300);
  expect(w.external).toEqual([]);
  expect(await w.violations()).toEqual([]);
  expect(w.errors).toEqual([]);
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

    // Keyboard only from here: focus sits on the confirmed-status line; Tab forward to the exact-time field.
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
