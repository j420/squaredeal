/**
 * F03 Promise Tests end to end in the hosted web preview (real Chromium, the built page served from
 * loopback with the strict CSP; real capture, rules extraction, pure engine and @sd/ui; no model).
 *
 * Two generic single-plan fictional pages state "You can cancel at any time." in their fine print:
 *   stream-monthly-b: cancellation takes effect when the request is received;
 *   stream-monthly-c: cancellation takes effect when processing (up to 72 hours) is complete.
 * The expected outcomes live only here, never in the store or in src.
 */
import { test, expect, type Page, type Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { webViteBuild } from '../../scripts/node-bin.mjs';
import { startStoreServer, WEB_DIST, type StaticServer } from './store-server';

const TITLE = 'Fictional demo store — Square Deal web preview';
/** Demo clock: purchase 26 Nov 2026 12:00 UTC → trial ends / first renewal 3 Dec 2026 12:00 UTC. */
const T = '2026-11-26T12:00Z';
const PROMISE = '“You can cancel at any time.”';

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

type Watch = { external: string[]; errors: string[] };
function watch(page: Page): Watch {
  const w: Watch = { external: [], errors: [] };
  page.context().on('request', (r: Request) => {
    const u = new URL(r.url());
    if (!(u.protocol === 'data:' || u.protocol === 'about:' || u.hostname === '127.0.0.1')) w.external.push(r.url());
  });
  page.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Trusted Type/i.test(m.text())) w.errors.push(m.text()); });
  page.on('pageerror', (e) => w.errors.push(`pageerror: ${e.message}`));
  return w;
}

const panel = (page: Page) => page.locator('#sd-preview-panel');
const promises = (page: Page) => panel(page).locator('.sd-promises');
const cases = (page: Page) => promises(page).getByRole('list', { name: 'Cancellation times tested' }).first().locator(':scope > li');

async function run(page: Page, scenario: string, mutation = 'none'): Promise<void> {
  await page.goto(`${previewUrl}#s=${scenario}&t=${T}&m=${mutation}`);
  await page.reload();
  await panel(page).getByRole('button', { name: 'Check this page' }).click();
  await expect(panel(page).getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  const p = panel(page);
  await p.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await p.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await p.getByRole('button', { name: 'Review requirements' }).click();
  await p.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(promises(page)).toBeVisible();
}
async function statuses(page: Page): Promise<string[]> {
  return cases(page).evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset['status'] ?? ''));
}
async function axeSevere(page: Page): Promise<string[]> {
  await panel(page).evaluate((root) => { for (const d of root.querySelectorAll('details')) d.open = true; });
  const r = await new AxeBuilder({ page }).include('#sd-preview-panel').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.impact})`);
}

let srv: StaticServer;
let previewUrl: string;
test.beforeAll(async () => {
  ensurePreviewBuilt();
  srv = await startStoreServer();
  previewUrl = `${srv.origin}/preview/`;
});
test.afterAll(async () => { await srv.close(); });

test('stream-monthly-b (request-effective): every tested cancellation time holds, each with its own quotes', async ({ page }) => {
  const w = watch(page);
  await run(page, 'stream-monthly-b');
  await expect(promises(page).locator('.sd-promise > figure blockquote').first()).toHaveText(PROMISE);
  await expect(cases(page)).toHaveCount(3);
  expect(await statuses(page)).toEqual(['hold', 'hold', 'hold']);
  expect(await cases(page).locator('.sd-pill__word').allTextContents()).toEqual(['Holds', 'Holds', 'Holds']);
  for (const li of await cases(page).all()) {
    await expect(li).toContainText('no renewal charge follows this cancellation');
    await expect(li).toContainText('No early-exit fee applies (the page states there is none).');
    expect(await li.locator('blockquote').count()).toBeGreaterThan(0);
  }
  await expect(cases(page).nth(2)).toContainText('Cancel requested 3 Dec 2026, 11:59:59 UTC');
  await expect(promises(page)).toContainText('model-based check');
  await expect(promises(page)).toContainText('not legal advice');
  await expect(promises(page)).not.toContainText(/guarantee/i);
  expect(await axeSevere(page)).toEqual([]);
  expect(w.external).toEqual([]);
  expect(w.errors).toEqual([]);
});

test('stream-monthly-c (completion-effective, up to 72 h): renewal−1 s fails citing the processing quote', async ({ page }) => {
  const w = watch(page);
  await run(page, 'stream-monthly-c');
  await expect(promises(page).locator('.sd-promise > figure blockquote').first()).toHaveText(PROMISE);
  await expect(cases(page)).toHaveCount(3);
  const s = await statuses(page);
  expect(s).toEqual(['hold', 'hold', 'fail']);
  expect(await cases(page).locator('.sd-pill__word').allTextContents()).toEqual(['Holds', 'Holds', 'Fails']);
  const fail = cases(page).nth(2);
  await expect(fail.locator('.sd-pill__word')).toHaveText('Fails');
  await expect(fail).toContainText('Cancel requested 3 Dec 2026, 11:59:59 UTC');
  await expect(fail).toContainText('A renewal charge of $7.99 on 3 Dec 2026, 12:00 UTC can still be taken after this request');
  const quotes = await fail.locator('blockquote').allTextContents();
  expect(quotes.some((q) => q.includes('Cancellation requests may take up to 72 hours to process'))).toBe(true);
  console.log(`[observation] stream-monthly-c statuses: ${JSON.stringify(s)}; fail quotes: ${JSON.stringify(quotes)}`);
  expect(await axeSevere(page)).toEqual([]);
  expect(w.external).toEqual([]);
  expect(w.errors).toEqual([]);
});

// WP3 F03: "Cancel whenever you like." is now a reviewed variant, so the store's paraphrase wording is tested.
test('"Cancel whenever you like" (reviewed variant) is tested like "cancel anytime"', async ({ page }) => {
  const w = watch(page);
  await run(page, 'stream-monthly-b', 'paraphrase');
  await expect(promises(page)).toContainText('“Cancel whenever you like.”');
  await expect(promises(page).locator('.sd-promise-case')).not.toHaveCount(0);
  expect(w.external).toEqual([]);
  expect(w.errors).toEqual([]);
});
