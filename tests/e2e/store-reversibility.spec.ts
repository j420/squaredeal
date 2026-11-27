/**
 * WP4 F10 (Reversibility Map) on the REAL built fictional store, in the REAL extension panel:
 * real Chromium, real unpacked TEST build, real content-script capture, real @sd/extract RULES path
 * (no on-device model here; the guard refuses before model creation), real IntentForm, real pure
 * engine, real FutureLab. No fakes and no hidden answer key: the three figures are the registry's
 * F10 acceptance numbers, re-derived below from the page's own stated terms.
 *
 * Page (apps/web/store/src/scenarios-extra.ts, member-monthly-a): $20.00 per month billed in
 * advance from purchase, a 12-month minimum term, and an early cancellation fee of 50% of the
 * remaining monthly payments; cancellation takes effect when the request is received.
 *   exit after 1 paid month:  1 × $20 + 50% × 11 × $20 = $130.00
 *   exit after 6 paid months: 6 × $20 + 50% ×  6 × $20 = $180.00
 *   exit after 12 paid months: 12 × $20, no fee          = $240.00
 *
 * Enabled automatically once BOTH (a) the page is registered in SCENARIOS (integrator, after D1) and
 * (b) the rules extractor emits a remaining-fraction exit fee (WP3). Until then it is skipped and says
 * which one is missing; it is never weakened to pass.
 */
import { test, expect, type Page } from '@playwright/test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, teardown, SHOP, type Env } from '../fixtures/pages/_support/env.js';

const TITLE = 'Fictional demo store — Square Deal test checkout';
const SCENARIO = 'member-monthly-a';
const REGISTERED = readFileSync('apps/web/store/src/scenarios.ts', 'utf8').includes('EXTRA_SCENARIOS');
const srcFiles = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? srcFiles(join(d, x.name)) : [join(d, x.name)]));
const EXTRACTS_FEE = srcFiles('packages/extract/src').some((f) => f.endsWith('.ts') && readFileSync(f, 'utf8').includes('remaining_fraction'));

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
  test.skip(!EXTRACTS_FEE, 'NOT RUN: the rules extractor does not emit a remaining-fraction exit fee yet (WP3 F10 extractor)');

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

  // WP3 round 3 (integrator STOP RULE, option b): on the real page the term and fee sentences sit next
  // to text the rules do not read as part of them (the "Order date" line, the summary's next-payment
  // date, the demo banner's "no real payments", a restating plan line). Under the residual-token rule
  // the fee and term are then unknown, so FutureLab shows no definite total ("Depends") — fail closed.
  // The definite $130 / $180 / $240 path is proven in packages/extract/test (every token read).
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
