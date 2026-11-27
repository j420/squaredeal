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
 *     Kept is not current (WP8b, ADR-0012): the panel then says the result is no longer being
 *     watched, and 'Show on page' is withdrawn.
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
/** DecisionFlow's capture status for a kept result whose page was left (F19 WP8b). */
const UNWATCHED = `You left the page this was read from (${TITLE}), so it is no longer being watched. Changes made there since are not seen. Check it again before relying on the result.`;
const UNWATCHED_RESULT = 'Not being watched: this result is for the page as it was when it was read. It may have changed since.';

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
async function confirmIntent(panel: Page): Promise<void> {
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
}
const lane = (panel: Page) => panel.locator('.sd-lane').filter({ hasText: 'On this device' }).locator('.sd-lane__label');

test('F19 × F08: navigating the checked tab after a FINISHED check keeps the result (not stale) but says it is no longer being watched', async () => {
  const { page } = await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel();
  await pickFixtureTab(panel);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByText(UNWATCHED)).toHaveCount(0); // watched while the page is still there
  await page.goto(`${SHOP}/honest-trial.html`);
  await expect(panel.getByText(UNWATCHED)).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByText(`Read: ${TITLE}`)).toHaveCount(0); // never shown as plainly current
  await expect(panel.getByText(STALE)).toHaveCount(0); // kept (F08), not STALE
  await expect(panel.getByRole('button', { name: 'Show on page' })).toHaveCount(0); // nothing there answers for it
  // A fresh, user-initiated check of the new page is observed again.
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(UNWATCHED)).toHaveCount(0, { timeout: 15_000 });
  expect(errors).toEqual([]);
  await panel.close();
});

test('F19 (WP8b): a RELOAD after a finished check marks the kept result as no longer being watched; a re-check observes it again', async () => {
  const { page } = await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel();
  await pickFixtureTab(panel);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await confirmIntent(panel);
  const card = panel.getByRole('region', { name: 'Crash test result' });
  await expect(card).toBeVisible();
  await expect(panel.getByTestId('result-unwatched')).toHaveCount(0);
  await page.reload();
  await expect(panel.getByText(UNWATCHED)).toBeVisible({ timeout: 10_000 });
  // The verdict is still shown (kept), but only behind the qualifier, which precedes it.
  await expect(panel.getByTestId('result-unwatched')).toContainText(UNWATCHED_RESULT);
  await expect(card).toBeVisible();
  const qualifier = await panel.getByTestId('result-unwatched').elementHandle();
  expect(await card.evaluate((c, q) => q !== null && (q.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, qualifier)).toBe(true);
  await expect(panel.getByText(STALE)).toHaveCount(0);
  // After the reload the new document has no content script; a total change there is NOT seen,
  // which is exactly why the panel must not claim it is watching.
  await page.evaluate(() => { document.getElementById('total')!.textContent = 'Due today: $1.00'; });
  await panel.waitForTimeout(1500);
  await expect(panel.getByText(UNWATCHED)).toBeVisible();
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByText(UNWATCHED)).toHaveCount(0);
  await expect(panel.getByText(UNWATCHED_RESULT)).toHaveCount(0);
  expect(errors).toEqual([]);
  await panel.close();
});

test('F19 (WP8b): an SPA address change with an identical DOM (history.pushState) after a finished check → the shown result goes STALE', async () => {
  const { page } = await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel();
  await pickFixtureTab(panel);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await confirmIntent(panel);
  // Negative: a fragment-only change (an in-page anchor) is not a new page.
  await page.evaluate(() => { history.pushState(null, '', '#terms'); });
  await panel.waitForTimeout(2000);
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible();
  await expect(panel.getByText(STALE)).toHaveCount(0);
  await page.evaluate(() => { history.pushState(null, '', '/panel-honest-trial.html?step=confirm'); });
  await expect(panel.getByText(STALE)).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByRole('button', { name: 'Save a record on this device' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Show on page' })).toHaveCount(0);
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
