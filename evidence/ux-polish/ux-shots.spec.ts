/**
 * UX polish (judge-walkthrough follow-up): before/after screenshots of the touched surfaces, plus an
 * axe pass on each. Evidence only, not CI. Synthetic data only: the repo's fictional store, the
 * synthetic demo pack, the fixed hybrid fixtures and the synthetic fixture pages.
 *
 * Run from a repo root after `pnpm build`, with UX_LABEL=before|after:
 *   UX_LABEL=after pnpm exec playwright test -c evidence/ux-polish/playwright.config.ts
 * Writes evidence/ux-polish/<label>/*.png and evidence/ux-polish/<label>/axe.jsonl.
 */
import { test, chromium, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startStoreServer, type StaticServer } from '../../tests/e2e/store-server';
import { startSink } from '../../tests/security/sink.js';
import { teardown, openFixture, startFixtureServer, prepareExtension, resolverArgs, type Env } from '../../tests/fixtures/pages/_support/env.js';

const LABEL = process.env.UX_LABEL ?? 'after';
const OUT = resolve('evidence/ux-polish', LABEL);
mkdirSync(OUT, { recursive: true });
const AXE = join(OUT, 'axe.jsonl');
writeFileSync(AXE, '');
writeFileSync(join(OUT, 'observations.jsonl'), '');
const T = '2026-11-26T12:00Z';
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();

async function axe(page: Page, surface: string, include?: string): Promise<void> {
  let b = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (include) b = b.include(include);
  const r = await b.analyze();
  const line = { surface, violations: r.violations.map((v) => `${v.id}/${v.impact} x${v.nodes.length}`), seriousOrCritical: r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id), passes: r.passes.length };
  console.log(`[axe] ${JSON.stringify(line)}`);
  appendFileSync(AXE, `${JSON.stringify(line)}\n`);
}
const shot = async (target: Page | ReturnType<Page['locator']>, name: string, fullPage = false): Promise<void> => {
  const path = join(OUT, `${name}.png`);
  if ('goto' in target) await target.screenshot({ path, fullPage }); else await target.screenshot({ path });
};

test.describe('web surfaces', () => {
  test.use({ deviceScaleFactor: 2 });
  let srv: StaticServer;
  test.beforeAll(async () => { srv = await startStoreServer(); });
  test.afterAll(async () => { await srv.close(); });
  const P = (page: Page) => page.locator('#sd-preview-panel');
  async function checkAndConfirm(page: Page, s: string): Promise<void> {
    await page.goto(`${srv.origin}/preview/#s=${s}&t=${T}&m=none`); await page.reload();
    await P(page).getByRole('button', { name: 'Check this page' }).click();
    await P(page).getByText(/^Read: /).first().waitFor({ timeout: 15_000 });
    await P(page).getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
    await P(page).getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
    await P(page).getByRole('button', { name: 'Review requirements' }).click();
    await P(page).getByRole('button', { name: 'Confirm requirements' }).focus();
    await page.keyboard.press('Enter');
    await P(page).locator('.sd-crash').first().waitFor({ timeout: 15_000 });
  }

  test('preview: consent replay, pack baseline on Depends, FutureLab, demo pack card, focus after confirm', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await checkAndConfirm(page, 'mealkit-intro-a');
    const focus = await page.evaluate(() => { const a = document.activeElement; return a === document.body ? '<body>' : `${a?.tagName.toLowerCase()} "${(a?.textContent ?? '').trim().slice(0, 40)}"`; });
    console.log(`[observation] ${LABEL} focus after Enter on Confirm requirements: ${focus}`);
    appendFileSync(join(OUT, 'observations.jsonl'), `${JSON.stringify({ step: 'focus-after-confirm', focus })}\n`);
    await P(page).locator('summary', { hasText: 'Choose for yourself, with nothing preselected' }).click();
    const replay = P(page).locator('.sd-replay');
    await shot(replay, 'preview-consent-replay-open');
    const h = await replay.evaluate((el) => Math.round(el.getBoundingClientRect().height));
    await replay.getByRole('radio').nth(1).check();
    await replay.getByRole('button', { name: 'Confirm my choice' }).click();
    await shot(replay, 'preview-consent-replay-confirmed');
    appendFileSync(join(OUT, 'observations.jsonl'), `${JSON.stringify({ step: 'consent-replay-height-px', open: h, confirmed: await replay.evaluate((el) => Math.round(el.getBoundingClientRect().height)), showOnPage: await replay.getByRole('button', { name: 'Show on page' }).evaluateAll((bs) => ({ total: bs.length, enabled: bs.filter((b) => !b.matches(':disabled')).length })), radiosDisabled: await replay.getByRole('radio').evaluateAll((rs) => rs.filter((r) => r.matches(':disabled')).length) })}\n`);
    await axe(page, 'preview-consent-replay-confirmed', '#sd-preview-panel .sd-replay');

    // Every scenario with the standard intent: the main pill next to the pack's standard-check line.
    let depends: string | null = null;
    for (const s of ['trial-annual-a', 'trial-annual-b', 'trial-annual-c', 'trial-annual-d', 'trial-annual-e', 'trial-annual-f', 'trial-annual-g', 'trial-annual-h', 'trial-annual-i', 'stream-monthly-a', 'stream-monthly-b', 'stream-monthly-c']) {
      await checkAndConfirm(page, s);
      const c = P(page).locator('.sd-crash').first();
      const pill = squash(await c.locator('.sd-card__head .sd-pill__word').first().innerText());
      const baseline = squash(await c.getByTestId('pack-baseline').innerText({ timeout: 1000 }).catch(() => '(no pack section)'));
      appendFileSync(join(OUT, 'observations.jsonl'), `${JSON.stringify({ step: 'pack-baseline-vs-main-pill', scenario: s, pill, baseline })}\n`);
      if (pill === 'Depends' && baseline !== '(no pack section)' && depends === null) depends = s;
    }
    await checkAndConfirm(page, depends ?? 'trial-annual-c');
    const crash = P(page).locator('.sd-crash').first();
    await shot(crash.locator('.sd-pack-tests'), `preview-pack-baseline-${depends ?? 'trial-annual-c'}`);
    await shot(P(page).getByTestId('preview-pack'), 'preview-demo-pack-card');
    await axe(page, 'preview-trial-c', '#sd-preview-panel');

    // FutureLab at a 400 px wide viewport (panel below the store), after the hour/day buttons.
    await page.setViewportSize({ width: 400, height: 900 });
    await checkAndConfirm(page, 'trial-annual-a');
    const lab = P(page).locator('.sd-lab');
    if (await lab.getByLabel('Don’t cancel').isChecked()) await lab.getByLabel('Don’t cancel').uncheck();
    await lab.getByLabel('Exact time (UTC)').fill('2026-11-30T12:00:01Z');
    await lab.getByLabel('Exact time (UTC)').press('Enter');
    await lab.getByRole('button', { name: '1 day later' }).click();
    await lab.getByRole('button', { name: '1 h later' }).click();
    appendFileSync(join(OUT, 'observations.jsonl'), `${JSON.stringify({ step: 'futurelab-sync', box: await lab.getByLabel('Exact time (UTC)').inputValue(), line: squash(await lab.locator('.sd-text-equivalent').innerText()) })}\n`);
    await shot(lab, 'preview-futurelab-400');
    await axe(page, 'preview-futurelab-400', '#sd-preview-panel .sd-lab');
    await page.setViewportSize({ width: 1280, height: 900 });
    await shot(P(page).locator('.pv-pack-import'), 'preview-pack-import-summary');
  });

  test('store controls, hybrid and studio (not configured)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${srv.origin}/store/#s=trial-annual-a&t=${T}&m=none`);
    await page.locator('aside.controls').waitFor();
    await shot(page.locator('aside.controls .control').first(), 'store-scenario-select');
    await shot(page.locator('fieldset.clock'), 'store-demo-clock');
    await axe(page, 'store', 'aside.controls');
    await page.goto(`${srv.origin}/hybrid/`);
    await page.getByRole('status').first().waitFor();
    await page.getByText('Matches the build-time allowlist').waitFor({ timeout: 15_000 });
    await shot(page, 'hybrid-not-configured', true);
    await axe(page, 'hybrid');
    await page.goto(`${srv.origin}/studio/`);
    await page.getByRole('status').first().waitFor();
    await shot(page, 'studio-not-configured-top');
    await axe(page, 'studio');
  });
});

test.describe('extension panel (TEST build, 400 px)', () => {
  let e: Env;
  test.beforeAll(async () => {
    const sink = await startSink();
    const fixtures = await startFixtureServer();
    const ext = prepareExtension();
    const profile = mkdtempSync(join(tmpdir(), 'sd-ux-profile-'));
    const ctx = await chromium.launchPersistentContext(profile, {
      channel: 'chromium', headless: true, deviceScaleFactor: 2, viewport: { width: 400, height: 900 },
      args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...resolverArgs(fixtures.port, sink.port)],
    });
    const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 10_000 });
    const id = new URL(sw.url()).host;
    const harness = await ctx.newPage();
    await harness.goto(`chrome-extension://${id}/test-pages/capture/capture-harness.html`);
    await harness.waitForFunction(() => document.title === 'capture-harness-ready');
    e = { ctx, sw, id, fixtures, sink, profile, ext, harness };
  });
  test.afterAll(async () => { await teardown(e); });

  test('panel layout, policy-pack disclosure, prominence card', async () => {
    test.setTimeout(180_000);
    const { tabId } = await openFixture(e, 'prominence-buried.html');
    const panel = await e.ctx.newPage();
    await panel.goto(`chrome-extension://${e.id}/panel.html`);
    await panel.getByRole('heading', { level: 1, name: 'Square Deal' }).waitFor();
    await shot(panel, 'panel-initial-400');
    const select = panel.getByRole('combobox', { name: 'Tab to check' });
    for (let i = 0; i < 30 && (await select.locator(`option[value="${tabId}"]`).count()) === 0; i++) { await panel.getByRole('button', { name: 'Refresh tab list' }).click(); await panel.waitForTimeout(100); }
    await select.selectOption(String(tabId));
    await panel.getByRole('button', { name: 'Check this page' }).click();
    await panel.getByText(/^Read: /).first().waitFor({ timeout: 15_000 });
    const card = panel.getByTestId('prominence');
    await card.locator('summary').click();
    await panel.waitForTimeout(500);
    await shot(card, 'panel-prominence-card');
    const edges = await panel.evaluate(() => [...document.querySelectorAll('.sd-panel > *')].map((el) => `${(el.className || el.tagName).toString().split(' ').slice(0, 2).join('.')}@${Math.round(el.getBoundingClientRect().left)}`));
    appendFileSync(join(OUT, 'observations.jsonl'), `${JSON.stringify({ step: 'panel-top-level-left-edges', edges })}\n`);
    await card.scrollIntoViewIfNeeded();
    await shot(panel, 'panel-after-flow-cards-400');
    await axe(panel, 'panel-prominence-open');
  });
});
