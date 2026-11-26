/**
 * F43 demo clock / totals / reset / URL hash and F28 mutation-lab controls.
 * Dates are hand-derived (calendar days, UTC) with weekdays checked against GNU `date`.
 */
import { test, expect, type Page } from '@playwright/test';
import { ensureStoreBuilt, startStoreServer, type StaticServer } from './store-server';

let srv: StaticServer;
test.beforeAll(async () => { ensureStoreBuilt(); srv = await startStoreServer(); });
test.afterAll(async () => { await srv.close(); });
// Pin the browser's clock: the demo clock defaults to the current time rounded down to the minute.
test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date('2026-12-01T00:00:30Z')); });

const HONEST = 'Cancellation requests are processed within 72 hours. Cancellation takes effect when processing is complete. You keep access until the end of your trial or billing period.';
const finePrint = (page: Page) => page.getByTestId('fine-print');
const total = (page: Page) => page.getByTestId('total');
const hashParams = (page: Page) => new URLSearchParams(new URL(page.url()).hash.slice(1));
async function open(page: Page, hash = ''): Promise<void> {
  await page.goto(`${srv.storeUrl}${hash}`);
  await expect(page.getByTestId('clock-utc')).toBeVisible();
}

test.describe('demo clock (viewer in Asia/Kolkata)', () => {
  test.use({ timezoneId: 'Asia/Kolkata', locale: 'en-US' });

  test('defaults to the (pinned) current time rounded down to the minute, in UTC with local time in brackets', async ({ page }) => {
    await open(page);
    await expect(page.getByText('Demo clock (UTC)', { exact: true })).toBeVisible();
    await expect(page.getByTestId('clock-utc')).toHaveText('Tue 1 Dec 2026, 00:00 UTC');
    const local = await page.getByTestId('clock-local').textContent();
    expect(local).toMatch(/^\(your local time: .*Dec 1, 2026.*05:30.*GMT\+5:30\)$/);
    await expect(page.locator('#clock-input')).toHaveValue('2026-12-01T00:00');
    expect(hashParams(page).get('t')).toBe('2026-12-01T00:00Z');
  });

  test('setting the clock recomputes page dates exactly (leap year, month boundary)', async ({ page }) => {
    await open(page, '#s=trial-annual-a');
    await page.locator('#clock-input').fill('2028-02-25T23:30');
    await expect(page.getByTestId('clock-utc')).toHaveText('Fri 25 Feb 2028, 23:30 UTC');
    // 25 Feb 2028 + 7 calendar days crosses 29 Feb (leap year) → 3 Mar 2028.
    await expect(finePrint(page)).toContainText('Your free 7-day trial ends on Fri 3 Mar 2028, 23:30 UTC.');
    await expect(finePrint(page)).toContainText('(next: Sat 3 Mar 2029, 23:30 UTC)');
    await page.locator('#plan-monthly').check();
    await expect(finePrint(page)).toContainText('(next: Mon 3 Apr 2028, 23:30 UTC)');
    await expect(page.getByTestId('clock-local')).toContainText('Feb 26, 2028'); // 05:00 next day in IST
    expect(hashParams(page).get('t')).toBe('2028-02-25T23:30Z');
  });

  test('step buttons move the clock by exactly one hour / one day', async ({ page }) => {
    await open(page, '#s=trial-annual-a&t=2026-12-31T23:30Z');
    await page.getByRole('button', { name: '+ 1 hour' }).click();
    await expect(page.getByTestId('clock-utc')).toHaveText('Fri 1 Jan 2027, 00:30 UTC');
    await expect(finePrint(page)).toContainText('Your free 7-day trial ends on Fri 8 Jan 2027, 00:30 UTC.');
    await page.getByRole('button', { name: '− 1 day' }).click();
    await expect(page.getByTestId('clock-utc')).toHaveText('Thu 31 Dec 2026, 00:30 UTC');
    await page.getByRole('button', { name: '+ 1 day' }).click();
    await page.getByRole('button', { name: '− 1 hour' }).click();
    await expect(page.getByTestId('clock-utc')).toHaveText('Thu 31 Dec 2026, 23:30 UTC');
  });

  test('meal-kit delivery dates follow the clock (31-day span crosses a month)', async ({ page }) => {
    await open(page, '#s=mealkit-intro-a&t=2027-01-15T08:45Z');
    await expect(finePrint(page)).toContainText('Boxes ship every 2 weeks: Mon 18 Jan 2027, 08:45 UTC, Mon 1 Feb 2027, 08:45 UTC and Mon 15 Feb 2027, 08:45 UTC.');
  });

  test('invalid clock in the link falls back to the default with a notice', async ({ page }) => {
    await open(page, '#s=trial-annual-b&t=2026-02-30T10:00Z');
    await expect(page.getByTestId('clock-utc')).toHaveText('Tue 1 Dec 2026, 00:00 UTC');
    await expect(page.getByText('This link had an unknown clock value, so the default was used.')).toBeVisible();
    await expect(page.locator('#scenario')).toHaveValue('trial-annual-b');
  });
});

test.describe('demo clock (viewer in America/Los_Angeles)', () => {
  test.use({ timezoneId: 'America/Los_Angeles', locale: 'en-US' });
  test('local bracket shows the previous evening; UTC text is unchanged', async ({ page }) => {
    await open(page);
    await expect(page.getByTestId('clock-utc')).toHaveText('Tue 1 Dec 2026, 00:00 UTC');
    const local = await page.getByTestId('clock-local').textContent();
    expect(local).toMatch(/Nov 30, 2026.*04:00.*PM.*PST/);
    await expect(finePrint(page)).toContainText('Your free 7-day trial ends on Tue 8 Dec 2026, 00:00 UTC.');
  });
});

test.describe('totals (exact cents)', () => {
  test('add-on toggles the total exactly; keyboard operable', async ({ page }) => {
    await open(page, '#s=trial-annual-a');
    await expect(total(page)).toHaveText('Due today $0.00');
    await expect(total(page)).toHaveAttribute('aria-live', 'polite');
    const addon = page.getByRole('checkbox', { name: /Priority Support/ });
    await addon.focus();
    await page.keyboard.press('Space');
    await expect(addon).toBeChecked();
    await expect(total(page)).toHaveText('Due today $4.99');
    await expect(page.locator('.summary')).toContainText('Priority Support$4.99 today');
    await page.keyboard.press('Space');
    await expect(total(page)).toHaveText('Due today $0.00');
  });

  test('meal kit: 9.99 + 3.49 = 13.48; 26.99 + 3.49 = 30.48; + service fee 1.99 = 32.47', async ({ page }) => {
    await open(page, '#s=mealkit-intro-a');
    await page.getByRole('checkbox', { name: /Dessert pack/ }).check();
    await expect(total(page)).toHaveText('Due today $13.48');
    await page.locator('#plan-one-time').check();
    await expect(total(page)).toHaveText('Due today $30.48');
    await page.locator('#mut-change-total').check();
    await expect(total(page)).toHaveText('Due today $32.47');
    await expect(page.locator('.summary')).toContainText('Service fee (charged today)$1.99');
  });

  test('preselected add-on can be unticked: 4.99 → 0.00', async ({ page }) => {
    await open(page, '#s=trial-annual-g');
    await expect(total(page)).toHaveText('Due today $4.99');
    await page.getByRole('checkbox', { name: /Priority Support/ }).uncheck();
    await expect(total(page)).toHaveText('Due today $0.00');
  });
});

test.describe('F28 mutation lab', () => {
  test('shows the on-page note', async ({ page }) => {
    await open(page);
    await expect(page.getByText('Edits stay on this page. The Square Deal extension re-reads the page on your device.')).toBeVisible();
  });

  test('paraphrase keeps facts but changes every cancellation sentence', async ({ page }) => {
    await open(page, '#s=trial-annual-a');
    await page.locator('#mut-paraphrase').check();
    await expect(finePrint(page)).not.toContainText('Cancellation requests are processed within 72 hours.');
    await expect(finePrint(page)).toContainText('We handle each cancellation request in no more than 72 hours. Your cancellation becomes effective once we finish processing it. Your access continues until your trial or current billing period ends.');
    await expect(finePrint(page)).toContainText('$119.88 is charged on Tue 8 Dec 2026, 00:00 UTC');
    expect(hashParams(page).get('m')).toBe('paraphrase');
  });

  test('effective-time preset swaps completion for request wording', async ({ page }) => {
    await open(page, '#s=trial-annual-a');
    await page.locator('#mut-effective-time').check();
    await expect(finePrint(page)).toContainText('Cancellation takes effect at the time we receive your request.');
    await expect(finePrint(page)).not.toContainText('when processing is complete');
  });

  test('access preset swaps the access clause', async ({ page }) => {
    await open(page, '#s=trial-annual-a');
    await page.locator('#mut-access-clause').check();
    await expect(finePrint(page)).toContainText('Access ends as soon as you submit a cancellation request.');
    await expect(finePrint(page)).not.toContainText('You keep access');
  });

  test('remove-price removes the renewal price everywhere in the checkout', async ({ page }) => {
    await open(page, '#s=trial-annual-a');
    await page.locator('#mut-remove-price').check();
    await expect(page.locator('main')).not.toContainText('$119.88');
    await expect(page.getByText('7-day free trial, then billed yearly')).toBeVisible();
    await page.locator('#mut-none').check();
    await expect(page.locator('main')).toContainText('$119.88');
  });

  test('presets not defined for a scenario are disabled and refused from the URL', async ({ page }) => {
    await open(page, '#s=mealkit-intro-a&m=access-clause');
    await expect(page.locator('#mut-access-clause')).toBeDisabled();
    await expect(page.locator('#mut-none')).toBeChecked();
    await expect(page.getByText('This link had an unknown edit preset value, so the default was used.')).toBeVisible();
  });

  test('free edit replaces one clause as plain text, never markup; undo restores it', async ({ page }) => {
    await open(page, '#s=trial-annual-a');
    await page.locator('#edit-clause').selectOption('access');
    await expect(page.locator('#edit-text')).toHaveValue('You keep access until the end of your trial or billing period.');
    const payload = 'Access ends 24 hours after you cancel. <img src=x onerror="document.title=1"><b>bold</b>';
    await page.locator('#edit-text').fill(payload);
    await page.getByRole('button', { name: 'Apply edit to the page' }).click();
    await expect(finePrint(page)).toContainText(payload);
    await expect(page.locator('main img, main b')).toHaveCount(0);
    await expect(page).toHaveTitle('Fictional demo store — Square Deal test checkout');
    await expect(page.getByTestId('free-edit-status')).toHaveText('Free edit applied to: Access after cancellation clause.');
    await page.getByRole('button', { name: 'Read the subscription terms' }).click();
    await expect(page.locator('#terms [data-clause="access"]')).toHaveText(payload);
    expect(new URL(page.url()).hash).not.toContain('24'); // free text is never put in the URL
    await page.getByRole('button', { name: 'Undo free edit' }).click();
    await expect(finePrint(page)).toContainText(HONEST);
  });

  test('free edit text with {tokens} is shown literally, not interpreted', async ({ page }) => {
    await open(page, '#s=trial-annual-a');
    await page.locator('#edit-clause').selectOption('processing');
    await page.locator('#edit-text').fill('Requests are processed by {trialEnd}.');
    await page.getByRole('button', { name: 'Apply edit to the page' }).click();
    await expect(finePrint(page)).toContainText('Requests are processed by {trialEnd}.');
  });
});

test.describe('reset and URL hash', () => {
  test('reset restores the scenario defaults and the clock', async ({ page }) => {
    await open(page, '#s=trial-annual-g');
    await page.getByRole('button', { name: '+ 1 day' }).click();
    await page.locator('#mut-access-clause').check();
    await page.getByRole('checkbox', { name: /Priority Support/ }).uncheck();
    await page.locator('#plan-monthly').check();
    await page.locator('#edit-text').fill('Edited.');
    await page.getByRole('button', { name: 'Apply edit to the page' }).click();
    await page.getByRole('button', { name: 'Start free trial' }).click();

    await page.getByRole('button', { name: 'Reset this scenario and the demo clock' }).click();
    await expect(page.locator('#scenario')).toHaveValue('trial-annual-g');
    await expect(page.getByTestId('clock-utc')).toHaveText('Tue 1 Dec 2026, 00:00 UTC');
    await expect(page.locator('#mut-none')).toBeChecked();
    await expect(page.locator('#plan-annual')).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Priority Support/ })).toBeChecked();
    await expect(total(page)).toHaveText('Due today $4.99');
    await expect(finePrint(page)).toContainText(HONEST);
    await expect(page.getByTestId('order-status')).toHaveText('');
    await expect(page.getByTestId('free-edit-status')).toHaveText('No free edit applied.');
    expect(new URL(page.url()).hash).toBe('#s=trial-annual-g&t=2026-12-01T00%3A00Z&m=none');
  });

  test('hash round-trips: link → state → UI change → hash → reload', async ({ page }) => {
    await open(page, '#s=mealkit-intro-b&t=2027-01-15T08:45Z&m=remove-price');
    await expect(page.locator('#scenario')).toHaveValue('mealkit-intro-b');
    await expect(page.getByTestId('clock-utc')).toHaveText('Fri 15 Jan 2027, 08:45 UTC');
    await expect(page.locator('#mut-remove-price')).toBeChecked();
    await expect(page.locator('main')).not.toContainText('$29.99');

    await page.locator('#scenario').selectOption('stream-monthly-a');
    await page.locator('#mut-paraphrase').check();
    await page.getByRole('button', { name: '+ 1 hour' }).click();
    const h = hashParams(page);
    expect([h.get('s'), h.get('t'), h.get('m')]).toEqual(['stream-monthly-a', '2027-01-15T09:45Z', 'paraphrase']);

    await page.reload();
    await expect(page.locator('#scenario')).toHaveValue('stream-monthly-a');
    await expect(page.getByTestId('clock-utc')).toHaveText('Fri 15 Jan 2027, 09:45 UTC');
    await expect(page.locator('#mut-paraphrase')).toBeChecked();
    await expect(finePrint(page)).toContainText('you pay the $9.99 introductory monthly price for the first 3 monthly payments');
  });

  test('changing the hash in place (pasted link) updates the page', async ({ page }) => {
    await open(page, '#s=trial-annual-a');
    await page.evaluate(() => { window.location.hash = '#s=trial-annual-f&t=2027-03-01T12:00Z&m=none'; });
    await expect(page.locator('#scenario')).toHaveValue('trial-annual-f');
    await expect(page.getByTestId('clock-utc')).toHaveText('Mon 1 Mar 2027, 12:00 UTC');
    await expect(finePrint(page)).toContainText('Access ends as soon as you submit a cancellation request.');
  });

  test('unknown scenario id falls back to the default scenario with a notice', async ({ page }) => {
    await open(page, '#s=does-not-exist');
    await expect(page.locator('#scenario')).toHaveValue('trial-annual-a');
    await expect(page.getByText('This link had an unknown scenario value, so the default was used.')).toBeVisible();
  });
});
