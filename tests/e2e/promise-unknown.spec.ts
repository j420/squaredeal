/**
 * F03 (WP8): hold, fail and unknown promise cases, each with distinct evidence, on the REAL fictional
 * store — in the real extension panel (unpacked TEST build, strict CSP + Trusted Types, real capture,
 * rules extraction, pure engine) and in the hosted web preview. No model, no fakes, no answer key in
 * the page: the unknown case is produced by the store's own free-edit control, which replaces the
 * "up to 72 hours" processing clause with wording that states no bound. Expected outcomes live only here.
 */
import { test, expect, type Locator, type Page, type Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync } from 'node:fs';
import { launch, teardown, SHOP, FRAME, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';
import { startStoreServer, type StaticServer } from './store-server';

const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
const PREVIEW_TITLE = 'Fictional demo store — Square Deal web preview';
const PROCESSING = 'Cancellation requests may take up to 72 hours to process.';
const UNBOUNDED = 'Requests are processed by our team.';
/** The extracted quote (sentence without its full stop). */
const PROCESSING_QUOTE = '“Cancellation requests may take up to 72 hours to process”';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
type AxeViolation = { id: string; impact?: string | null };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.impact})`);

const cases = (root: Locator) => root.locator('.sd-promises').getByRole('list', { name: 'Cancellation times tested' }).first().locator(':scope > li');
const statuses = (root: Locator): Promise<string[]> => cases(root).evaluateAll((els) => els.map((x) => (x as HTMLElement).dataset['status'] ?? ''));
/** Each case's own cited quotes (its "Terms this result rests on"), as a sorted set. */
async function quoteSets(root: Locator): Promise<string[][]> {
  const out: string[][] = [];
  for (const li of await cases(root).all()) out.push([...new Set(await li.locator('.sd-quote__text').allTextContents())].sort());
  return out;
}

async function freeEditProcessing(store: Page): Promise<void> {
  await store.locator('#edit-clause').selectOption('processing');
  await store.locator('#edit-text').fill(UNBOUNDED);
  await store.getByRole('button', { name: 'Apply edit to the page' }).click();
  await expect(store.getByTestId('free-edit-status')).toHaveText('Free edit applied to: Cancellation processing clause.');
  await expect(store.getByText(PROCESSING)).toHaveCount(0);
}

/** The shared assertions: before → hold, hold, fail with distinct evidence; after → all "Can't tell". */
async function assertBefore(root: Locator): Promise<string[][]> {
  await expect(cases(root)).toHaveCount(3);
  expect(await statuses(root)).toEqual(['hold', 'hold', 'fail']);
  const sets = await quoteSets(root);
  for (const s of sets) expect(s.length).toBeGreaterThan(0);
  // The failing case's evidence differs from each holding case's evidence (it cites what makes it fail).
  expect(sets[2]).not.toEqual(sets[0]);
  expect(sets[2]).not.toEqual(sets[1]);
  expect(sets[2]).toContain(PROCESSING_QUOTE);
  return sets;
}
async function assertAfter(root: Locator, before: string[][]): Promise<void> {
  await expect(cases(root)).toHaveCount(3);
  expect(await statuses(root)).toEqual(['unknown', 'unknown', 'unknown']);
  expect(await cases(root).locator('.sd-pill__word').allTextContents()).toEqual(['Can’t tell', 'Can’t tell', 'Can’t tell']);
  const promises = root.locator('.sd-promises');
  await expect(promises).not.toContainText('Holds');
  await expect(promises).not.toContainText('Fails');
  // WP3 round 6 (closed absence rule): the edited sentence is text the rules do not read, so the page's
  // "There is no cancellation fee." is no longer confirmed; each case names that open term first.
  for (const li of await cases(root).all()) await expect(li).toContainText('what leaving early costs'); // the open term, in plain words
  const after = await quoteSets(root);
  // The 72 h quote that the earlier results rested on is gone; no case reuses a holding case's evidence set.
  for (const s of after) {
    expect(s).not.toContain(PROCESSING_QUOTE);
    expect(s).not.toEqual(before[0]);
  }
  await expect(promises).toContainText('not a ruling on your rights and not a commitment by the merchant');
}

test.describe('extension panel', () => {
  let e: Env;
  test.beforeAll(async () => { e = await launch(); });
  test.afterAll(async () => { await teardown(e); });
  test.beforeEach(() => { test.skip(!existsSync('apps/web/dist/store/index.html'), 'apps/web/dist/store missing — run `pnpm build` first'); });

  test('stream-monthly-c: hold/hold/fail with distinct evidence, then the free edit removes the processing bound → Can’t tell ×3 naming the open term; zero egress; axe clean', async () => {
    for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP) || p.url().startsWith(FRAME)) await p.close();
    const T = Math.floor(Date.now() / 60_000) * 60_000;
    const store = await e.ctx.newPage();
    await store.goto(`${SHOP}/store/#s=stream-monthly-c&t=${utcMinute(T)}Z&m=none`);
    await store.waitForSelector('[data-sd-demo-controls]');
    const panel = await e.ctx.newPage();
    const errors: string[] = [];
    panel.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Trusted Type/i.test(m.text())) errors.push(m.text()); });
    panel.on('pageerror', (err) => errors.push(err.message));
    await panel.goto(`chrome-extension://${e.id}/panel.html`);
    await panel.getByRole('button', { name: 'Refresh tab list' }).click();
    await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${STORE_TITLE} — ${SHOP}` });
    await panel.getByRole('button', { name: 'Check this page' }).click();
    await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
    await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
    await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
    await panel.getByRole('button', { name: 'Review requirements' }).click();
    await panel.getByRole('button', { name: 'Confirm requirements' }).click();
    await expect(panel.locator('.sd-promises')).toBeVisible();
    const root = panel.locator('body');
    const before = await assertBefore(root);

    await freeEditProcessing(store);
    await panel.getByRole('button', { name: 'Check this page' }).click();
    await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => statuses(root), { timeout: 10_000 }).toEqual(['unknown', 'unknown', 'unknown']);
    await assertAfter(root, before);
    console.log(`[observation] panel stream-monthly-c before=${JSON.stringify(before)} after=${JSON.stringify(await quoteSets(root))}`);

    await panel.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
    const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(ax.violations as AxeViolation[])).toEqual([]);
    expect(errors).toEqual([]);
    const bad = e.sink.hits.filter((h) => { const t = h.bytes.toString('latin1'); return t.includes('Stream Box') || t.includes('processed by our team') || /cancel at any time/i.test(t) || FORBIDDEN_HOST.test(hostOf(h)); });
    expect(bad.map((h) => `${hostOf(h)} ${h.first}`), 'zero egress of page content or to AI/cloud hosts').toEqual([]);
    await panel.close();
    await store.close();
  });
});

test.describe('web preview', () => {
  let srv: StaticServer;
  test.beforeAll(async () => {
    test.skip(!existsSync('apps/web/dist/preview/index.html'), 'apps/web/dist/preview missing — run `pnpm build` first');
    srv = await startStoreServer();
  });
  test.afterAll(async () => { await srv?.close(); });

  test('stream-monthly-c: the same hold/hold/fail → Can’t tell ×3 after the free edit; no external requests', async ({ page }) => {
    const external: string[] = [];
    const errors: string[] = [];
    page.context().on('request', (r: Request) => { const u = new URL(r.url()); if (!(u.protocol === 'data:' || u.protocol === 'about:' || u.hostname === '127.0.0.1')) external.push(r.url()); });
    page.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Trusted Type/i.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${srv.origin}/preview/#s=stream-monthly-c&t=2026-11-26T12:00Z&m=none`);
    await page.reload();
    const p = page.locator('#sd-preview-panel');
    await p.getByRole('button', { name: 'Check this page' }).click();
    await expect(p.getByText(`Read: ${PREVIEW_TITLE}`)).toBeVisible({ timeout: 15_000 });
    await p.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
    await p.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
    await p.getByRole('button', { name: 'Review requirements' }).click();
    await p.getByRole('button', { name: 'Confirm requirements' }).click();
    await expect(p.locator('.sd-promises')).toBeVisible();
    const before = await assertBefore(p);
    await freeEditProcessing(page);
    await expect(p.getByText('Page changed — check again').first()).toBeVisible({ timeout: 5_000 });
    await p.getByRole('button', { name: 'Check this page' }).click();
    await expect.poll(() => statuses(p), { timeout: 10_000 }).toEqual(['unknown', 'unknown', 'unknown']);
    await assertAfter(p, before);
    await p.evaluate((root) => { for (const d of root.querySelectorAll('details')) d.open = true; });
    const r = await new AxeBuilder({ page }).include('#sd-preview-panel').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(severe(r.violations)).toEqual([]);
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
});
