/** Part 1 details: Consent Replay outcome wording and each mutation preset from a fresh baseline. */
import { test, type Page } from '@playwright/test';
import { startStoreServer, type StaticServer } from '../../tests/e2e/store-server';
import { shot, squash, step } from './_walk';

test.use({ deviceScaleFactor: 2 });
const T = '2026-11-26T12:00Z';
let srv: StaticServer;
test.beforeAll(async () => { srv = await startStoreServer(); });
test.afterAll(async () => { await srv.close(); });
const P = (page: Page) => page.locator('#sd-preview-panel');
async function run(page: Page, s: string): Promise<void> {
  await page.goto(`${srv.origin}/preview/#s=${s}&t=${T}&m=none`); await page.reload();
  await P(page).getByRole('button', { name: 'Check this page' }).click();
  await P(page).getByText(/^Read: /).first().waitFor();
  await P(page).getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await P(page).getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await P(page).getByRole('button', { name: 'Review requirements' }).click();
  await P(page).getByRole('button', { name: 'Confirm requirements' }).click();
  await P(page).locator('.sd-crash').first().waitFor();
}
async function summary(page: Page): Promise<Record<string, string>> {
  return P(page).evaluate((root) => {
    const t = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const c = root.querySelector('.sd-crash'); const x = root.querySelector('.sd-exit');
    return {
      crash: `${t(c?.querySelector('.sd-card__head .sd-pill__word'))} — ${t(c?.querySelector('.sd-headline'))}`,
      conflicts: t(c?.querySelector('ul')).slice(0, 200),
      total: [...root.querySelectorAll('.sd-total .sd-figure')].map((f) => `${t(f.querySelector('dt'))}=${t(f.querySelector('dd'))}`).join('; '),
      exit: `${t(x?.querySelector('.sd-card__head .sd-pill__word'))} — ${t(x?.querySelector('.sd-headline'))}`,
      exitLatest: t(x?.querySelector('.sd-latest')).slice(0, 140),
    };
  });
}

test('step 8 presets, each from a fresh baseline on version A', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await run(page, 'trial-annual-a');
  const base = await summary(page);
  await step('P1', '8-baseline-A', async () => base);
  for (const preset of ['paraphrase', 'effective-time', 'access-clause', 'remove-price', 'change-total']) {
    await step('P1', `8-fresh-${preset}`, async () => {
      await run(page, 'trial-annual-a');
      await page.locator(`#mut-${preset}`).check();
      await P(page).getByText('Page changed — check again').first().waitFor({ timeout: 5000 });
      await P(page).getByRole('button', { name: 'Check this page' }).click();
      await page.waitForTimeout(800);
      const s = await summary(page);
      const changed = Object.keys(base).filter((k) => base[k] !== s[k]);
      return { changedFields: changed, after: s };
    });
  }
});

test('Consent Replay outcome wording', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const [s, pick] of [['mealkit-intro-a', 'last'], ['trial-annual-a', 'first'], ['trial-annual-g', 'first']] as const) {
    await run(page, s);
    const replay = P(page).locator('.sd-replay');
    await P(page).locator('summary', { hasText: 'Choose for yourself, with nothing preselected' }).click();
    await step('P1-F14', `${s}-outcome-${pick}`, async () => {
      const r = replay.getByRole('radio');
      await (pick === 'last' ? r.last() : r.first()).check();
      await replay.getByRole('button', { name: 'Confirm my choice' }).click();
      await page.waitForTimeout(300);
      const status = await replay.locator('[role=status], .sd-replay__result, output').allInnerTexts();
      const labels = await replay.locator('input[type=radio] + label, input[type=checkbox] + label').allInnerTexts();
      return { status: status.map(squash), labels: labels.map(squash) };
    });
    if (s === 'mealkit-intro-a') await shot(page, 'p1-f14-preview-consent-replay-outcome', { locator: replay });
  }
});
