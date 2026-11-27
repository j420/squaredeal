/**
 * WP4 F10 (Reversibility Map) on the REAL built fictional store, in the REAL extension panel:
 * real Chromium, real unpacked TEST build, real content-script capture, real @sd/extract RULES path
 * (no on-device model here; the guard refuses before model creation), real IntentForm, real pure
 * engine, real FutureLab. No fakes and no hidden answer key.
 *
 * Page (apps/web/store/src/scenarios-extra.ts, member-monthly-a): $20.00 per month, a 12-month
 * minimum term, and an early cancellation fee of 50% of the remaining monthly payments.
 *
 * Expected (WP3 rounds 4–5, integrator decisions): a minimum term or exit fee read from page text is
 * recorded as "stated on the page but not checked" and never used for a definite total, and the
 * "billing starts today" schedule is not read (main's behaviour). So the panel fails closed: no
 * definite exit total ("Depends"), and the exit fee is never treated as $0. The engine's own
 * $130 / $180 / $240 arithmetic is proven on hand-built facts in packages/engine/test.
 *
 * Runs once the page is registered in SCENARIOS; until then it is skipped and says so.
 */
import { test, expect, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { launch, teardown, SHOP, type Env } from '../fixtures/pages/_support/env.js';

const TITLE = 'Fictional demo store — Square Deal test checkout';
const SCENARIO = 'member-monthly-a';
const REGISTERED = readFileSync('apps/web/store/src/scenarios.ts', 'utf8').includes('EXTRA_SCENARIOS');

const T = Math.floor(Date.now() / 60_000) * 60_000;
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
const utcSecond = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;
function addUtcMonths(ms: number, n: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), 28), d.getUTCHours(), d.getUTCMinutes());
}
/** Mid-month request time after `paid` monthly payments (the payment on day 0 is the first). */
const after = (paid: number): number => addUtcMonths(T, paid - 1) + 15 * 86_400_000;

let e: Env;
test.describe('F10 Reversibility Map on the real store (WP4)', () => {
  test.skip(!REGISTERED, 'NOT RUN: member-monthly-a is not in SCENARIOS yet (integrator merges EXTRA_SCENARIOS after D1)');

  test.beforeAll(async () => {
    if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
    e = await launch();
  });
  test.afterAll(async () => { if (e) await teardown(e); });

  async function openChecked(mutation = 'none'): Promise<{ store: Page; panel: Page; errors: string[] }> {
    for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP)) await p.close();
    const store = await e.ctx.newPage();
    await store.goto(`${SHOP}/store/#s=${SCENARIO}&t=${utcMinute(T)}Z&m=${mutation}`);
    await store.waitForSelector('[data-sd-demo-controls]');
    const panel = await e.ctx.newPage();
    const errors: string[] = [];
    panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    panel.on('pageerror', (err) => errors.push(err.message));
    await panel.goto(`chrome-extension://${e.id}/panel.html`);
    await panel.getByRole('button', { name: 'Refresh tab list' }).click();
    await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${TITLE} — ${SHOP}` });
    await panel.getByRole('button', { name: 'Check this page' }).click();
    await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
    await panel.getByLabel('Check charges up to (UTC)').fill(utcMinute(addUtcMonths(T, 14)));
    await panel.getByLabel('Renewing is fine').check();
    await panel.getByRole('button', { name: 'Review requirements' }).click();
    await panel.getByRole('button', { name: 'Confirm requirements' }).click();
    await panel.locator('.sd-crash').first().waitFor({ timeout: 5_000 });
    return { store, panel, errors };
  }
  /** FutureLab: set the request time by the keyboard-accessible exact-time field; return its modeled-total line. */
  async function modeledAt(panel: Page, ms: number): Promise<string> {
    await panel.getByLabel('Exact time (UTC)').fill(utcSecond(ms));
    await panel.getByRole('button', { name: 'Set time' }).click();
    const lab = panel.getByRole('region', { name: 'Try a different cancellation time' });
    await expect(lab).toContainText(`Cancellation request: ${new Date(ms).getUTCDate()} `);
    return ((await lab.textContent()) ?? '').replace(/\s+/g, ' ');
  }

  // Fail closed (see header): no definite exit total after 1, 6 or 12 paid months; never $130 / $180 / $240.
  test('F10: the real page fails closed — no definite exit total after 1, 6 or 12 paid months; the exit fee is never $0', async () => {
    const { panel, errors } = await openChecked();
    const got: Record<number, string> = {};
    for (const paid of [1, 6, 12]) {
      const text = await modeledAt(panel, after(paid));
      got[paid] = text;
      expect(text, `after ${paid} paid month(s)`).toMatch(/Modeled total if you request cancellation at [^.]*unknown/);
      expect(text).not.toMatch(/\$130\.00|\$180\.00|\$240\.00/);
    }
    await expect(panel.locator('.sd-crash').first()).toContainText(/Depends/);
    console.log(`[observation] F10 FutureLab (fail closed): ${JSON.stringify(got)}`);
    expect(errors).toEqual([]);
    await panel.close();
  });

  test('F10: with the minimum term removed from the page (free edit), the exit total is unknown, never a fee of $0', async () => {
    const { store, panel, errors } = await openChecked();
    // Free-edit the term clause on the store page itself (the store's own control), then re-check.
    await store.locator('#edit-clause').selectOption({ label: 'Minimum term clause' });
    await store.locator('#edit-text').fill('Ask us about the term of the Monthly membership.');
    await store.getByRole('button', { name: 'Apply edit to the page' }).click();
    await expect(panel.getByText('Page changed — check again').first()).toBeVisible({ timeout: 10_000 });
    await panel.getByRole('button', { name: 'Check this page' }).click();
    await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
    const text = await modeledAt(panel, after(1));
    expect(text).toMatch(/unknown/);
    expect(text).not.toMatch(/\$130\.00/);
    expect(errors).toEqual([]);
    await panel.close();
  });
});
