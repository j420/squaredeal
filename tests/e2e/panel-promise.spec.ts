/**
 * F03 Promise Tests in the REAL extension panel. Real Chromium, real unpacked TEST build (strict
 * extension CSP + Trusted Types + boot.ts guard), real content script capture of the built demo
 * store, real @sd/extract rules + extractPromises, real pure engine testPromise, @sd/ui. No model,
 * no fakes. Fictional store scenarios and synthetic text only; the expected outcomes live only here.
 *
 *   stream-monthly-b: "You can cancel at any time."; cancellation takes effect when the request is received.
 *   stream-monthly-c: same sentence; cancellation takes effect when processing (up to 72 hours) is complete.
 *   stream-monthly-a: no single-plan "cancel anytime" sentence to test.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync } from 'node:fs';
import { launch, teardown, SHOP, FRAME, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
const PROMISE = '“You can cancel at any time.”';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });
test.beforeEach(() => {
  test.skip(!existsSync('apps/web/dist/store/index.html'), 'apps/web/dist/store missing — run `pnpm build` first');
});

/** Opens the store scenario (demo clock = this minute, so the page's dates and the panel's `now` agree) and the panel. */
async function openScenario(scenario: string): Promise<{ store: Page; panel: Page; errors: string[] }> {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP) || p.url().startsWith(FRAME)) await p.close();
  const T = Math.floor(Date.now() / 60_000) * 60_000;
  const store = await e.ctx.newPage();
  await store.goto(`${SHOP}/store/#s=${scenario}&t=${utcMinute(T)}Z&m=none`);
  await store.waitForSelector('[data-sd-demo-controls]');
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Trusted Type/i.test(m.text())) errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${STORE_TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-promises')).toBeVisible();
  return { store, panel, errors };
}

const promises = (panel: Page) => panel.locator('.sd-promises');
const cases = (panel: Page) => promises(panel).getByRole('list', { name: 'Cancellation times tested' }).first().locator(':scope > li');
const statuses = (panel: Page): Promise<string[]> => cases(panel).evaluateAll((els) => els.map((x) => (x as HTMLElement).dataset['status'] ?? ''));

async function finish(store: Page, panel: Page, errors: string[]): Promise<void> {
  await panel.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
  const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);
  await panel.waitForTimeout(1000);
  expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
  // Same sink rule as the other panel e2e specs: Chromium's own background TLS (e.g. its account
  // service) can reach the sink; nothing carrying page text, the canary or an AI/cloud host may.
  const bad = e.sink.hits.filter((h) => { const t = h.bytes.toString('latin1'); return t.includes('SDCANARY') || t.includes('Stream Box') || /cancel at any time/i.test(t) || FORBIDDEN_HOST.test(hostOf(h)); });
  expect(bad.map((h) => `${hostOf(h)} ${h.first}`), 'zero egress of page content or to AI/cloud hosts').toEqual([]);
  expect(e.sink.udp.filter((u) => u.bytes.toString('latin1').includes('SDCANARY'))).toEqual([]);
  await panel.close();
  await store.close();
}

test('stream-monthly-b (request-effective): Holds ×3 in the panel, quoting the page sentence', async () => {
  const { store, panel, errors } = await openScenario('stream-monthly-b');
  await expect(promises(panel).locator('.sd-promise > figure blockquote').first()).toHaveText(PROMISE);
  await expect(cases(panel)).toHaveCount(3);
  expect(await statuses(panel)).toEqual(['hold', 'hold', 'hold']);
  expect(await cases(panel).locator('.sd-pill__word').allTextContents()).toEqual(['Holds', 'Holds', 'Holds']);
  for (const li of await cases(panel).all()) {
    await expect(li).toContainText('no renewal charge follows this cancellation');
    await expect(li).toContainText('No early-exit fee applies (the page states there is none).');
    expect(await li.locator('blockquote').count()).toBeGreaterThan(0);
  }
  await expect(promises(panel)).toContainText('not legal advice');
  await expect(promises(panel)).not.toContainText(/guarantee/i);
  console.log(`[observation] panel stream-monthly-b: ${(await promises(panel).innerText()).replace(/\s+/g, ' ').slice(0, 400)}`);
  await finish(store, panel, errors);
});

test('stream-monthly-c (completion-effective, up to 72 h): Holds, Holds, Fails citing the 72 h processing quote', async () => {
  const { store, panel, errors } = await openScenario('stream-monthly-c');
  await expect(promises(panel).locator('.sd-promise > figure blockquote').first()).toHaveText(PROMISE);
  await expect(cases(panel)).toHaveCount(3);
  const s = await statuses(panel);
  expect(s).toEqual(['hold', 'hold', 'fail']);
  expect(await cases(panel).locator('.sd-pill__word').allTextContents()).toEqual(['Holds', 'Holds', 'Fails']);
  const fail = cases(panel).nth(2);
  await expect(fail).toContainText('A renewal charge of $7.99');
  const quotes = await fail.locator('blockquote').allTextContents();
  expect(quotes.some((q) => q.includes('Cancellation requests may take up to 72 hours to process'))).toBe(true);
  console.log(`[observation] panel stream-monthly-c statuses: ${JSON.stringify(s)}; fail quotes: ${JSON.stringify(quotes)}`);
  await finish(store, panel, errors);
});

test('stream-monthly-a: nothing to test', async () => {
  const { store, panel, errors } = await openScenario('stream-monthly-a');
  await expect(promises(panel)).toContainText('nothing to test');
  await expect(promises(panel).locator('.sd-promise-case')).toHaveCount(0);
  await finish(store, panel, errors);
});
