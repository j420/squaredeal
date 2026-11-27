/**
 * F13/F32 (WP8): after the user changes an option on the page, the next user-initiated check reports
 * what it OBSERVED as selected — in the REAL extension panel (unpacked TEST build, real capture of the
 * fictional store's own radio, rules path, no model). Square Deal never clicks: the test plays the
 * user and selects the radio on the store page itself. Synthetic fictional store only.
 */
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { launch, teardown, SHOP, FRAME, type Env } from '../fixtures/pages/_support/env.js';

const TITLE = 'Fictional demo store — Square Deal test checkout';
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });
test.beforeEach(() => { test.skip(!existsSync('apps/web/dist/store/index.html'), 'apps/web/dist/store missing — run `pnpm build` first'); });

test('meal kit A: first check reports nothing; the user selects the one-time box on the store; the re-check reports the observed selection and the earlier one', async () => {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP) || p.url().startsWith(FRAME)) await p.close();
  const T = Math.floor(Date.now() / 60_000) * 60_000;
  const store = await e.ctx.newPage();
  await store.goto(`${SHOP}/store/#s=mealkit-intro-a&t=${utcMinute(T)}Z&m=none`);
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
  await expect(panel.getByTestId('selection-check')).toHaveCount(0); // first check: nothing to compare with
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('30.00');
  await panel.getByLabel('Check charges up to (UTC)').fill(utcMinute(T + 90 * 86_400_000));
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await panel.locator('.sd-crash').first().waitFor({ timeout: 5_000 });
  const before = await store.locator('input[name="plan"]:checked').getAttribute('id');

  // The user changes the option on the store page (a page change: the panel marks the result stale).
  await store.locator('#plan-one-time').check();
  await expect(store.locator('#plan-one-time')).toBeChecked();
  await expect(panel.getByText('Page changed — check again').first()).toBeVisible({ timeout: 5_000 });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  const note = panel.getByTestId('selection-check');
  await expect(note).toHaveAttribute('data-status', 'changed');
  await expect(note).toHaveText(/^Selected on the page in this check: One-time box \(it was .+ in the previous check\)\.$/);
  await expect(note).toHaveAttribute('role', 'status');
  // Checking again without changing anything reports nothing new.
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByTestId('selection-check')).toHaveCount(0);
  // Square Deal never changed the page: the radio is the user's choice.
  expect(before).not.toBe('plan-one-time');
  await expect(store.locator('#plan-one-time')).toBeChecked();
  console.log(`[observation] F13/F32 selection: before=${before}; note shown after the user's change`);
  expect(errors).toEqual([]);
  await panel.close();
  await store.close();
});
