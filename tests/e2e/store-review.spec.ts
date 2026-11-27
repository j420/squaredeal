/**
 * Regression tests for the lead's independent review of the store (items 1–8):
 *  (1) paraphrases keep every fact, amount, date, bound, "free" and the strict "before then";
 *  (2) the demo clock defaults to the current time (rounded down to the minute) and an
 *      "Order date" line sits inside the checkout, outside the demo controls;
 *  (3) the UTC sentence is in the fine print and the terms of every scenario and preset;
 *  (5)(6)(7) scoped/required wording; (8) unapplied free-edit typing survives clock moves.
 * Item (4), neutral variant keys, is covered by the bundle scan in store-privacy.spec.ts.
 */
import { test, expect, type Page } from '@playwright/test';
import { ensureStoreBuilt, startStoreServer, SCENARIO_IDS, type StaticServer } from './store-server';

let srv: StaticServer;
test.beforeAll(async () => { ensureStoreBuilt(); srv = await startStoreServer(); });
test.afterAll(async () => { await srv.close(); });
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const ZONE = 'All times and dates are in UTC.';
const PRESETS = ['none', 'paraphrase', 'effective-time', 'access-clause', 'remove-price', 'change-total'];
const finePrint = (page: Page) => page.getByTestId('fine-print');
const hashT = (page: Page) => new URLSearchParams(new URL(page.url()).hash.slice(1)).get('t');

async function openAt(page: Page, isoNow: string, hash = ''): Promise<void> {
  await page.clock.setFixedTime(new Date(isoNow));
  await page.goto(`${srv.storeUrl}${hash}`);
  await expect(page.getByTestId('clock-utc')).toBeVisible();
}

/** Facts that a same-meaning paraphrase must preserve exactly (as a multiset). */
function facts(text: string): string[] {
  const re = /\$\d[\d,]*\.\d{2}|\b\d+ (?:hours|days|months|monthly payments|payments)\b|\b\d+-day\b|[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} UTC|\bfree\b|\bbefore then\b|\bthird box\b/g;
  return [...text.matchAll(re)].map((m) => m[0]).sort();
}

test.describe('(1) paraphrase preserves facts and the strict "before then"', () => {
  for (const id of SCENARIO_IDS) {
    test(`${id}: same facts in original and paraphrase, every plan`, async ({ page }) => {
      await openAt(page, '2026-12-01T00:00:00Z', `#s=${id}`);
      const plans = await page.locator('input[name="plan"]').evaluateAll((es) => es.map((e) => (e as HTMLInputElement).value));
      for (const plan of plans) {
        await page.locator('#mut-none').check();
        await page.locator(`#plan-${plan}`).check();
        const original = (await finePrint(page).textContent()) ?? '';
        await page.locator('#mut-paraphrase').check();
        const para = (await finePrint(page).textContent()) ?? '';
        expect(para, `${id}/${plan}: paraphrase changed nothing`).not.toBe(original);
        expect(facts(para), `${id}/${plan}`).toEqual(facts(original));
        if (id.startsWith('trial-')) {
          for (const t of [original, para]) {
            expect(t).toContain('free 7-day trial');
            expect(t).toContain('before then');
            expect(t).not.toMatch(/\bby then\b|\bon or before\b/);
          }
        }
      }
    });
  }
  test('the facts() extractor is sensitive (inclusive wording and a dropped "free" are detected)', () => {
    const a = 'Your free 7-day trial ends on Tue 8 Dec 2026, 00:00 UTC. Unless you cancel before then, $119.88.';
    expect(facts(a)).not.toEqual(facts(a.replace('before then', 'by then')));
    expect(facts(a)).not.toEqual(facts(a.replace('free ', '')));
    expect(facts(a)).not.toEqual(facts(a.replace('$119.88', '$119.89')));
  });
});

test.describe('(2) demo clock follows the current time; order date in the checkout', () => {
  test('no clock in the link → current time rounded down to the minute; Order date line inside main', async ({ page }) => {
    await openAt(page, '2026-12-17T21:59:42.900Z');
    await expect(page.getByTestId('clock-utc')).toHaveText('Thu 17 Dec 2026, 21:59 UTC');
    const order = page.getByTestId('order-date');
    await expect(order).toHaveText('Order date: Thu 17 Dec 2026, 21:59 UTC');
    expect(await order.evaluate((e) => e.closest('main') !== null && e.closest('[data-sd-demo-controls]') === null)).toBe(true);
    await expect(finePrint(page)).toContainText('Your free 7-day trial ends on Thu 24 Dec 2026, 21:59 UTC.');
    expect(hashT(page)).toBe('2026-12-17T21:59Z');
  });

  test('order date follows manual clock moves; a clock in the link wins over the current time', async ({ page }) => {
    await openAt(page, '2026-12-17T21:59:42Z', '#s=trial-annual-a&t=2027-03-01T12:00Z');
    await expect(page.getByTestId('order-date')).toHaveText('Order date: Mon 1 Mar 2027, 12:00 UTC');
    await page.getByRole('button', { name: '+ 1 day' }).click();
    await expect(page.getByTestId('order-date')).toHaveText('Order date: Tue 2 Mar 2027, 12:00 UTC');
  });

  test('reset sets the clock back to the current time, not to a fixed date', async ({ page }) => {
    await openAt(page, '2026-12-05T08:07:59Z', '#s=trial-annual-b&t=2027-06-01T00:00Z');
    await page.getByRole('button', { name: 'Reset this scenario and the demo clock' }).click();
    await expect(page.getByTestId('clock-utc')).toHaveText('Sat 5 Dec 2026, 08:07 UTC');
    expect(hashT(page)).toBe('2026-12-05T08:07Z');
  });
});

test.describe('(3) UTC sentence everywhere', () => {
  for (const id of SCENARIO_IDS) {
    test(`${id}: in fine print and terms under every available preset`, async ({ page }) => {
      await openAt(page, '2026-12-01T00:00:00Z', `#s=${id}`);
      await page.getByRole('button', { name: 'Read the subscription terms' }).click();
      for (const m of PRESETS) {
        const r = page.locator(`#mut-${m}`);
        if (!(await r.isEnabled())) continue;
        await r.check();
        await expect(finePrint(page), `${id}/${m}`).toContainText(ZONE);
        await expect(page.locator('#terms'), `${id}/${m}`).toContainText(ZONE);
      }
    });
  }
});

test.describe('(5)(6)(7) wording', () => {
  test('trial B: effective at the time the request is received', async ({ page }) => {
    await openAt(page, '2026-12-01T00:00:00Z', '#s=trial-annual-b');
    await expect(finePrint(page)).toContainText('Cancellation takes effect at the time we receive your request.');
  });
  test('trial F: access ends as soon as a request is submitted', async ({ page }) => {
    await openAt(page, '2026-12-01T00:00:00Z', '#s=trial-annual-f');
    await expect(finePrint(page)).toContainText('Access ends as soon as you submit a cancellation request.');
  });
  test('meal kit A and B: the two further boxes are required and the plan ends after the third', async ({ page }) => {
    for (const id of ['mealkit-intro-a', 'mealkit-intro-b']) {
      await openAt(page, '2026-12-01T00:00:00Z', `#s=${id}`);
      await expect(finePrint(page)).toContainText('The two further boxes are required and cannot be cancelled. Each is charged on its ship date. The plan ends after the third box.');
    }
  });
  test('stream: intro-price clause is scoped to its plan', async ({ page }) => {
    await openAt(page, '2026-12-01T00:00:00Z', '#s=stream-monthly-a');
    await expect(finePrint(page)).toContainText('On the Standard with intro price plan, the introductory price');
    await page.locator('#plan-standard').check();
    await expect(finePrint(page)).not.toContainText('introductory');
  });
});

test.describe('(8) free-edit draft', () => {
  test('unapplied typing survives a clock move; an applied edit stays literal', async ({ page }) => {
    await openAt(page, '2026-12-01T00:00:00Z', '#s=trial-annual-a');
    await page.locator('#edit-text').fill('Draft text the judge is still writing');
    await page.getByRole('button', { name: '+ 1 day' }).click();
    await expect(page.locator('#edit-text')).toHaveValue('Draft text the judge is still writing');
    await page.getByRole('button', { name: 'Apply edit to the page' }).click();
    await page.getByRole('button', { name: '+ 1 day' }).click();
    await expect(finePrint(page)).toContainText('Draft text the judge is still writing');
    await expect(page.locator('#edit-text')).toHaveValue('Draft text the judge is still writing');
  });
  test('with no typing, the textarea tracks the page text when the clock moves', async ({ page }) => {
    await openAt(page, '2026-12-01T00:00:00Z', '#s=trial-annual-a');
    await expect(page.locator('#edit-text')).toHaveValue(/ends on Tue 8 Dec 2026, 00:00 UTC/);
    await page.getByRole('button', { name: '+ 1 day' }).click();
    await expect(page.locator('#edit-text')).toHaveValue(/ends on Wed 9 Dec 2026, 00:00 UTC/);
  });
});

test.describe('(9) explicit statements: no other charges / no minimum term / no cancellation fee', () => {
  const NC = 'There are no other charges.', NM = 'There is no minimum term.', NF = 'There is no cancellation fee.';
  const ALL = [NC, NM, NF];
  /** Which statements each scenario's page makes (page content, not an engine outcome). */
  // Keyed by string so a scenario added to the page (e.g. member-monthly-a once merged) must be declared here.
  const SHOWN: Record<string, string[]> = {
    'trial-annual-a': ALL, 'trial-annual-b': ALL, 'trial-annual-c': ALL,
    'trial-annual-d': [],          // renewal price not stated
    'trial-annual-e': [],          // processing bound not stated
    'trial-annual-f': ALL, 'trial-annual-g': ALL, 'trial-annual-h': ALL, 'trial-annual-i': ALL,
    'mealkit-intro-a': [NC],       // 3-box commitment that cannot be cancelled: no term/fee statements
    'mealkit-intro-b': [],         // shipping not stated
    'stream-monthly-a': ALL,
    'stream-monthly-b': ALL, 'stream-monthly-c': ALL,
    'member-monthly-a': [NC],     // states a 12-month minimum term and an early cancellation fee (WP4, F10 page)
  };
  for (const id of SCENARIO_IDS) {
    test(`${id}: statements present/absent in fine print and terms, every plan`, async ({ page }) => {
      await openAt(page, '2026-12-01T00:00:00Z', `#s=${id}`);
      await page.getByRole('button', { name: 'Read the subscription terms' }).click();
      const plans = await page.locator('input[name="plan"]').evaluateAll((es) => es.map((e) => (e as HTMLInputElement).value));
      for (const plan of plans) {
        await page.locator(`#plan-${plan}`).check();
        for (const sentence of ALL) {
          const shown = SHOWN[id];
          expect(shown, `${id}: declare which statements this page makes`).toBeDefined();
          const expectIn = shown!.includes(sentence);
          for (const where of [finePrint(page), page.locator('#terms')]) {
            if (expectIn) await expect(where, `${id}/${plan}: ${sentence}`).toContainText(sentence);
            else await expect(where, `${id}/${plan}: ${sentence}`).not.toContainText(sentence);
          }
        }
        // Statements are merchant content: never inside the demo controls.
        const controlsText = await page.locator('[data-sd-demo-controls]').evaluate((e) => (e as HTMLElement).innerText);
        for (const t of ALL) expect(controlsText, `${id}: demo controls must not carry "${t}"`).not.toContain(t);
      }
    });
  }
  test('presets: paraphrase keeps them verbatim; added fee drops "no other charges"; removed price drops all', async ({ page }) => {
    await openAt(page, '2026-12-01T00:00:00Z', '#s=trial-annual-a');
    await page.locator('#mut-paraphrase').check();
    for (const t of ALL) await expect(finePrint(page)).toContainText(t);
    await page.locator('#mut-change-total').check();
    await expect(finePrint(page)).not.toContainText(NC);
    await expect(finePrint(page)).toContainText(NM);
    await expect(finePrint(page)).toContainText(NF);
    await page.locator('#mut-remove-price').check();
    for (const t of ALL) await expect(finePrint(page)).not.toContainText(t);
    await page.locator('#mut-none').check();
    for (const t of ALL) await expect(finePrint(page)).toContainText(t);
  });
});
