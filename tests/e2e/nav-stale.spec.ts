/**
 * F19 (WP2): leaving or changing the checked page invalidates what the panel holds for it.
 * Real Chromium, real unpacked TEST build, real content.js (its `pagehide` handler sends the
 * existing `sd.revisionChanged` with a page-left revision; no new permission), real orchestrator,
 * controller and panel UI, on the synthetic fictional checkout.
 *
 *  1. navigation WHILE a check is in flight → the check is discarded (interrupted), and stays so.
 *  2. navigation or reload AFTER a finished check keeps that result (F08: the Evidence Hunter reads
 *     another page of the site in the same tab while the checkout result stays usable); the panel's
 *     page-left filter (panel/page-left-filter.ts) forwards page-left notices only while in flight.
 *  3. fake adapter, not real inference: the CI fake local adapter is held for 3 s
 *     (`?sdFakeLocal=in_cloud&sdFakeDelayMs=3000`), the merchant changes the total mid-call, and the
 *     late result is rejected: the panel never shows a result for the old page.
 */
import { test, expect, type Page } from '@playwright/test';
import { launch, teardown, openFixture, SHOP, type Env } from '../fixtures/pages/_support/env.js';

const FIXTURE = 'panel-honest-trial.html';
const TITLE = 'Checkout · Brightline Annual (fictional)';
const INTERRUPTED = 'the page changed while it was being checked. Check it again.';
/** DecisionFlow's capture status for a STALE result (phase 'stale'). */
const STALE = `The page changed since it was read (${TITLE}). Check it again before relying on the result.`;

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

async function openPanel(query = ''): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html${query}`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}
async function pickFixtureTab(panel: Page): Promise<void> {
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  const option = select.locator('option', { hasText: TITLE });
  await expect(option).toHaveCount(1);
  await select.selectOption({ label: (await option.textContent()) ?? '' });
}
const lane = (panel: Page) => panel.locator('.sd-lane').filter({ hasText: 'On this device' }).locator('.sd-lane__label');

test('F19 × F08: navigating the checked tab after a FINISHED check keeps the result (not stale), as the Evidence Hunter requires', async () => {
  const { page } = await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel();
  await pickFixtureTab(panel);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await page.goto(`${SHOP}/honest-trial.html`);
  await panel.waitForTimeout(1500);
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible();
  await expect(panel.getByText(STALE)).toHaveCount(0);
  expect(errors).toEqual([]);
  await panel.close();
});

test('F19 (review #4): the total changes and the user navigates 50 ms later (inside the debounce) → the shown result goes STALE', async () => {
  const { page } = await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel();
  await pickFixtureTab(panel);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByText(STALE)).toHaveCount(0);
  // A real change the 300 ms debounce has not reported yet, then navigation before it fires.
  await page.evaluate(() => { document.getElementById('total')!.textContent = 'Due today: $1.00'; });
  await page.waitForTimeout(50);
  await page.goto(`${SHOP}/honest-trial.html`);
  await expect(panel.getByText(STALE)).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByRole('button', { name: 'Save a record on this device' })).toBeDisabled();
  expect(errors).toEqual([]);
  await panel.close();
});

test('F19 fake adapter, not real inference: navigating while a check is in flight discards it, and the late result never lands', async () => {
  const { page } = await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel('?sdFakeLocal=in_cloud&sdFakeDelayMs=3000');
  await pickFixtureTab(panel);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(lane(panel)).toHaveText('Reading the page…'); // the held local call is in flight
  await page.goto(`${SHOP}/honest-trial.html`);
  await expect(panel.getByText(INTERRUPTED, { exact: false })).toBeVisible({ timeout: 10_000 });
  // Wait past the fake's release: the late result must not turn into a shown result.
  await panel.waitForTimeout(3500);
  await expect(panel.getByText(INTERRUPTED, { exact: false })).toBeVisible();
  await expect(panel.getByText(`Read: ${TITLE}`)).toHaveCount(0);
  const save = panel.getByRole('button', { name: 'Save a record on this device' });
  if (await save.count()) await expect(save).toBeDisabled(); // nothing from the old page can back a record
  expect(errors).toEqual([]);
  await panel.close();
});

test('F19 fake adapter, not real inference: a reload while a check is in flight also discards it', async () => {
  const { page } = await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel('?sdFakeLocal=in_cloud&sdFakeDelayMs=3000');
  await pickFixtureTab(panel);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(lane(panel)).toHaveText('Reading the page…');
  await page.reload();
  await expect(panel.getByText(INTERRUPTED, { exact: false })).toBeVisible({ timeout: 10_000 });
  await panel.waitForTimeout(3500);
  await expect(panel.getByText(`Read: ${TITLE}`)).toHaveCount(0);
  expect(errors).toEqual([]);
  await panel.close();
});

test('F19 fake adapter, not real inference: the total changes mid-call (held fake adapter) → the late result is rejected', async () => {
  const { page } = await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel('?sdFakeLocal=in_cloud&sdFakeDelayMs=3000');
  await pickFixtureTab(panel);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(lane(panel)).toHaveText('Reading the page…');
  await page.evaluate(() => { document.getElementById('total')!.textContent = 'Due today: $1.00'; });
  await expect(panel.getByText(INTERRUPTED, { exact: false })).toBeVisible({ timeout: 10_000 });
  await panel.waitForTimeout(3500);
  await expect(panel.getByText(INTERRUPTED, { exact: false })).toBeVisible();
  await expect(panel.getByText(`Read: ${TITLE}`)).toHaveCount(0);

  // A fresh check reads the NEW revision (the fake still discards its result → rules only, never a device label).
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await expect(lane(panel)).toHaveText('Cloud — not expected here');
  expect(errors).toEqual([]);
  await panel.close();
});
