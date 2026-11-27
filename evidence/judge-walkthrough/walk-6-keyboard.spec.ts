/** Keyboard-only pass on the preview: where focus lands after each main action, and whether it is visible. */
import { test, type Page } from '@playwright/test';
import { startStoreServer } from '../../tests/e2e/store-server';
import { note } from './_walk';

const focusInfo = (page: Page) => page.evaluate(() => {
  const a = document.activeElement as HTMLElement | null;
  if (!a) return 'none';
  const cs = getComputedStyle(a);
  return { tag: a.tagName.toLowerCase(), text: (a.textContent ?? a.getAttribute('aria-label') ?? '').trim().slice(0, 60), outline: `${cs.outlineStyle} ${cs.outlineWidth}`, boxShadow: cs.boxShadow !== 'none' };
});

test('keyboard: preview core flow', async ({ page }) => {
  const srv = await startStoreServer();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${srv.origin}/preview/#s=trial-annual-a&t=2026-11-26T12:00Z&m=none`);
  const p = page.locator('#sd-preview-panel');
  await p.getByRole('button', { name: 'Check this page' }).focus();
  await page.keyboard.press('Enter');
  await p.getByText(/^Read: /).first().waitFor();
  note('keyboard', 'after Check this page (Enter)', await focusInfo(page));
  await p.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await p.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await p.getByRole('button', { name: 'Review requirements' }).focus();
  await page.keyboard.press('Enter');
  note('keyboard', 'after Review requirements (Enter)', await focusInfo(page));
  await p.getByRole('button', { name: 'Confirm requirements' }).focus();
  await page.keyboard.press('Enter');
  await p.locator('.sd-crash').first().waitFor();
  note('keyboard', 'after Confirm requirements (Enter)', await focusInfo(page));
  const seen: unknown[] = [];
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); seen.push(await focusInfo(page)); }
  note('keyboard', 'next 12 Tab stops', seen);
  await srv.close();
});
