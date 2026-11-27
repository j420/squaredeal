/**
 * F26 Offline Intelligence (CI part): the network is disconnected AFTER the panel and the page have
 * loaded, and the page is re-checked. Real Chromium, the real test-build extension (strict CSP), the
 * real content script, real @sd/extract RULES path (no on-device model in this Chromium: the guard
 * refuses before model creation), real pure engine, the bundled pack re-validated at panel load.
 *
 * Offline = BrowserContext.setOffline(true) (Chromium network emulation on every page of the
 * context, extension pages included). Capture and panel messaging are browser IPC, not network.
 *
 * Egress oracle (same differential rule as panel-ledger-pack.spec.ts / egress.spec.ts): the
 * ground-truth TCP+UDP sink every non-fixture hostname resolves to. No hit may carry page text or a
 * canary, contact an AI/cloud host, or come from a host the browser had not already contacted on
 * its own before any panel or page was opened (measured at launch, not hand-written).
 *
 * NOT covered here: offline on REAL Gemini Nano (G0b, owner device) — NOT RUN.
 */
import { test, expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { launch, teardown, openFixture, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';
import { addUtcMonths, collect, utcMinute } from './store-pipeline/observe.js';

const STORE_TITLE = 'Fictional demo store — Square Deal test checkout';
const FIXTURE_TITLE = 'Checkout · Brightline Annual (fictional)';
const T = Math.floor(Date.now() / 60_000) * 60_000;
const HORIZON = addUtcMonths(T, 13);
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
/** Synthetic page text that must never leave: store and fixture strings, figures and canaries. */
const PAGE_TEXT = ['SDCANARY', 'Brightline', '119.88', 'Fictional demo store', 'renews automatically'];
/**
 * F26: the bundled fixture pack's scope is observedAt 2026-11-20T00:00:00Z, validTo 2027-11-20T00:00:00Z.
 * Expected age = whole UTC days since then by this machine's clock (either side of a midnight
 * crossed during the run), exactly as packAge words it.
 */
const BUILT_MS = Date.parse('2026-11-20T00:00:00Z');
const AGE_DAYS = [0, 1].map((k) => Math.floor((Date.now() - BUILT_MS) / 86_400_000) + k);
const ageWords = (d: number): string => (d === 0 ? 'less than a day' : `${d} day${d === 1 ? '' : 's'}`);
const PACK_AGE = new RegExp(`Built (${AGE_DAYS.map(ageWords).join('|')}) ago \\(2026-11-20\\); valid until 2027-11-20\\.`);

let e: Env;
/** Hosts the browser contacted on its own right after launch, before any panel or page (differential baseline). */
let launchHosts = new Set<string>();
test.beforeAll(async () => {
  if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
  e = await launch();
  await new Promise((r) => setTimeout(r, 3000));
  launchHosts = new Set(e.sink.hits.map(hostOf));
  console.log(`[baseline] hosts contacted after launch, before any page: ${[...launchHosts].join(', ') || '(none)'}`);
});
test.afterAll(async () => { await e.ctx.setOffline(false); await teardown(e); });

function leaks(): string[] {
  const tcp = e.sink.hits.filter((h) => {
    const b = h.bytes.toString('latin1');
    return PAGE_TEXT.some((s) => b.includes(s)) || FORBIDDEN_HOST.test(hostOf(h)) || !launchHosts.has(hostOf(h));
  }).map((h) => `${hostOf(h)} ${h.first}`);
  const udp = e.sink.udp.filter((u) => PAGE_TEXT.some((s) => u.bytes.toString('latin1').includes(s))).map((u) => `udp ${u.from}`);
  return [...tcp, ...udp];
}

async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}

async function pick(panel: Page, label: string): Promise<void> {
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label });
}

async function confirmIntent(panel: Page): Promise<void> {
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill(utcMinute(HORIZON));
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible();
}

type Outcome = { crash: string; exit: string; latestAt: string | null; capture: string; provenance: string; before: string[]; panelText: string };
async function outcome(panel: Page): Promise<Outcome> {
  const o = await collect(panel);
  return { crash: `${o.crash.pill} — ${o.crash.headline}`, exit: `${o.exit.pill} — ${o.exit.headline}`, latestAt: o.exit.latestAt, capture: o.capture, provenance: o.provenance, before: o.before.statements, panelText: o.panelText };
}
/** Re-check the current page and wait for a fresh (non-stale) engine result. */
async function recheck(panel: Page): Promise<void> {
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
  await expect(panel.locator('.sd-crash').first()).toBeVisible();
  await expect.poll(async () => (await collect(panel)).capture, { timeout: 15_000 }).toMatch(/^Read: /);
  await panel.waitForTimeout(300);
}

test('store trial A: check online, disconnect, mutate (same-meaning paraphrase) and re-check → same outcome, rules only, zero egress', async () => {
  const store = await e.ctx.newPage();
  await store.goto(`${SHOP}/store/#s=trial-annual-a&t=${utcMinute(T)}Z&m=none`);
  await store.waitForSelector('[data-sd-demo-controls]');
  const { panel, errors } = await openPanel();
  await pick(panel, `${STORE_TITLE} — ${SHOP}`);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
  await confirmIntent(panel);
  const online = await outcome(panel);
  console.log(`[observation] online: ${JSON.stringify({ ...online, panelText: undefined })}`);
  expect(online.crash).toBe('Conflicts — Conflicts with what you asked for');
  expect(online.latestAt).not.toBeNull();

  await e.ctx.setOffline(true);
  expect(await panel.evaluate(() => navigator.onLine)).toBe(false);
  expect(await store.evaluate(() => navigator.onLine)).toBe(false);
  // Proof the disconnect is real for the page: a same-origin request now fails.
  expect(await store.evaluate(async () => { try { await fetch('/store/', { cache: 'no-store' }); return 'resolved'; } catch { return 'failed'; } })).toBe('failed');

  // Mutate trial A on the page (hash-driven, no network): the same-meaning paraphrase of its terms.
  await store.evaluate((h) => { location.hash = h; }, `s=trial-annual-a&t=${utcMinute(T)}Z&m=paraphrase`);
  await expect.poll(async () => (await collect(panel)).capture, { timeout: 15_000 }).not.toMatch(/^Read: /); // panel notices the change (stale)
  await recheck(panel);
  const offline = await outcome(panel);
  console.log(`[observation] offline after paraphrase: ${JSON.stringify({ ...offline, panelText: undefined })}`);
  expect(offline.capture).toBe(`Read: ${STORE_TITLE}`);
  // The re-check really read the mutated page: the quoted page text behind the result changed.
  expect(offline.panelText).not.toBe(online.panelText);
  expect(offline.crash).toBe(online.crash);
  expect(offline.exit).toBe(online.exit);
  expect(offline.latestAt).toBe(online.latestAt);
  // "Before you pay": same statements; only the window's start (= panel now, the re-check time) may move.
  const fromNow = (xs: string[]): string[] => xs.map((x) => x.replace(/any time from .+? UTC up to/, 'any time from <now> up to'));
  expect(fromNow(offline.before)).toEqual(fromNow(online.before));
  expect(offline.before).toHaveLength(3);
  expect(offline.provenance).toContain('Rules only');
  expect(offline.provenance).toContain('Read on this device by fixed rules — no AI was used.');
  expect(offline.provenance).not.toContain('Gemini Nano on this device');

  await panel.waitForTimeout(1500);
  expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
  expect(leaks()).toEqual([]);
  await e.ctx.setOffline(false);
  await panel.close(); await store.close();
});

test('fixture shop: re-check after disconnect keeps the outcome and shows the bundled pack version and age, rules only, zero egress', async () => {
  await openFixture(e, 'panel-honest-trial.html');
  const { panel, errors } = await openPanel();
  await pick(panel, `${FIXTURE_TITLE} — ${SHOP}`);
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(/^Read: /).first()).toBeVisible({ timeout: 15_000 });
  await confirmIntent(panel);
  const online = await outcome(panel);
  const packLane = panel.locator('.sd-provenance .sd-lane').nth(1);
  await expect(packLane).toContainText('pk_sd-fixture-shop-brightline v1.2.0');
  const onlineLaneText = (await packLane.innerText()).replace(/\s+/g, ' ');
  await expect(packLane.getByText(PACK_AGE)).toBeVisible();

  await e.ctx.setOffline(true);
  expect(await panel.evaluate(() => navigator.onLine)).toBe(false);
  await recheck(panel);
  const offline = await outcome(panel);
  console.log(`[observation] fixture offline: ${JSON.stringify({ ...offline, panelText: undefined })}`);
  expect(offline.crash).toBe(online.crash);
  expect(offline.exit).toBe(online.exit);
  expect(offline.latestAt).toBe(online.latestAt);
  expect(offline.provenance).toContain('Rules only');
  await expect(packLane).toContainText('pk_sd-fixture-shop-brightline v1.2.0');
  await expect(packLane).toContainText('Fingerprint');
  const laneText = (await packLane.innerText()).replace(/\s+/g, ' ');
  console.log(`[observation] pack lane offline: ${laneText}`);
  // F26 pack age, from the validated pack's scope.observedAt/validTo aged by the panel clock (packAge).
  // The same text must be visible online and after the disconnect.
  expect(laneText).toMatch(PACK_AGE);
  expect(onlineLaneText.match(PACK_AGE)?.[0]).toBeDefined();
  expect(laneText.match(PACK_AGE)?.[0]).toBe(onlineLaneText.match(PACK_AGE)?.[0]);
  await expect(packLane.getByText(PACK_AGE)).toBeVisible();
  expect(laneText).not.toMatch(/Built -\d|out of date|age is unknown/);

  await panel.waitForTimeout(1500);
  expect(errors, 'zero console errors under the strict CSP + Trusted Types').toEqual([]);
  expect(leaks()).toEqual([]);
  await e.ctx.setOffline(false);
  await panel.close();
});
