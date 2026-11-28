/**
 * F38 My subscriptions, F45 Compare saved offers, F46 portfolio — real Chromium, real unpacked TEST
 * build (strict extension CSP + Trusted Types + boot.ts guard).
 *
 *  1. Ledger harness (test-pages/ledger-harness.html, TEST BUILD ONLY): the REAL SubscriptionsLedger
 *     + ComparePanel over the panel's in-memory EphemeralRecordStore, seeded with fictional synthetic
 *     receipts in USD and EUR (the panel's own forms are USD-only). Duplicates, currency filter,
 *     unknown dates/totals, Refresh and compare are checked in the browser.
 *  2. The REAL panel on the fictional fixture shop: save → report a charge → the ledger row is
 *     re-read; Refresh; two saved offers compared locally.
 * No model, no fakes in the code under test, zero egress. Fictional data only.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { launch, teardown, openFixture, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

const FIXTURE = 'panel-honest-trial.html';
const TITLE = 'Checkout · Brightline Annual (fictional)';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);

const IDS = { streams: 'rcpt_hlstreams00001', cinema: 'rcpt_hlcinema000001', radio: 'rcpt_hlradio0000001', gym: 'rcpt_hlgym000000001' };

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

function assertNoEgress(): void {
  const bad = e.sink.hits.filter((h) => h.bytes.toString('latin1').includes('SDCANARY') || h.bytes.toString('latin1').includes('Fictional') || h.bytes.toString('latin1').includes('Brightline') || FORBIDDEN_HOST.test(hostOf(h)));
  expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
}
async function watch(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}
async function axe(page: Page): Promise<void> {
  const ax = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);
}
/** The <dd> after the <dt> starting with `term`, inside one record. */
async function dd(page: Page, receiptId: string, term: string, currency = 'USD'): Promise<string> {
  return page.locator(`section[data-currency="${currency}"] li[data-receipt-id="${receiptId}"]`).evaluate((li, t) => {
    const dt = [...li.querySelectorAll('dt')].find((x) => (x.textContent ?? '').startsWith(t));
    return dt?.nextElementSibling?.textContent ?? '';
  }, term);
}

test.describe('ledger harness (test build only): the real My subscriptions over synthetic USD + EUR records', () => {
  let page: Page;
  let errors: string[];
  test.beforeEach(async () => {
    test.skip(!existsSync(join(e.ext, 'test-pages/ledger-harness.html')), 'test build lacks ledger-harness — run `pnpm build` first');
    page = await e.ctx.newPage();
    errors = await watch(page);
    await page.goto(`chrome-extension://${e.id}/test-pages/ledger-harness.html`);
    await page.waitForFunction(() => document.title === 'ledger-ready');
    await expect(page.getByRole('heading', { name: 'My subscriptions', exact: true })).toBeVisible();
  });
  test.afterEach(async () => {
    await page.waitForTimeout(500);
    expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
    assertNoEgress();
    await page.close();
  });

  test('a duplicate report is not double-counted; currencies stay in separate sections; unknown is shown as unknown', async () => {
    // The same report appended twice, and a copy under another id: the store keeps one.
    expect(JSON.parse(await page.locator('#seed').innerText())).toEqual({ appended: ['appended', 'duplicate', 'duplicate', 'appended', 'appended', 'appended'] });
    expect(await dd(page, IDS.streams, 'Charges you recorded')).toBe('$9.99');
    await expect(page.locator('section[data-currency]')).toHaveCount(2);
    expect(await page.locator('section[data-currency]').evaluateAll((ss) => ss.map((s) => s.getAttribute('data-currency')))).toEqual(['EUR', 'USD']);
    const eur = page.locator('section[data-currency="EUR"]');
    const usd = page.locator('section[data-currency="USD"]');
    await expect(eur.locator('.sd-ledger__total').first()).toHaveText('Charges you recorded in December 2026 (UTC), all records: EUR 8.99');
    await expect(eur.locator(`li[data-receipt-id="${IDS.streams}"]`)).toHaveCount(0);
    await expect(usd.locator(`li[data-receipt-id="${IDS.radio}"]`)).toHaveCount(0);
    expect(await eur.innerText()).not.toContain('$');
    // A USD charge without a date makes the USD total unknown (never $0, never a partial sum shown as the total).
    await expect(usd.locator('.sd-ledger__total').first()).toHaveText(/all records: unknown \(at least one record’s figure is unknown\)/);
    expect(await dd(page, IDS.gym, 'Charges you recorded')).toMatch(/^unknown \(a charge you reported has no date/);
    const usdTotal = await usd.locator('.sd-ledger__total').first().innerText();
    expect(usdTotal).not.toMatch(/\$0\.00|\$24\.97|\$29\.96/);
    for (const id of [IDS.streams, IDS.cinema]) expect(await dd(page, id, 'Possible charges named in the saved terms')).toBe('none in the saved terms');
    // The gym page left its fees unclear: "none named" is not presented as a limit.
    expect(await dd(page, IDS.gym, 'Possible charges named in the saved terms')).toBe('none named in the saved terms (some saved terms were unclear, so this is not an upper limit)');
    await axe(page);
  });

  test('currency filter: one currency at a time, totals never combined', async () => {
    const filter = page.getByLabel('Currency');
    await filter.selectOption({ label: 'Euros (EUR)' });
    await expect(page.locator('section[data-currency]')).toHaveCount(1);
    await expect(page.locator('section[data-currency="EUR"] li[data-receipt-id]')).toHaveCount(1);
    await expect(page.locator('li[data-receipt-id]')).toHaveCount(1);
    await expect(page.locator('section[data-currency="EUR"] li[data-receipt-id]')).toContainText('Fictional Radio');
    await filter.selectOption({ label: 'US dollars (USD)' });
    await expect(page.locator('section[data-currency]')).toHaveCount(1);
    await expect(page.locator('section[data-currency="USD"] li[data-receipt-id]')).toHaveCount(3);
    expect(await page.locator('section[data-currency="USD"]').innerText()).not.toContain('EUR');
    await filter.selectOption({ label: 'All currencies' });
    await expect(page.locator('section[data-currency]')).toHaveCount(2);
  });

  test('Refresh re-reads the clock: deadlines that passed leave the upcoming list and say so', async () => {
    const upcoming = page.locator('section.sd-ledger > ol').first();
    await expect(upcoming.locator('li')).toHaveCount(4);
    await expect(upcoming.locator('li[data-overlap="true"]')).toHaveCount(4); // same saved cutoff: flagged as close together
    const asOf = await page.getByText('Figures as of', { exact: false }).innerText();
    await page.evaluate(() => { globalThis.__sdHarnessNow = '2027-02-27T00:00:00Z'; });
    await page.waitForTimeout(300);
    await expect(upcoming.locator('li')).toHaveCount(4); // nothing changes until the user asks
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByText('Upcoming cancellation deadlines').locator('xpath=following-sibling::p[1]')).toHaveText('None known.');
    expect(await page.getByText('Figures as of', { exact: false }).innerText()).not.toBe(asOf);
    expect(await dd(page, IDS.streams, 'Cancellation deadline in the saved terms')).toContain('already passed');
  });

  test('panel width (400 px): labels sit above values, no word-per-line wrapping, period controls do not overlap the label', async () => {
    await page.setViewportSize({ width: 400, height: 900 });
    await page.waitForTimeout(200);
    const m = await page.evaluate(() => {
      const card = document.querySelector('section.sd-ledger') as HTMLElement;
      const cw = card.getBoundingClientRect().width;
      const dds = [...card.querySelectorAll('li[data-receipt-id] dd')] as HTMLElement[];
      const lh = (el: HTMLElement): number => parseFloat(getComputedStyle(el).lineHeight) || 20;
      const records = [...card.querySelectorAll('li[data-receipt-id]')].map((li) => li.getBoundingClientRect().height);
      const ctl = card.querySelector('.sd-ledger__controls') as HTMLElement;
      const period = ctl.querySelector('.sd-ledger__period') as HTMLElement;
      const p = period.getBoundingClientRect();
      const overlaps = [...ctl.querySelectorAll('button')].filter((b) => {
        const r = b.getBoundingClientRect();
        return !(r.right <= p.left || r.left >= p.right || r.bottom <= p.top || r.top >= p.bottom);
      }).length;
      return {
        cw, ledgerHeight: card.getBoundingClientRect().height - (card.querySelector('section.sd-compare') as HTMLElement).getBoundingClientRect().height,
        narrowest: Math.min(...dds.map((d) => d.getBoundingClientRect().width)),
        maxLines: Math.max(...dds.map((d) => Math.round(d.getBoundingClientRect().height / lh(d)))),
        tallestRecord: Math.max(...records), overlaps, scrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    console.log(`[observation] 400px layout: ${JSON.stringify(m)}`);
    expect(m.scrollX).toBe(0); // no horizontal page scroll
    expect(m.narrowest).toBeGreaterThan(m.cw * 0.7); // each value gets (nearly) the full card width
    expect(m.maxLines).toBeLessThanOrEqual(5); // no one-word-per-line columns
    expect(m.tallestRecord).toBeLessThan(560);
    expect(m.overlaps).toBe(0);
    await axe(page);
  });

  test('compare saved offers: same-currency offers ranked; other currency and unknown fees listed separately; no invented price', async () => {
    const cmp = page.locator('section.sd-compare');
    for (const m of ['Fictional Streams', 'Fictional Cinema', 'Fictional Radio', 'Fictional Gym']) await cmp.getByLabel(new RegExp(`^${m} \\(Monthly\\), saved`)).check();
    // F45: different merchants are not ranked until the user says the offers give them the same thing.
    await cmp.getByRole('button', { name: 'Compare selected' }).click();
    await expect(cmp.locator('li.sd-compare__ranked')).toHaveCount(0);
    for (const rid of [IDS.streams, IDS.cinema]) await expect(cmp.locator(`li.sd-compare__not[data-entry="${rid}/plan"] [data-reason="entitlement_unconfirmed"]`)).toContainText('May not give you the same thing');
    await cmp.getByLabel(/^I checked: the selected offers give me the same thing/).check();
    await cmp.getByRole('button', { name: 'Compare selected' }).click();
    const ranked = cmp.locator('li.sd-compare__ranked');
    await expect(ranked).toHaveCount(2);
    await expect(ranked.nth(0).locator('p').first()).toHaveText('Position 1 — Fictional Streams (Monthly)');
    await expect(ranked.nth(1).locator('p').first()).toHaveText('Position 2 — Fictional Cinema (Monthly)');
    await expect(cmp.getByText('Compared in USD only (nothing is converted)', { exact: false })).toBeVisible();
    const radio = cmp.locator(`li.sd-compare__not[data-entry="${IDS.radio}/plan"]`);
    await expect(radio).toContainText('Different currency: Amounts are in EUR, not USD; no conversion is made.');
    const gym = cmp.locator(`li.sd-compare__not[data-entry="${IDS.gym}/plan"]`);
    await expect(gym).toContainText('An amount is not known');
    await expect(gym).toContainText('(shipping or tax)');
    expect(await gym.innerText()).not.toMatch(/\$\d/); // no price filled in for an offer with an unknown fee
    const rankedText = (await ranked.allInnerTexts()).join('\n');
    expect(rankedText).not.toMatch(/EUR|Fictional Radio|Fictional Gym/);
    // Every ranked total is a figure the saved page stated (quoted next to it).
    for (const t of await ranked.allInnerTexts()) expect(t).toMatch(/the page said: \$\d+\.\d{2}\/month, billed monthly/);
    console.log(`[observation] harness compare: ${(await cmp.innerText()).replace(/\s+/g, ' ').slice(0, 600)}`);
    await axe(page);
  });
});

test('real panel: save → report a charge → ledger row re-read → Refresh; two saved offers compared locally; zero egress; axe clean', async () => {
  await openFixture(e, FIXTURE);
  const panel = await e.ctx.newPage();
  const errors = await watch(panel);
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  const checkAndSave = async (again = false): Promise<void> => {
    if (again) {
      // The confirmed requirements are kept: check the same page again and save it again.
      await panel.getByRole('button', { name: 'Check this page', exact: true }).click();
      await expect(panel.locator('.sd-crash').first()).toBeVisible({ timeout: 15_000 });
      await panel.getByRole('button', { name: 'Save a record on this device' }).click();
      await panel.getByRole('button', { name: 'Save the selected fields' }).click(); // F33 preview: keep the default selection
      return;
    }
    await panel.getByRole('button', { name: 'Refresh tab list' }).click();
    await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${TITLE} — ${SHOP}` });
    await panel.getByRole('button', { name: 'Check this page', exact: true }).click();
    await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
    await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
    await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
    await panel.getByRole('button', { name: 'Review requirements' }).click();
    await panel.getByRole('button', { name: 'Confirm requirements' }).click();
    await expect(panel.locator('.sd-crash').first()).toBeVisible();
    await panel.getByRole('button', { name: 'Save a record on this device' }).click();
    await panel.getByRole('button', { name: 'Save the selected fields' }).click(); // F33 preview: keep the default selection
  };
  const ledger = panel.getByRole('region', { name: 'My subscriptions' });
  const cmp = ledger.locator('section.sd-compare');
  await expect(cmp.getByText('Save at least two offers to compare them.')).toBeVisible();

  await checkAndSave();
  const rec = panel.getByRole('region', { name: 'Your record' });
  await expect(rec).toBeVisible();
  const rows = ledger.locator('section[data-currency="USD"] li[data-receipt-id]');
  await expect(rows).toHaveCount(1);
  const first = await rows.first().getAttribute('data-receipt-id');
  expect(await dd(panel, first ?? '', 'Charges you recorded')).toBe('none recorded');

  // A charge reported in the record view is re-read into the ledger row and the currency total.
  const today = new Date().toISOString().slice(0, 10);
  await rec.getByLabel('Amount (US dollars)').fill('5.00');
  await rec.getByLabel('Charge date').fill(today);
  await rec.getByRole('button', { name: 'I saw a charge' }).click();
  await expect.poll(() => dd(panel, first ?? '', 'Charges you recorded')).toBe('$5.00');
  await expect(ledger.locator('section[data-currency="USD"] .sd-ledger__total').first()).toContainText('all records: $5.00');
  await ledger.getByRole('button', { name: 'Refresh' }).click();
  await expect(ledger.getByText('Figures as of', { exact: false })).toBeVisible();
  await expect.poll(() => dd(panel, first ?? '', 'Charges you recorded')).toBe('$5.00');

  // Check and save the page again: a second record (its own row); then compare the two saved offers.
  await checkAndSave(true);
  await expect(rows).toHaveCount(2);
  await expect(ledger.locator('section[data-currency="USD"] .sd-ledger__total').first()).toContainText('all records: $5.00'); // not double-counted
  const boxes = cmp.getByRole('checkbox', { name: /, saved / });
  await expect(boxes).toHaveCount(2);
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await cmp.getByRole('button', { name: 'Compare selected' }).click();
  const result = cmp.locator('.sd-compare__result');
  await expect(result).toBeVisible();
  const words = await result.innerText();
  console.log(`[observation] real panel compare: ${words.replace(/\s+/g, ' ').slice(0, 800)}`);
  expect(words).toContain('Compared in USD only (nothing is converted)');
  // This fictional page does not state its exit fee, minimum term or quantity: each saved record is
  // its own entry (never merged or dropped), and neither is ranked — unknown is not zero.
  await expect(cmp.locator('li.sd-compare__ranked')).toHaveCount(0);
  const not = cmp.locator('li.sd-compare__not');
  await expect(not).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    await expect(not.nth(i).locator('[data-reason="amount_unknown"]')).toContainText('unknown is not zero');
    await expect(not.nth(i).locator('[data-reason="amount_unknown"]')).toContainText('the fee for leaving early');
  }
  expect(words).toContain('nothing is ranked');
  expect(words).not.toContain('bill differently'); // no billing claim when nothing was comparable
  expect(words.match(/\$\d/g) ?? []).toEqual([]); // no price shown for offers that cannot be compared
  expect(words).not.toMatch(/\b(we recommend|best deal|guaranteed)\b/i);

  await axe(panel);
  await panel.waitForTimeout(1000);
  expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
  assertNoEgress();
  const unexpected = e.fixtures.requests.filter((r) => !/^shop\.sd-fixture\.test\/(panel-honest-trial\.html|fixture\.css|favicon\.ico)$/.test(r));
  expect(unexpected).toEqual([]);
  await panel.close();
});
