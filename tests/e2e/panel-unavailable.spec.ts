/**
 * WP1 (integrator item): once the confirmed checking period has ended, the REAL panel shows an
 * explicit "couldn't check" state with no figures — never "confirm what you want". Real Chromium,
 * real unpacked TEST build, real content script, rules extraction and pure engine. Only the PANEL
 * page's clock is controlled (Playwright clock); the fictional store keeps its own demo clock.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync } from 'node:fs';
import { launch, teardown, SHOP, FRAME, type Env } from '../fixtures/pages/_support/env.js';

const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

test.describe('panel: checked period ended → explicit UNAVAILABLE', () => {
  test.skip(!existsSync('apps/web/dist/store/index.html'), 'apps/web/dist/store missing — run `pnpm build` first');

  test('re-checking after "check charges up to" has passed shows "Couldn’t check", no total, no statements, no tests; save disabled; axe clean', async () => {
    const T = Math.floor(Date.now() / 60_000) * 60_000;
    for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP) || p.url().startsWith(FRAME)) await p.close();
    const store = await e.ctx.newPage();
    await store.goto(`${SHOP}/store/#s=trial-annual-a&t=${utcMinute(T)}Z&m=none`);
    await store.waitForSelector('[data-sd-demo-controls]');

    const panel: Page = await e.ctx.newPage();
    const errors: string[] = [];
    panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    panel.on('pageerror', (err) => errors.push(err.message));
    // Start the panel clock at real time (the content script stamps captures with the real clock).
    await panel.clock.install({ time: Date.now() });
    await panel.goto(`chrome-extension://${e.id}/panel.html`);
    await panel.getByRole('button', { name: 'Refresh tab list' }).click();
    await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${STORE_TITLE} — ${SHOP}` });
    await panel.getByRole('button', { name: 'Check this page' }).click();
    await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
    await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
    await panel.getByLabel('Check charges up to (UTC)').fill(utcMinute(T + 2 * 86_400_000));
    await panel.getByRole('button', { name: 'Review requirements' }).click();
    await panel.getByRole('button', { name: 'Confirm requirements' }).click();
    await expect(panel.locator('.sd-crash').first()).toBeVisible();
    await expect(panel.locator('.sd-total')).toBeVisible();

    // Three days later (panel clock only), the user checks the page again.
    await panel.clock.setFixedTime(T + 3 * 86_400_000);
    await panel.getByRole('button', { name: 'Check this page' }).click();
    const card = panel.getByTestId('crash-unavailable');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText('Couldn’t check: the period you asked to check has already ended.');
    await expect(card).toContainText('Can’t check');
    await expect(panel.getByText('Check a page and confirm what you want to see the crash test.')).toHaveCount(0);
    await expect(panel.locator('.sd-total')).toHaveCount(0);
    await expect(panel.locator('.sd-lab')).toHaveCount(0);
    await expect(panel.locator('.sd-pack-tests')).toHaveCount(0);
    await expect(panel.locator('.sd-statements')).toHaveCount(0);
    await expect(panel.locator('.sd-cost')).toHaveCount(0);
    await expect(panel.locator('.sd-before')).toContainText('We couldn’t check this page right now, so no summary is shown.');
    await expect(panel.getByText('Nothing can be filled in until the check can run.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Save a record on this device' })).toBeDisabled();
    const steps = panel.locator('.sd-flow > .sd-step');
    await expect(steps.nth(1)).not.toContainText(/\$\d/);
    await expect(steps.nth(3)).not.toContainText(/\$\d/);

    const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(ax.violations as AxeViolation[])).toEqual([]);
    expect(errors).toEqual([]);
    await panel.close();
    await store.close();
  });
});
