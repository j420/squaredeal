/**
 * F30 Honest View (WP8): keyboard focus and readable display of the plain-language view in the REAL
 * extension panel (unpacked TEST build, real capture of the fictional store, rules path, no model).
 * Keyboard only: Tab reaches the "Plain-language view of the terms" summary, Enter opens it, Tab
 * reaches its first "Show on page" button (visible focus ring), Enter selects that exact quote on the
 * store page. axe (WCAG 2.1 A/AA) runs with the view open. Fictional store, synthetic text only.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync } from 'node:fs';
import { launch, teardown, SHOP, FRAME, type Env } from '../fixtures/pages/_support/env.js';

const TITLE = 'Fictional demo store — Square Deal test checkout';
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });
test.beforeEach(() => { test.skip(!existsSync('apps/web/dist/store/index.html'), 'apps/web/dist/store missing — run `pnpm build` first'); });

/** Press Tab until `pred` holds for the focused element (bounded), returning the number of presses. */
async function tabUntil(panel: Page, pred: string, max = 400): Promise<number> {
  for (let i = 1; i <= max; i++) {
    await panel.keyboard.press('Tab');
    // eslint-disable-next-line no-new-func -- test-only predicate over document.activeElement
    if (await panel.evaluate((src) => Boolean(new Function('el', `return (${src})(el);`)(document.activeElement)), pred)) return i;
  }
  throw new Error(`focus never reached: ${pred}`);
}

test('trial A: Tab → summary, Enter opens, Tab → first Show on page (visible focus), Enter selects the exact quote; axe clean with the view open', async () => {
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP) || p.url().startsWith(FRAME)) await p.close();
  const T = Math.floor(Date.now() / 60_000) * 60_000;
  const store = await e.ctx.newPage();
  await store.goto(`${SHOP}/store/#s=trial-annual-a&t=${utcMinute(T)}Z&m=none`);
  await store.waitForSelector('[data-sd-demo-controls]');
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Trusted Type/i.test(m.text())) errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill(utcMinute(T + 395 * 86_400_000));
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await panel.locator('.sd-crash').first().waitFor({ timeout: 5_000 });

  const summary = panel.locator('summary', { hasText: 'Plain-language view of the terms' });
  await expect(summary).toHaveCount(1);
  const details = summary.locator('xpath=..');
  await expect(details).not.toHaveAttribute('open', '');
  // Keyboard only from the top of the panel.
  await panel.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
  const presses = await tabUntil(panel, `(el) => el && el.tagName === 'SUMMARY' && el.textContent === 'Plain-language view of the terms'`);
  await expect(summary).toBeFocused();
  await panel.keyboard.press('Enter');
  await expect(details).toHaveAttribute('open', '');
  const plain = details.locator('.sd-plain');
  await expect(plain.getByRole('heading', { level: 3, name: 'Plain-language view' })).toBeVisible();
  // h3 card title → h4 per term: a readable hierarchy.
  expect(await plain.locator('h4.sd-subhead').count()).toBeGreaterThan(0);
  // The next Tab stop inside the view is its first Show on page button.
  await panel.keyboard.press('Tab');
  const first = plain.getByRole('button', { name: 'Show on page' }).first();
  await expect(first).toBeFocused();
  const ring = await first.evaluate((b) => { const s = getComputedStyle(b); return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) }; });
  expect(ring.style).not.toBe('none');
  expect(ring.width).toBeGreaterThanOrEqual(2);
  const quote = ((await first.locator('xpath=ancestor::figure[1]').locator('blockquote').textContent()) ?? '').replace(/^“|”$/g, '');
  expect(quote.length).toBeGreaterThan(0);
  await panel.keyboard.press('Enter');
  await expect(panel.getByTestId('show-on-page-status')).toHaveText('Selected on the page.');
  // The page selection is that quote's own text (a quote built from a label and its value spans two
  // elements, so the selection reads "Annual⏎$0.00 today" for the quote "Annual: $0.00 today").
  const words = (s: string): string => s.replace(/[:\s]+/g, ' ').trim();
  await expect.poll(async () => words(await store.evaluate(() => document.getSelection()?.toString() ?? ''))).toBe(words(quote));
  console.log(`[observation] F30 keyboard: ${presses} Tab presses to the summary; first Show on page selected ${JSON.stringify(quote)}`);

  const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);
  expect(errors).toEqual([]);
  await panel.close();
  await store.close();
});
