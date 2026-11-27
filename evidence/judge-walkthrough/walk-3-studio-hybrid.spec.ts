/** Judge walkthrough, Part 3 (studio) and Part 3b (/hybrid/), default build without owner config. */
import { test, type Page } from '@playwright/test';
import { startStoreServer, type StaticServer } from '../../tests/e2e/store-server';
import { axe, note, shot, squash, step } from './_walk';

test.use({ deviceScaleFactor: 2 });
let srv: StaticServer;
const external: string[] = [];
test.beforeAll(async () => { srv = await startStoreServer(); });
test.afterAll(async () => { note('P3', 'external-requests', external); await srv.close(); });
function watch(page: Page): string[] {
  const errors: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', ''].includes(u.hostname) && u.protocol !== 'data:') external.push(r.url()); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}

test('Part 3: studio', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors = watch(page);
  await page.goto(`${srv.origin}/studio/`);
  await step('P3', 'views', async () => ({ tabs: (await page.getByRole('tab').allInnerTexts()).map(squash), buttons: (await page.getByRole('button').allInnerTexts()).map(squash).slice(0, 20) }));
  await step('P3', 'status-line', async () => ({ status: (await page.getByRole('status').allInnerTexts()).map(squash) }));
  await step('P3', 'pipeline-text', async () => ({ text: squash(await page.locator('body').innerText()).slice(0, 1800) }));
  await shot(page, 'p3-studio-not-configured');
  await shot(page, 'p3-studio-not-configured-full', { fullPage: true });
  await axe(page, 'studio-pipeline');
  await step('P3', 'c1-buttons', async () => ({
    c1: await page.getByRole('button', { name: /Ask cloud: interpret policy/ }).evaluateAll((bs) => bs.map((b) => `${b.textContent} disabled=${(b as HTMLButtonElement).disabled}`)),
    c2: await page.getByRole('button', { name: /Ask cloud: generate tests/ }).evaluateAll((bs) => bs.map((b) => `${b.textContent} disabled=${(b as HTMLButtonElement).disabled}`)),
  }));
  // Compare offers.
  const open = async (name: string) => { const t = page.getByRole('tab', { name }); if (await t.count()) await t.click(); else await page.getByRole('button', { name }).click(); await page.waitForTimeout(300); };
  await step('P3', 'compare-default', async () => { await open('Compare offers'); return { text: squash(await page.locator('main').innerText()).slice(0, 1500) }; });
  await shot(page, 'p3-studio-compare-offers', { fullPage: true });
  await axe(page, 'studio-compare');
  await step('P3', 'compare-one-box', async () => {
    await page.getByRole('radio', { name: 'One box, at most $25' }).check();
    const billing = page.getByLabel(/billing/i).first();
    const io = ['radio: One box, at most $25'];
    const bo = await billing.locator('option').allInnerTexts().catch(() => []);
    await billing.selectOption({ label: bo.find((x) => /one-time/i.test(x)) ?? bo[0] ?? '' }).catch(() => undefined);
    await page.waitForTimeout(300);
    return { intentOptions: io, billingOptions: bo, text: squash(await page.locator('main').innerText()).slice(0, 900) };
  });
  // Case File.
  await step('P3', 'casefile-open', async () => { await open('Case File (synthetic)'); return { text: squash(await page.locator('main').innerText()).slice(0, 1500) }; });
  await step('P3', 'casefile-approve-edit', async () => {
    await page.getByRole('button', { name: 'Approve this payload' }).click();
    const afterApprove = (await page.getByRole('status').allInnerTexts()).map(squash);
    const amount = page.getByLabel(/Charge amount/);
    await amount.fill('$129.88');
    await page.waitForTimeout(300);
    const send = page.getByRole('button', { name: /Send approved payload/ });
    return { afterApprove, afterEdit: (await page.getByRole('status').allInnerTexts()).map(squash), text: squash(await page.locator('main').innerText()).match(/approv[^.]*\./gi)?.slice(0, 4), send: await send.evaluateAll((bs) => bs.map((b) => `${(b.textContent ?? '').trim()} disabled=${(b as HTMLButtonElement).disabled}`)), disabledReason: (await page.getByText(/Disabled:/).allInnerTexts()).map(squash) };
  });
  await shot(page, 'p3-studio-case-file-approve-again', { fullPage: true });
  await step('P3', 'casefile-iso-date-error', async () => {
    await page.getByLabel(/Purchase date/).fill('2026-11-20');
    await page.waitForTimeout(300);
    return { error: (await page.getByText(/Payload invalid/).allInnerTexts()).map(squash) };
  });
  await shot(page, 'p3-studio-case-file-invalid-date', { fullPage: true });
  await axe(page, 'studio-casefile');
  note('P3', 'console-errors', errors);
});

test('Part 3b: /hybrid/', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors = watch(page);
  await page.goto(`${srv.origin}/hybrid/`);
  await step('P3b', 'text', async () => ({ status: (await page.getByRole('status').allInnerTexts()).map(squash), text: squash(await page.locator('body').innerText()).slice(0, 2000) }));
  await step('P3b', 'controls', async () => ({
    radios: (await page.getByRole('radio').evaluateAll((r) => r.map((x) => (x.closest('label')?.textContent ?? (x as HTMLInputElement).value).trim()))),
    buttons: await page.getByRole('button').evaluateAll((bs) => bs.map((b) => `${b.textContent?.trim()} disabled=${(b as HTMLButtonElement).disabled}`)),
    textInputs: await page.locator('textarea, input[type=text]').count(),
  }));
  await shot(page, 'p3b-hybrid-not-configured');
  await shot(page, 'p3b-hybrid-not-configured-full', { fullPage: true });
  await axe(page, 'hybrid');
  await page.setViewportSize({ width: 400, height: 900 });
  await step('P3b', 'narrow', async () => page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, innerW: innerWidth })));
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto(`${srv.origin}/studio/`);
  await step('P3', 'narrow', async () => page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, innerW: innerWidth })));
  note('P3b', 'console-errors', errors);
});
