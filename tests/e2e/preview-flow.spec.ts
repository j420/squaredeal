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

// ── F03 Promise Tests (WP2; appended) ───────────────────────────────────────────────────────
test('F03 promise tests: exact "cancel at any time" wording is quoted and tested at three times; the paraphrase is not', async ({ page }) => {
  const w = await watch(page);
  const promises = () => panel(page).locator('.sd-promises');
  await page.goto(`${previewUrl}#s=stream-monthly-a&t=${T}&m=none`);
  await check(page);
  await confirmIntent(page);
  await expect(crash(page)).toBeVisible();
  await expect(promises().getByRole('heading', { name: 'Promise tests: “cancel anytime”' })).toBeVisible();
  await expect(promises().locator('.sd-promise > figure blockquote').first()).toHaveText('“You can cancel at any time.”');
  const items = promises().getByRole('list', { name: 'Cancellation times tested' }).first().locator(':scope > li');
  await expect(items).toHaveCount(3);
  const statuses = await items.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset['status'] ?? ''));
  for (const s of statuses) expect(['hold', 'fail', 'unknown']).toContain(s);
  const words = await items.locator('.sd-pill__word').allTextContents();
  expect(words.every((x) => ['Holds', 'Fails', 'Can’t tell'].includes(x))).toBe(true);
  await expect(promises()).toContainText('model-based check');
  await expect(promises()).toContainText('not legal advice');
  await expect(promises()).not.toContainText(/guarantee/i);
  console.log(`[observation] stream-monthly-a promise cases: ${JSON.stringify(statuses)} — ${JSON.stringify(await items.locator(':scope > p:not(.sd-muted)').allTextContents())}`);
  await panel(page).evaluate((root) => { for (const d of root.querySelectorAll('details')) d.open = true; });
  const ax = await new AxeBuilder({ page }).include('#sd-preview-panel').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);

  // Same page with paraphrased terms ("Cancel whenever you like"): no exact phrase → nothing to test.
  await page.goto(`${previewUrl}#s=stream-monthly-a&t=${T}&m=paraphrase`);
  await page.reload();
  await check(page);
  await confirmIntent(page);
  await expect(crash(page)).toBeVisible();
  await expect(promises()).toContainText('nothing to test');
  await expect(promises().locator('.sd-promise-case')).toHaveCount(0);
  expect(w.external).toEqual([]);
  expect(await w.violations()).toEqual([]);
  expect(w.errors).toEqual([]);
});
