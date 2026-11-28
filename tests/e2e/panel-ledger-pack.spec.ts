/**
 * F38/F46 "My subscriptions" and F01/F23 "Extra tests from a reviewed pack" in the REAL panel.
 * Real Chromium, real unpacked TEST build (strict extension CSP + Trusted Types + boot.ts guard),
 * real content script, real @sd/extract rules, real pure engine, the bundled pack re-validated at
 * panel load by the shared importer, real @sd/records (in-memory store). No fakes, no model.
 * Fictional merchants and synthetic text only.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync } from 'node:fs';
import { launch, teardown, openFixture, FRAME, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

const FIXTURE = 'panel-honest-trial.html';
const TITLE = 'Checkout · Brightline Annual (fictional)';
const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}

async function checkAndConfirm(panel: Page, tabLabel: string, opts: { accessUntil?: string } = {}): Promise<void> {
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: tabLabel });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  if (opts.accessUntil) await panel.getByLabel('I need access until (UTC, optional)').fill(opts.accessUntil);
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible();
}

function assertNoEgress(): void {
  const bad = e.sink.hits.filter((h) => h.bytes.toString('latin1').includes('SDCANARY') || h.bytes.toString('latin1').includes('Brightline') || FORBIDDEN_HOST.test(hostOf(h)));
  expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
  expect(e.sink.udp.filter((u) => u.bytes.toString('latin1').includes('SDCANARY'))).toEqual([]);
}

test('fixture shop: pack tests list (0 new shown), save → My subscriptions → two-click delete; zero egress; axe clean', async () => {
  await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel();
  // Empty ledger is mounted from the start, with the in-memory wording.
  const ledger = panel.getByRole('region', { name: 'My subscriptions' });
  await expect(ledger.getByText('No saved records yet.')).toBeVisible();
  await expect(ledger.getByText('These records are kept only until the panel closes.')).toBeVisible();

  await checkAndConfirm(panel, `${TITLE} — ${SHOP}`);
  const crash = panel.locator('.sd-crash');
  await expect(crash.getByText('Conflicts with what you asked for').first()).toBeVisible();
  const pack = crash.locator('.sd-pack-tests');
  await expect(pack.getByRole('heading', { name: 'Extra tests from a pack: Bundled, not yet reviewed' })).toBeVisible();
  // The raw pack id sits behind the Details disclosure, not in the main text.
  await expect(pack.locator('details').getByText('pk_sd-fixture-shop-brightline v1.2.0')).toBeHidden();
  await pack.locator('details summary').click();
  await expect(pack.locator('details').getByText('pk_sd-fixture-shop-brightline v1.2.0')).toBeVisible();
  await expect(pack.getByText('The pack says it is a synthetic test pack written by the project’s developers with an AI coding assistant, not produced by Square Deal’s runtime AI or by a cloud model (not yet reviewed). It does not come from your page.', { exact: false })).toBeVisible();
  await expect(pack.getByText('No result from this pack is definite.', { exact: false })).toBeVisible();
  await expect(pack.getByText('in every reading of this test', { exact: false })).toHaveCount(0);
  await expect(pack.getByText('they do not change the result above', { exact: false })).toBeVisible();
  await expect(pack.locator('.sd-pack-tests__count')).toHaveText(/New conflicts the standard check did not already find: 0\./);
  await expect(pack.locator('li.sd-pack-test')).toHaveCount(3);
  await expect(panel.getByText('Bundled, not yet reviewed: a synthetic test pack that can add test cases, not facts', { exact: false }).first()).toBeVisible();
  const body = await panel.locator('body').innerText();
  expect(body).not.toMatch(/Bundled and reviewed|reviewed pack|Firebase AI Logic|proposed by a cloud model/i);
  const packText = (await pack.innerText()) + (await panel.locator('.sd-provenance .sd-lane').nth(1).innerText());
  expect(packText).toContain('written by the project’s developers with an AI coding assistant');
  expect(packText).not.toMatch(/no AI|hand-written|hand written|without AI/i);
  console.log(`[observation] pack tests: ${(await pack.innerText()).replace(/\s+/g, ' ')}`);

  // Save → the record appears in My subscriptions (same in-memory store).
  await panel.getByRole('button', { name: 'Save a record on this device' }).click();
  await panel.getByRole('button', { name: 'Save the selected fields' }).click(); // F33 preview: keep the default selection
  await expect(panel.getByRole('region', { name: 'Your record' })).toBeVisible();
  const row = ledger.locator('li[data-receipt-id]');
  await expect(row).toHaveCount(1);
  await expect(row.getByText('shop.sd-fixture.test')).toBeVisible();
  await expect(panel.getByText('Records are kept in this panel’s memory only', { exact: false })).toBeVisible();
  const rowText = await row.innerText();
  console.log(`[observation] ledger row: ${rowText.replace(/\s+/g, ' ')}`);
  for (const line of rowText.split('\n').filter((l) => /^unknown/.test(l.trim()))) expect(line).not.toMatch(/\$0\.00/);

  const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);

  // Two-click delete.
  await row.getByRole('button', { name: 'Delete this record' }).click();
  await expect(ledger.getByText('This can’t be undone.', { exact: false })).toBeVisible();
  await ledger.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(ledger.getByText('The record was deleted from this device.')).toBeVisible();
  await expect(ledger.getByText('No saved records yet.')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Your record' })).toHaveCount(0);

  await panel.waitForTimeout(1500);
  expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
  assertNoEgress();
  const unexpected = e.fixtures.requests.filter((r) => !/^shop\.sd-fixture\.test\/(panel-honest-trial\.html|fixture\.css|favicon\.ico)$/.test(r));
  expect(unexpected).toEqual([]);
  await panel.close();
});

test('demo store trial scenario (same fictional merchant): pack tests listed with the new-conflict count; axe clean', async () => {
  test.skip(!existsSync('apps/web/dist/store/index.html'), 'apps/web/dist/store missing — run `pnpm build` first');
  for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP) || p.url().startsWith(FRAME)) await p.close();
  const T = Math.floor(Date.now() / 60_000) * 60_000;
  const store = await e.ctx.newPage();
  await store.goto(`${SHOP}/store/#s=trial-annual-a&t=${utcMinute(T)}Z&m=access-clause`);
  await store.waitForSelector('[data-sd-demo-controls]');
  const { panel, errors } = await openPanel();
  await checkAndConfirm(panel, `${STORE_TITLE} — ${SHOP}`, { accessUntil: utcMinute(T + 6 * 86_400_000) });
  const pack = panel.locator('.sd-crash .sd-pack-tests');
  await expect(pack.getByRole('heading', { name: 'Extra tests from a pack: Bundled, not yet reviewed' })).toBeVisible();
  await expect(pack.getByText('in every reading of this test', { exact: false })).toHaveCount(0);
  await expect(pack.locator('.sd-pack-tests__count')).toHaveText(/New conflicts the standard check did not already find: \d+\./);
  await expect(pack.locator('li.sd-pack-test')).toHaveCount(3);
  console.log(`[observation] store pack tests: ${(await pack.innerText()).replace(/\s+/g, ' ')}`);
  const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);
  await panel.waitForTimeout(1000);
  expect(errors).toEqual([]);
  assertNoEgress();
  await panel.close();
  await store.close();
});

test('another merchant (frame.sd-fixture.test): nothing from the pack is shown', async () => {
  await openFixture(e, FIXTURE, FRAME);
  const { panel, errors } = await openPanel();
  await checkAndConfirm(panel, `${TITLE} — ${FRAME}`);
  await expect(panel.locator('.sd-crash .sd-pack-tests')).toHaveCount(0);
  await expect(panel.getByText('No public pack').first()).toBeVisible();
  await expect(panel.getByText('pk_sd-fixture-shop-brightline', { exact: false })).toHaveCount(0);
  await panel.waitForTimeout(500);
  expect(errors).toEqual([]);
  assertNoEgress();
  await panel.close();
});
