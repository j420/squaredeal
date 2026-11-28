/**
 * WP4 real-Chromium proof of the judge path on lane D's REAL built fictional store, in the REAL
 * extension panel: real unpacked TEST build (strict extension CSP + Trusted Types), real content-script
 * capture, real @sd/extract RULES path (no on-device model in this Chromium; the guard refuses before
 * model creation), real IntentForm, real pure engine, real FutureLab. No fakes, no answer key in the
 * page; every figure below is derived from the store page's own stated terms:
 *   trial A: $0.00 today; 7-day trial ending at store clock T + 7 d; then $119.88/year; cancellation
 *   effective once processed, processing within 72 hours.
 *
 * Covers F02 (FutureLab due now), F05 (uncertainty groups, missing price), F09 (tied plans),
 * F25 (quote-level "Page changed — saved excerpt"), F31 (preselected add-on), F35 (fail-closed state).
 * Timing: the panel's own revision event drives the stale steps (no sleeps); the unavailable step uses
 * Playwright's clock on the panel page only (the store and the content script keep real time).
 */
import { test, expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { launch, teardown, SHOP, type Env } from '../fixtures/pages/_support/env.js';

const TITLE = 'Fictional demo store — Square Deal test checkout';
const DAY = 86_400_000;
const T = Math.floor(Date.now() / 60_000) * 60_000;
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
const utcSecond = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const HORIZON = utcMinute(T + 395 * DAY);
/** "4 Dec 2026, 04:12" as the panel renders an instant (UTC), seconds only when non-zero. */
const shown = (ms: number): string => {
  const d = new Date(ms);
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${M} ${d.getUTCFullYear()}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}${d.getUTCSeconds() ? `:${p(d.getUTCSeconds())}` : ''}`;
};
const text = async (l: ReturnType<Page['locator']>): Promise<string> => ((await l.textContent()) ?? '').replace(/\s+/g, ' ').trim();

let e: Env;
test.beforeAll(async () => {
  if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
  e = await launch();
});
test.afterAll(async () => { await teardown(e); });

type Opts = { scenario: string; budget?: string; clock?: boolean; horizon?: string };
async function openChecked(o: Opts): Promise<{ store: Page; panel: Page; errors: string[] }> {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP)) await p.close(); // one store tab at a time
  const store = await e.ctx.newPage();
  await store.goto(`${SHOP}/store/#s=${o.scenario}&t=${utcMinute(T)}Z&m=none`);
  await store.waitForSelector('[data-sd-demo-controls]');
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  // Panel clock only (store and content script keep real time); starts 2 s ahead so the capture is never "after now".
  if (o.clock) await panel.clock.install({ time: new Date(Date.now() + 2_000) });
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill(o.budget ?? '0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill(o.horizon ?? HORIZON);
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await panel.locator('.sd-crash').first().waitFor({ timeout: 5_000 });
  return { store, panel, errors };
}
const lab = (panel: Page) => panel.getByRole('region', { name: 'Try a different cancellation time' });
const trueTotal = (panel: Page) => panel.locator('.sd-total').first();
const figure = async (panel: Page, label: RegExp): Promise<string> => {
  const f = trueTotal(panel).locator('.sd-figure').filter({ has: panel.locator('dt', { hasText: label }) }).first();
  return text(f.locator('dd'));
};
async function setRequest(panel: Page, ms: number): Promise<void> {
  await lab(panel).getByLabel('Exact time (UTC)').fill(utcSecond(ms));
  await lab(panel).getByRole('button', { name: 'Set time' }).click();
  await expect(lab(panel)).toContainText(`Cancellation request: ${shown(ms)} UTC`);
}

// ── F02 ─────────────────────────────────────────────────────────────────────────────────────────
test.describe('F02 FutureLab shows the real due-now amount beside the modeled total (WP4)', () => {
  test('trial A: FutureLab "Due now" = the True total’s $0.00; with a request inside the 72 h window the total is a range, due now unchanged', async () => {
    const { panel, errors } = await openChecked({ scenario: 'trial-annual-a' });
    expect(await figure(panel, /^Due now/)).toBe('$0.00');
    const dueRow = lab(panel).locator('dt', { hasText: /^Due now$/ }).locator('xpath=following-sibling::dd[1]');
    await expect(dueRow).toHaveText('$0.00');
    await expect(lab(panel)).not.toContainText('shown in the true total');
    await expect(lab(panel)).toContainText('Modeled total if you don’t cancel, up to');
    await expect(lab(panel)).toContainText('$239.76'); // $119.88 renewal twice inside the 13-month horizon
    await setRequest(panel, T + 6 * DAY); // renewal − 24 h: completes before or after the renewal
    await expect(dueRow).toHaveText('$0.00');
    await expect(lab(panel)).toContainText(`Modeled total if you request cancellation at ${shown(T + 6 * DAY)} UTC`);
    await expect(lab(panel)).toContainText('$0.00 to $119.88, depending on the case');
    expect(errors).toEqual([]);
    await panel.close();
  });

  test('meal kit A: FutureLab "Due now" shows the page’s real non-zero first charge, $9.99, equal to the True total', async () => {
    const { panel, errors } = await openChecked({ scenario: 'mealkit-intro-a', budget: '25.00' });
    expect(await figure(panel, /^Due now/)).toBe('$9.99');
    const dueRow = lab(panel).locator('dt', { hasText: /^Due now$/ }).locator('xpath=following-sibling::dd[1]');
    await expect(dueRow).toHaveText('$9.99');
    await expect(lab(panel)).not.toContainText('shown in the true total');
    expect(errors).toEqual([]);
    await panel.close();
  });
});

// ── F05 ─────────────────────────────────────────────────────────────────────────────────────────
test.describe('F05 uncertainty groups on the real store (WP4)', () => {
  test('trial A, request at renewal − 24 h: the $119.88 and $0.00 outcomes render separately with their range and the page source of the split; never summed', async () => {
    const { panel, errors } = await openChecked({ scenario: 'trial-annual-a' });
    await setRequest(panel, T + 6 * DAY);
    const crash = panel.locator('.sd-crash').first();
    const group = crash.locator('.sd-group');
    await expect(group).toHaveCount(1); // one reading of the page: "as the page reads"
    await expect(group.locator('h4')).toHaveText('As the page reads');
    const lines = await group.locator('.sd-list > li').allTextContents();
    expect(lines).toEqual([
      'If processing takes 24 h or longer: modeled total $119.88, including a renewal charge.',
      'If processing takes less than 24 h: modeled total $0.00.',
    ]);
    await expect(group.locator('p.sd-muted').first()).toHaveText('Range: $0.00 to $119.88. Range across every modeled case for this reading.');
    // Never a sum of the alternatives' maxima (2 × $119.88 belongs only to the no-cancellation plan).
    expect(await text(group)).not.toContain('$239.76');
    await expect(crash.locator('.sd-breakpoint')).toContainText('if processing takes 24 h or longer');
    // Sources: the processing bound that causes the split and the $119.88 price, as exact page quotes.
    const quotes = await crash.locator(':scope > .sd-quotes .sd-quote__text').allTextContents();
    expect(quotes).toContain('“Cancellation requests are processed within 72 hours”');
    expect(quotes).toContain('“then $119.88/year”');
    console.log(`[observation] F05 trial A @ renewal−24h: lines=${JSON.stringify(lines)} quotes=${JSON.stringify(quotes)}`);
    expect(errors).toEqual([]);
    await panel.close();
  });

  test('trial D (renewal price missing), same request: total is unknown and no maximum or range is shown', async () => {
    const { panel, errors } = await openChecked({ scenario: 'trial-annual-d' });
    await setRequest(panel, T + 6 * DAY);
    const crash = panel.locator('.sd-crash').first();
    const group = crash.locator('.sd-group');
    await expect(group).toContainText('modeled total unknown');
    await expect(group).toContainText('Some amounts are unknown, so no maximum is shown.');
    expect(await text(group)).not.toMatch(/Range:|\$119\.88|\$0\.00 to/);
    await expect(lab(panel)).toContainText('unknown in some cases');
    await expect(lab(panel)).not.toContainText('depending on the case');
    expect(await figure(panel, /^If you don’t cancel/)).toBe('unknown');
    expect(errors).toEqual([]);
    await panel.close();
  });
});

// ── F09 ─────────────────────────────────────────────────────────────────────────────────────────
test.describe('F09 tied plans on the real store (WP4)', () => {
  test('trial A, $0 budget: the exit plan lists "Plans that work equally well" with the latest working request (renewal − 72 h − 1 s); both rows work at $0.00', async () => {
    const { panel, errors } = await openChecked({ scenario: 'trial-annual-a' });
    const exit = panel.locator('.sd-exit').first();
    await expect(exit.locator('.sd-plan')).toContainText('Buy the option shown and request cancellation right after buying');
    const latest = T + 7 * DAY - 72 * 3_600_000 - 1000;
    const tiesHead = exit.getByRole('heading', { name: 'Plans that work equally well' });
    await expect(tiesHead).toBeVisible();
    const ties = await tiesHead.locator('xpath=following-sibling::ul[1]/li').allTextContents();
    expect(ties).toEqual([`Buy the option shown and request cancellation at ${shown(latest)} UTC.`]);
    // The tie and the recommendation both work in every modeled case at $0.00; not cancelling conflicts.
    for (const name of [`request cancellation at ${shown(latest)} UTC.`, 'request cancellation right after buying']) {
      await expect(exit.locator('.sd-table tbody tr', { hasText: name }).first()).toContainText('Works in every modeled case');
      await expect(exit.locator('.sd-table tbody tr', { hasText: name }).first()).toContainText('$0.00');
    }
    await expect(exit.locator('.sd-table tbody tr', { hasText: 'Buy the option shown and don’t cancel.' })).toContainText('Conflicts with your budget');
    // One second later no longer works in every case: the tie list is exactly the boundary, nothing beyond it.
    await expect(exit.locator('.sd-table tbody tr', { hasText: `request cancellation at ${shown(latest + 1000)} UTC.` }).first()).not.toContainText('Works in every modeled case');
    expect(errors).toEqual([]);
    await panel.close();
  });
});

// ── F31 ─────────────────────────────────────────────────────────────────────────────────────────
test.describe('F31 preselected add-on on the real store (WP4)', () => {
  test('trial G: the ticked $4.99 add-on is a breakdown row; due now is unknown (never $0.00) because the rules path cannot tie the add-on to the $0 first payment', async () => {
    const { store, panel, errors } = await openChecked({ scenario: 'trial-annual-g' });
    // The page itself: add-on ticked, "Due today $4.99".
    await expect(store.locator('#addon')).toBeChecked();
    await expect(store.getByTestId('total')).toHaveText('Due today $4.99');
    const row = trueTotal(panel).locator('tr', { hasText: 'Add-on: Add Priority Support — $4.99/month' });
    await expect(row).toContainText('$4.99');
    await expect(row).toContainText('may be part of today’s charge');
    await expect(row).toContainText('optional');
    // Documented conservative result: unknown ≠ 0. The plan's own line says "$0.00 today", and the add-on
    // is billed "today and every month"; the rules path does not bind the page total to plan + add-on,
    // so it states the dependency instead of a figure. Never shows $0.00 (which would drop the add-on).
    expect(await figure(panel, /^Due now/)).toBe('unknown');
    await expect(trueTotal(panel).locator('.sd-unknowns')).toContainText('whether the add-on is charged on a $0 first payment');
    // The headline figures never show $0.00 for today; the breakdown's plan row ("$0.00 today" on the page) is the plan alone.
    expect(await text(trueTotal(panel).locator('.sd-figure').first())).toBe('Due nowunknown'); // dt + dd textContent
    // WP3 F31 (35a23f7): with today's total unknown, the plan's own row is labelled as the plan only.
    const planRow = trueTotal(panel).locator('tr', { hasText: 'Plan price today (plan only — today’s total is unknown)' }).first();
    await expect(planRow).toContainText('$0.00');
    await expect(trueTotal(panel).locator('tbody th', { hasText: /^Due now$/ })).toHaveCount(0);
    await expect(panel.locator('.sd-before .sd-statements > li').first()).toHaveText('Today’s charge is unknown: part of it isn’t stated on the page.');
    console.log(`[observation] F31 trial G: due now=${await figure(panel, /^Due now/)}; add-on row="${await text(row)}"`);
    expect(errors).toEqual([]);
    await panel.close();
  });
});

// ── F25 ─────────────────────────────────────────────────────────────────────────────────────────
test.describe('F25 quote-level "Page changed — saved excerpt" in the real panel (WP4)', () => {
  test('trial A: after the store page changes, every saved quote carries the badge and none offers "Show on page"; a re-check clears them', async () => {
    const { store, panel, errors } = await openChecked({ scenario: 'trial-annual-a' });
    await panel.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
    const quotes = panel.locator('.sd-quote');
    const n = await quotes.count();
    expect(n).toBeGreaterThan(5);
    await expect(panel.locator('.sd-badge--stale')).toHaveCount(0);
    expect(await panel.getByRole('button', { name: 'Show on page' }).count()).toBeGreaterThan(0);

    // The shopper ticks the add-on on the store: the content script reports a new revision.
    await store.locator('#addon').check();
    await expect(panel.getByText('Page changed — check again').first()).toBeVisible({ timeout: 10_000 });
    await panel.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
    const badged = await panel.locator('.sd-quote').evaluateAll((qs) => qs.map((q) => q.querySelector('.sd-badge--stale')?.textContent?.trim() ?? null));
    expect(badged.length).toBeGreaterThan(0);
    expect(badged.every((b) => b === '↻ Page changed — saved excerpt')).toBe(true);
    await expect(panel.getByRole('button', { name: 'Show on page' })).toHaveCount(0);
    // The saved excerpt is kept verbatim (original evidence preserved), not re-read from the changed page.
    await expect(panel.locator('.sd-quote__text', { hasText: '“Annual: $0.00 today”' }).first()).toBeAttached();

    await panel.getByRole('button', { name: 'Check this page' }).click();
    await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
    await expect(panel.locator('.sd-badge--stale')).toHaveCount(0);
    console.log(`[observation] F25: ${badged.length} quotes badged after the page change; 0 after re-check`);
    expect(errors).toEqual([]);
    await panel.close();
  });
});

// ── F35 (fail-closed) ───────────────────────────────────────────────────────────────────────────
test.describe('F35 Before you pay when the check cannot run (WP4)', () => {
  test('trial A: once the confirmed period has ended, a re-check fails closed — no Before-you-pay statements or cost, no crash numbers, no record button', async () => {
    const horizon = utcMinute(Date.now() + 3 * 60_000);
    const { panel, errors } = await openChecked({ scenario: 'trial-annual-a', clock: true, horizon });
    // Live first: the card shows its three statements and a cost.
    await expect(panel.locator('.sd-before .sd-statements > li')).toHaveCount(3);
    await expect(panel.locator('.sd-before .sd-cost')).toHaveCount(1);
    await expect(panel.getByRole('button', { name: 'Save a record on this device' })).toBeEnabled();
    // The panel's clock passes the end of the checked period (the engine rejects a period that ended before purchase).
    await panel.clock.fastForward('10:00');
    await panel.getByRole('button', { name: 'Check this page' }).click();
    await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
    // Since 072a1b4 the card shows its own fail-closed notice (and nothing else) when the check cannot run.
    await expect(panel.locator('.sd-before')).toHaveCount(1);
    await expect(panel.locator('.sd-before')).toContainText('We couldn’t check this page right now, so no summary is shown.');
    await expect(panel.locator('.sd-statements, .sd-cost')).toHaveCount(0);
    await expect(panel.getByText(/^Today you pay /)).toHaveCount(0);
    // The only crash card is the explicit UNAVAILABLE one (072a1b4): no figures, no total, no exit plan.
    await expect(panel.getByTestId('crash-unavailable')).toHaveCount(1);
    await expect(panel.locator('.sd-crash:not([data-testid="crash-unavailable"]), .sd-total, .sd-exit')).toHaveCount(0);
    expect(await panel.getByTestId('crash-unavailable').innerText()).not.toMatch(/\$\d/);
    await expect(panel.getByRole('button', { name: 'Save a record on this device' })).toBeDisabled();
    // The confirmed requirements are still shown; nothing invents a result for them.
    await expect(panel.getByRole('region', { name: 'Your requirements' })).toContainText('Check charges up to');
    expect(errors).toEqual([]);
    await panel.close();
  });
});

// ── F01 per-case rows (WP8) ─────────────────────────────────────────────────────────────────────
test.describe('F01 each conflicting case shows its changed condition, consequence, own evidence and assumptions (WP8)', () => {
  test('trial A, request at renewal − 24 h: ranked case rows, each with its own page quotes and Show on page; assumptions labelled; no "smallest" claim', async () => {
    const { store, panel, errors } = await openChecked({ scenario: 'trial-annual-a' });
    await setRequest(panel, T + 6 * DAY);
    const crash = panel.locator('.sd-crash').first();
    const box = crash.locator('details.sd-witnesses');
    await box.locator('summary').click();
    const list = box.getByRole('list', { name: 'Conflicting cases, most consequential first' });
    const rows = list.locator(':scope > li.sd-witness');
    await expect(rows).toHaveCount(2); // budget ($0.00) and renewal preference: definite (one processing time within 72 h violates)
    // Same $119.88 charge → the engine metric ties → stable constraint order (max_total before recurrence).
    expect(await rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-constraint')))).toEqual(['max_total', 'recurrence']);
    for (const row of await rows.all()) {
      await expect(row.locator('.sd-scenario__tag').first()).toHaveText('✕ Conflicts');
      await expect(row.locator('.sd-witness__changed')).toHaveText('What changes from your plan: Your plan as entered, if the merchant takes 24 h to process the cancellation.');
      const assumptions = await row.getByRole('list', { name: 'Assumptions in this case' }).locator('li').allTextContents();
      expect(assumptions.length).toBeGreaterThan(0);
      for (const a of assumptions) expect(a).toMatch(/^Assumed: /);
      const quotes = await row.locator('.sd-quote__text').allTextContents();
      expect(quotes).toContain('“Cancellation requests are processed within 72 hours”');
      expect(quotes).toContain('“then $119.88/year”');
      await expect(row.getByRole('button', { name: 'Show on page' }).first()).toBeVisible();
    }
    await expect(rows.first()).toContainText('Your budget: Modeled total $119.88 is over your budget of $0.00.');
    await expect(rows.nth(1)).toContainText('Your renewal preference: A renewal charge of $119.88 falls on');
    expect(await text(box)).not.toMatch(/\b(smallest|minimum|minimal|fewest|closest)\b/i);
    await expect(box).toContainText('among the cases we modeled — not every possible case');
    // A row's own Show on page selects that exact quote on the store page.
    const priceRow = rows.nth(1).locator('.sd-quote', { hasText: '“then $119.88/year”' }).first();
    await priceRow.getByRole('button', { name: 'Show on page' }).click();
    await expect.poll(async () => store.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('then $119.88/year');
    console.log(`[observation] F01 rows: ${JSON.stringify(await rows.allTextContents())}`);
    expect(errors).toEqual([]);
    await panel.close();
  });
});
