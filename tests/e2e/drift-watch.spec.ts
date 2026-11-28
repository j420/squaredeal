/**
 * F16 Promise Differential (narrow) + F34 Drift Watch (H) e2e. Real Chromium, real unpacked TEST
 * build, the real built fictional store (apps/web/dist) on shop.sd-fixture.test, the real content
 * script, real @sd/extract rules, real pure engine and real @sd/records (in-memory store). No fakes.
 *
 * Flow: check the store's honest annual trial → save a record → the page's plan price changes (the
 * test edits the page text; see raisePrice) → "Check this page again for changes" → the panel re-reads the page (user click) and compares it with the saved terms.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { launch, teardown, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

async function openStore(scenario: string): Promise<Page> {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP)) await p.close();
  const page = await e.ctx.newPage();
  await page.goto(`${SHOP}/store/#s=${scenario}`);
  await expect(page.getByRole('button', { name: 'Read the subscription terms' })).toBeVisible();
  return page;
}

async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}

async function checkAndSave(panel: Page): Promise<void> {
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await select.selectOption({ label: `${STORE_TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${STORE_TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible();
  await panel.getByRole('button', { name: 'Save a record on this device' }).click();
  await panel.getByRole('button', { name: 'Save the selected fields' }).click(); // F33 preview: keep the default selection
  await expect(panel.getByRole('region', { name: 'Your record' })).toBeVisible();
}

/**
 * The merchant raises the plan price on the page. The store's Mutation Lab can only edit clauses
 * (and its plan cards are not clauses), so the TEST edits the page's own text nodes outside the
 * demo controls: every "$119.88" becomes "$149.88" (plan card, summary and terms alike).
 */
async function raisePrice(page: Page): Promise<number> {
  return page.evaluate(() => {
    let n = 0;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
      if (t.parentElement?.closest('[data-sd-demo-controls]')) continue;
      if (t.data.includes('$119.88')) { t.data = t.data.replaceAll('$119.88', '$149.88'); n += 1; }
    }
    return n;
  });
}

test('saved record → store price edit → re-check: price change detected, both quotes, demo clock labelled; zero egress; axe clean', async () => {
  const page = await openStore('trial-annual-a');
  const { panel, errors } = await openPanel();
  await checkAndSave(panel);
  const rec = panel.getByRole('region', { name: 'Your record' });
  await expect(rec.getByText('Repeating charge: $119.88 every year')).toBeVisible();

  // Re-check before any change: the renewal price equals the saved one. The saved terms evidence a
  // $0.00 first payment (free trial), so $119.88/year at the renewal is the change the saved terms
  // themselves disclosed: consistent, never "price change detected".
  await rec.getByRole('button', { name: 'Check this page again for changes' }).click();
  await expect(rec.getByText('Consistent with your saved terms: the price differs from your first payment, but the saved terms disclosed this scheduled change.')).toBeVisible({ timeout: 15_000 });
  await expect(rec.getByText('Price change detected', { exact: false })).toHaveCount(0);

  // The merchant page changes its plan price.
  expect(await raisePrice(page)).toBeGreaterThan(0);
  // The live result is marked as from a changed page (F19); the saved record is untouched.
  await expect(panel.getByText('Page changed — check again').first()).toBeVisible({ timeout: 10_000 });

  await rec.getByRole('button', { name: 'Check this page again for changes' }).click();
  await expect(rec.getByText('Price change detected: the page now shows a different price for this plan than the terms you saved.')).toBeVisible({ timeout: 15_000 });
  // Both quotes: what was saved and what the page says now.
  const savedLine = rec.locator('p', { hasText: 'Saved terms: $119.88 every year' });
  await expect(savedLine).toBeVisible();
  await expect(savedLine.locator('q')).toContainText('119.88');
  const nowLine = rec.locator('p', { hasText: 'Page now: $149.88 every year' });
  await expect(nowLine).toBeVisible();
  await expect(nowLine.locator('q')).toContainText('$149.88');
  // Neutral wording; the modeled comparison date and the synthetic demo clock are labelled.
  await expect(rec.getByText('first renewal time in your saved terms', { exact: false })).toBeVisible();
  await expect(rec.getByText('Its dates come from a synthetic demo clock', { exact: false })).toBeVisible();
  const text = await rec.innerText();
  expect(text).not.toMatch(/fraud|scam|illegal|overcharg|guarantee/i);
  // The saved snapshot itself is unchanged.
  await expect(rec.getByText('Repeating charge: $119.88 every year')).toBeVisible();
  console.log(`[observation] drift: ${(await rec.locator('.sd-drift').innerText()).replace(/\s+/g, ' ')}`);

  const shots = process.env.SD_PANEL_SHOTS;
  if (shots) await panel.screenshot({ path: `${shots}/panel-drift.png`, fullPage: true });
  const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);

  await panel.waitForTimeout(1000);
  expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
  const bad = e.sink.hits.filter((h) => h.bytes.toString('latin1').includes('Fictional') || FORBIDDEN_HOST.test(hostOf(h)));
  expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
  expect(e.sink.udp.filter((u) => u.bytes.toString('latin1').includes('Fictional'))).toEqual([]);
  const unexpected = e.fixtures.requests.filter((r) => !/^shop\.sd-fixture\.test\/(store\/|assets\/[\w-]+\.(js|css)|favicon\.ico)$/.test(r));
  expect(unexpected).toEqual([]);
});
