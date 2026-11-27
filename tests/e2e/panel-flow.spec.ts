/**
 * Lane A panel e2e (F19, F27, F40 + the H vertical slice's first steps). Real Chromium, real
 * unpacked TEST build (strict extension CSP + Trusted Types), real content.js injected by the real
 * orchestrator, real @sd/extract rules, real pure engine, real GuardedLocalModel (which refuses
 * before model creation here: this Chromium has no usable on-device model). No fakes.
 *
 * The panel is opened as a full tab (ADR-004 fallback) because Playwright cannot open a side panel;
 * the panel's own tab picker chooses the fictional checkout tab. The fixture page is synthetic and
 * fictional, served on shop.sd-fixture.test via --host-resolver-rules; every other hostname resolves
 * to the ground-truth egress sink.
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { launch, teardown, openFixture, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

const CANARY = 'SDCANARY-PANEL-5c2e1a';
const FIXTURE = 'panel-honest-trial.html';
const TITLE = 'Checkout · Brightline Annual (fictional)';
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
/** Hosts plain Chromium may contact on its own here (component updates etc.); never AI/Firebase. */
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;

type AxeViolation = { id: string; impact?: string | null; nodes: { target: unknown }[] };
const severe = (vs: AxeViolation[]): string[] => vs.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => JSON.stringify(n.target)).join(', ')}`);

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

async function pickTab(panel: Page, title: string): Promise<void> {
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  const option = select.locator('option', { hasText: title });
  await expect(option).toHaveCount(1);
  const text = (await option.textContent()) ?? '';
  expect(text).toBe(`${title} — http://shop.sd-fixture.test`); // origin only, never a path or query
  await select.selectOption({ label: text });
}

async function confirmIntent(panel: Page): Promise<void> {
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
}

test('capture → rules-only extraction → confirmed intent → real engine decision; page change → STALE; zero egress; axe clean', async () => {
  const { page } = await openFixture(e, `${FIXTURE}?ref=SDCANARY-QUERY`);
  const { panel, errors } = await openPanel();

  // Before any check: nothing read, no engine output, honest capability copy.
  await expect(panel.getByText('Nothing read yet', { exact: false })).toBeVisible();
  await expect(panel.getByText('Check a page and confirm what you want to see the crash test.')).toBeVisible();
  await expect(panel.getByText('0 on-device AI runs')).toBeVisible();

  await pickTab(panel, TITLE);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });

  // Provenance from the actual outcome: the guard refused (no model here) → rules only, never "on this device".
  await expect(panel.getByText('Rules only', { exact: true })).toBeVisible();
  await expect(panel.getByText('Gemini Nano on this device')).toHaveCount(0);
  await expect(panel.getByText(/run refused before the model started|runs refused before the model started/)).toBeVisible();
  // No intent confirmed yet → no engine decision shown.
  await expect(panel.getByText('Check a page and confirm what you want to see the crash test.')).toBeVisible();

  await confirmIntent(panel);
  // Real engine verdict for the honest annual trial with a $0 budget and no renewal charge wanted.
  await expect(panel.getByText('Conflicts with what you asked for').first()).toBeVisible();
  // F35 (WP4): the live "Before you pay" card — three statements, a cost, no stale notice.
  const before = panel.locator('.sd-before');
  await expect(before.locator('.sd-statements > li')).toHaveCount(3);
  await expect(before.locator('.sd-cost')).toHaveCount(1);
  await expect(before.getByRole('status')).toHaveText('');
  const decisionText = await panel.locator('.sd-crash').first().innerText();
  console.log(`[observation] engine decision card: ${decisionText.split('\n').slice(0, 4).join(' | ')}`);

  const shots = process.env.SD_PANEL_SHOTS;
  if (shots) await panel.screenshot({ path: `${shots}/panel-decision.png`, fullPage: true });

  // axe on the populated panel.
  const ax = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(severe(ax.violations as AxeViolation[])).toEqual([]);

  // Mutate the checkout (the merchant page changes the total) → the content script reports a new
  // revision → the panel marks the result STALE.
  await page.evaluate(() => { document.getElementById('total')!.textContent = 'Due today: $1.00'; });
  await expect(panel.getByText('Page changed — check again').first()).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByRole('button', { name: 'Save a record on this device' })).toBeDisabled();
  // F35 (WP4): the card itself says the page changed, and shows no statements and no cost from the old page.
  await expect(before.getByRole('status')).toHaveText('↻The page changed since this summary was made. Check the page again before paying.');
  await expect(before.locator('.sd-statements, .sd-cost, .sd-unknowns')).toHaveCount(0);
  await expect(before).not.toContainText('Today you pay');
  await expect(before).not.toContainText('Total:');
  // Its page quotes stay available as saved excerpts, each marked as from the changed page.
  const q = before.locator('.sd-quote');
  expect(await q.count()).toBeGreaterThan(0);
  await expect(before.locator('.sd-quote:not(:has(.sd-badge--stale))')).toHaveCount(0);
  if (shots) await panel.screenshot({ path: `${shots}/panel-stale.png`, fullPage: true });

  // Re-check reads the new revision and the decision is live again.
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByRole('button', { name: 'Save a record on this device' })).toBeEnabled();
  // F35 (WP4): live again — statements and cost return, the stale notice is gone.
  await expect(before.locator('.sd-statements > li')).toHaveCount(3);
  await expect(before.locator('.sd-cost')).toHaveCount(1);
  await expect(before.getByRole('status')).toHaveText('');

  await panel.waitForTimeout(1500);
  expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
  // Zero egress: nothing carrying page text reached the sink, no AI/Firebase host was contacted.
  const bad = e.sink.hits.filter((h) => h.bytes.toString('latin1').includes('SDCANARY') || h.bytes.toString('latin1').includes('Brightline') || FORBIDDEN_HOST.test(hostOf(h)));
  expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
  expect(e.sink.udp.filter((u) => u.bytes.toString('latin1').includes('SDCANARY'))).toEqual([]);
  // The merchant origin only ever saw the page load itself (the query canary is the test's own URL).
  const unexpected = e.fixtures.requests.filter((r) => !/^shop\.sd-fixture\.test\/(panel-honest-trial\.html\?ref=SDCANARY-QUERY|fixture\.css|favicon\.ico)$/.test(r));
  expect(unexpected).toEqual([]);
  expect(JSON.stringify(await panel.locator('#root').innerText())).not.toContain('SDCANARY-QUERY'); // query never captured
  test.info().annotations.push({ type: 'canary', description: CANARY });
});

test('without a chosen tab the check fails closed with a typed reason, and the record button stays unavailable', async () => {
  const { panel, errors } = await openPanel();
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText('choose the tab you want to check first', { exact: false })).toBeVisible();
  await expect(panel.getByText('Check a page and confirm what you want to see the crash test.')).toBeVisible();
  expect(errors).toEqual([]);
  await panel.close();
});
