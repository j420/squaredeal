/**
 * F43 accessibility: axe-core (real @axe-core/playwright 4.14.0 in Chromium) must report zero
 * serious/critical violations on every scenario, with the terms section open and with each preset
 * edit applied; plus keyboard-only operation and visible focus.
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { ensureStoreBuilt, startStoreServer, SCENARIO_IDS, type StaticServer } from './store-server';

let srv: StaticServer;
test.beforeAll(async () => { ensureStoreBuilt(); srv = await startStoreServer(); });
test.afterAll(async () => { await srv.close(); });
// Pin the browser's clock: the demo clock defaults to the current time rounded down to the minute.
test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date('2026-12-01T00:00:30Z')); });

type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] =>
  vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);

for (const id of SCENARIO_IDS) {
  test(`${id}: zero serious/critical axe violations (terms open)`, async ({ page }) => {
    await page.goto(`${srv.storeUrl}#s=${id}`);
    await expect(page.locator('#scenario')).toHaveValue(id);
    await page.getByRole('button', { name: 'Read the subscription terms' }).click();
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze();
    expect(severe(r.violations as AxeViolation[])).toEqual([]);
    // Stricter than the gate: no violations of any impact (incl. best-practice) either.
    expect(r.violations.map((v) => `${v.id}/${v.impact}`)).toEqual([]);
    console.log(`[axe] ${id}: ${r.passes.length} rules passed, ${r.incomplete.length} need manual review, 0 violations`);
  });
}

test('every preset edit state: zero serious/critical axe violations', async ({ page }) => {
  for (const m of ['paraphrase', 'effective-time', 'access-clause', 'remove-price', 'change-total']) {
    await page.goto(`${srv.storeUrl}#s=trial-annual-a&m=${m}`);
    await expect(page.locator(`#mut-${m}`)).toBeChecked();
    await page.getByRole('button', { name: 'Start free trial' }).click();
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(r.violations as AxeViolation[]), m).toEqual([]);
  }
});

test('keyboard only: reach and operate plan, add-on, buy and the clock; focus is visible', async ({ page }) => {
  await page.goto(`${srv.storeUrl}#s=trial-annual-a`);
  // goto() resolves on the load event, but React's first commit runs in a later task (measured
  // 3–30 ms after load). A Tab sent before it lands on an empty page and moves focus out of the
  // document for good, so wait until the checkout is rendered in the linked state first.
  await expect(page.locator('#plan-annual')).toBeChecked();
  await page.keyboard.press('Tab'); // first focusable: the selected plan radio
  await expect(page.locator('#plan-annual')).toBeFocused();
  const outline = await page.locator('#plan-annual').evaluate((e) => getComputedStyle(e).outlineStyle);
  expect(outline).toBe('solid');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#plan-monthly')).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(page.locator('#addon')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('total')).toHaveText('Due today $4.99');
  // Tab onward to the buy button (disabled payment fields are skipped).
  for (let i = 0; i < 10; i++) {
    if (await page.getByRole('button', { name: 'Start free trial' }).evaluate((e) => e === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(page.getByRole('button', { name: 'Start free trial' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('order-status')).toContainText('Demo: no order is placed.');
  for (let i = 0; i < 15; i++) {
    if (await page.getByRole('button', { name: '+ 1 day' }).evaluate((e) => e === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(page.getByRole('button', { name: '+ 1 day' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('clock-utc')).toHaveText('Wed 2 Dec 2026, 00:00 UTC');
});

test('status is never colour-only: selected plan carries a text marker', async ({ page }) => {
  await page.goto(`${srv.storeUrl}#s=trial-annual-a`);
  const marker = await page.locator('label[for="plan-annual"] .plan-name').evaluate((e) => getComputedStyle(e, '::after').content);
  expect(marker).toBe('" (selected)"');
});

// WP4 (F43): the fictional invoice page. Skipped with a reason until #v=invoice is routed (integrator, after D1).
test('invoice page: zero axe violations of any impact', async ({ page }) => {
  test.skip(!readFileSync('apps/web/store/src/main.tsx', 'utf8').includes('InvoiceApp'), 'NOT RUN: #v=invoice is not routed in apps/web/store/src/main.tsx yet');
  await page.goto(`${srv.storeUrl}#v=invoice&t=2026-12-01T00:00Z`);
  await expect(page.locator('h1')).toHaveText('Invoice FSB-DEMO-0001');
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze();
  expect(r.violations.map((v) => `${v.id}/${v.impact}`)).toEqual([]);
  console.log(`[axe] invoice: ${r.passes.length} rules passed, ${r.incomplete.length} need manual review, 0 violations`);
});
