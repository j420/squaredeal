/**
 * WP1 F01: on the fictional store, in the REAL extension panel (TEST build), the pack-candidate
 * witness row is ranked next to the baseline (standard check) row and shows its changed condition,
 * consequence, the pack's evidence quote and the pack's assumptions — all labelled candidate.
 * Real Chromium, real content script, real @sd/extract rules, real pure engine, the bundled synthetic
 * fixture pack re-validated at panel load. No model, no fakes in the pipeline.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync, mkdirSync } from 'node:fs';
import { launch, teardown, SHOP, FRAME, type Env } from '../fixtures/pages/_support/env.js';

const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
const SHOTS = process.env.SD_WP1_SHOTS ?? '';
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);

let e: Env;
test.beforeAll(async () => { e = await launch(); if (SHOTS) mkdirSync(SHOTS, { recursive: true }); });
test.afterAll(async () => { await teardown(e); });

async function run(accessUntil: string | null, T: number): Promise<{ panel: Page; store: Page; errors: string[] }> {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP) || p.url().startsWith(FRAME)) await p.close();
  const store = await e.ctx.newPage();
  await store.goto(`${SHOP}/store/#s=trial-annual-a&t=${utcMinute(T)}Z&m=none`);
  await store.waitForSelector('[data-sd-demo-controls]');
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${STORE_TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  if (accessUntil) await panel.getByLabel('I need access until (UTC, optional)').fill(accessUntil);
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible();
  return { panel, store, errors };
}

test.describe('F01 candidate vs baseline on the fictional store (extension panel)', () => {
  test.skip(!existsSync('apps/web/dist/store/index.html'), 'apps/web/dist/store missing — run `pnpm build` first');

  test('candidate row: changed condition, consequence, pack quote and assumption, ranked right after the baseline row; candidate only; axe clean', async () => {
    const T = Math.floor(Date.now() / 60_000) * 60_000;
    const { panel, store, errors } = await run(utcMinute(T + 6 * 86_400_000), T);
    const sec = panel.locator('.sd-crash .sd-pack-tests');
    await expect(sec.getByRole('heading', { name: 'Extra tests from a bundled test pack (not yet reviewed by the owner)' })).toBeVisible();
    const baseline = sec.getByTestId('pack-baseline');
    await expect(baseline).toContainText(/^Standard check \(from this page\): conflicts with .+ \(\d+ failed requirements? found; each is counted once per modeled case \(one cancellation time under one reading of the terms\), across all the cancellation times the standard check tried\)\. It is the same as the result above \(Conflicts\)\. The pack’s tests below are ranked against it\.$/);
    const follows = await sec.evaluate((el) => {
      const b = el.querySelector('[data-testid=pack-baseline]');
      const li = el.querySelector('li.sd-pack-test');
      return b !== null && li !== null && Boolean(b.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(follows).toBe(true);
    const first = sec.locator('li.sd-pack-test').first();
    await expect(first).toHaveAttribute('data-rank', '0');
    await expect(first.locator('.sd-pack-test__changed')).toHaveText('Changed condition: cancel 2 days before the trial ends; reading: access ends when you ask to cancel.');
    await expect(first).toContainText('the date you need access until (conditional: only under some readings). The standard check did not find this one.');
    await expect(first.locator('.sd-pack-test__quote')).toHaveText(['Members keep access until the end of the current trial or billing period.', 'Brightline offers a 7-day free trial for new members.']);
    await expect(first.locator('.sd-pack-test__assumption')).toContainText('The pack’s assumption (not checked against this page):');
    await expect(sec.locator('.sd-pack-tests__count')).toHaveText('3 of 3 tests ran. New conflicts the standard check did not already find: 1.');
    await expect(sec).toContainText('No result from this pack is definite.');
    await expect(sec).not.toContainText('in every reading of this test');
    const ranks = await sec.locator('li.sd-pack-test').evaluateAll((ls) => ls.map((l) => Number(l.getAttribute('data-rank'))));
    expect([...ranks].sort((x, y) => x - y)).toEqual(ranks);
    if (SHOTS) await sec.screenshot({ path: `${SHOTS}/panel-pack-rows.png` });
    const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(ax.violations as AxeViolation[])).toEqual([]);
    await panel.waitForTimeout(300);
    expect(errors).toEqual([]);
    await panel.close();
    await store.close();
  });

  test('F23 in the panel: the same pack without an access date → 2 of 3 tests, 0 new; the access test is not applicable', async () => {
    const T = Math.floor(Date.now() / 60_000) * 60_000;
    const { panel, store, errors } = await run(null, T);
    const sec = panel.locator('.sd-crash .sd-pack-tests');
    await expect(sec.locator('.sd-pack-tests__count')).toHaveText('2 of 3 tests ran. New conflicts the standard check did not already find: 0.');
    const last = sec.locator('li.sd-pack-test').last();
    await expect(last).toHaveAttribute('data-rank', '3');
    await expect(last).toContainText('Not applicable: you did not say you need access until a date.');
    expect(errors).toEqual([]);
    await panel.close();
    await store.close();
  });
});
