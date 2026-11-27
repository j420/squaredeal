/**
 * WP4 evidence screenshots (synthetic fictional data only), deviceScaleFactor 2. Not part of the test
 * suite: run with `pnpm exec playwright test --config evidence/WP4/shoot.config.ts` after `pnpm build`.
 * The invoice shot needs the #v=invoice route (integrator change); it is skipped without it.
 * Real Chromium, real TEST-build extension, rules-only extraction (no on-device model here).
 */
import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareExtension, resolverArgs, startFixtureServer, SHOP } from '../../tests/fixtures/pages/_support/env.js';
import { startSink } from '../../tests/security/sink.js';

const OUT = 'evidence/WP4/screenshots';
const TITLE = 'Fictional demo store — Square Deal test checkout';
const T = Math.floor(Date.now() / 60_000) * 60_000;
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
const ROUTED = readFileSync('apps/web/store/src/main.tsx', 'utf8').includes('InvoiceApp');

let ctx: BrowserContext; let id = ''; let cleanup: () => Promise<void>;
test.beforeAll(async () => {
  const sink = await startSink(); const fx = await startFixtureServer(); const ext = prepareExtension();
  const profile = mkdtempSync(join(tmpdir(), 'sd-wp4-shoot-'));
  ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, deviceScaleFactor: 2, viewport: { width: 520, height: 900 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...resolverArgs(fx.port, sink.port)],
  });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker');
  id = new URL(sw.url()).host;
  cleanup = async () => { await ctx.close(); await sink.close(); await fx.close(); rmSync(profile, { recursive: true, force: true }); rmSync(ext, { recursive: true, force: true }); };
});
test.afterAll(async () => { await cleanup(); });

async function checked(scenario: string, budget = '0.00'): Promise<{ store: Page; panel: Page }> {
  for (const p of ctx.pages()) if (p.url().startsWith(SHOP)) await p.close();
  const store = await ctx.newPage();
  await store.goto(`${SHOP}/store/#s=${scenario}&t=${utcMinute(T)}Z&m=none`);
  await store.waitForSelector('[data-sd-demo-controls]');
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${id}/panel.html`);
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill(budget);
  await panel.getByLabel('Check charges up to (UTC)').fill(utcMinute(T + 395 * 86_400_000));
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await panel.locator('.sd-crash').first().waitFor();
  return { store, panel };
}

test('F43 invoice page', async () => {
  test.skip(!ROUTED, 'invoice route not registered');
  const p = await ctx.newPage();
  await p.setViewportSize({ width: 1100, height: 900 });
  await p.goto(`${SHOP}/store/#v=invoice&t=2026-12-01T00:00Z`);
  await expect(p.locator('h1')).toHaveText('Invoice FSB-DEMO-0001');
  await p.screenshot({ path: `${OUT}/f43-invoice.png`, fullPage: true });
});

test('F02/F05 FutureLab and uncertainty group, trial A, request at renewal − 24 h', async () => {
  const { panel } = await checked('trial-annual-a');
  const lab = panel.getByRole('region', { name: 'Try a different cancellation time' });
  await lab.getByLabel('Exact time (UTC)').fill(`${new Date(T + 6 * 86_400_000).toISOString().slice(0, 19)}Z`);
  await lab.getByRole('button', { name: 'Set time' }).click();
  await expect(lab).toContainText('depending on the case');
  await panel.locator('.sd-crash').first().screenshot({ path: `${OUT}/f05-crash-groups-trial-a.png` });
  await lab.screenshot({ path: `${OUT}/f02-futurelab-due-now-trial-a.png` });
});

test('F09 tied plans, trial A', async () => {
  const { panel } = await checked('trial-annual-a');
  await panel.locator('.sd-exit').first().screenshot({ path: `${OUT}/f09-exit-ties-trial-a.png` });
});

test('F31 preselected add-on, trial G', async () => {
  const { panel } = await checked('trial-annual-g');
  await panel.locator('.sd-total').first().screenshot({ path: `${OUT}/f31-true-total-trial-g.png` });
});

test('F25/F35 page changed: quote badges and the stale Before-you-pay card', async () => {
  const { store, panel } = await checked('trial-annual-a');
  await store.locator('#addon').check();
  await expect(panel.getByText('Page changed — check again').first()).toBeVisible({ timeout: 10_000 });
  await panel.evaluate(() => { for (const d of document.querySelectorAll('.sd-before details')) (d as HTMLDetailsElement).open = true; });
  await panel.locator('.sd-before').screenshot({ path: `${OUT}/f35-f25-before-you-pay-stale.png` });
});
