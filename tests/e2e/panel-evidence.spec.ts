/**
 * WP4 real-browser evidence for F11 (private consumer twin, H manual scope) in the REAL extension
 * panel: real Chromium, real unpacked TEST build (strict extension CSP + Trusted Types), real content
 * script capture of lane D's built fictional store, real @sd/extract rules (no on-device model in this
 * Chromium; the guard refuses before model creation), real IntentForm, real pure engine. No fakes.
 *
 * What is proved here, on ONE captured page (no re-check between profiles):
 *  - intent A (budget $0, no renewal charge) → "Conflicts"; "Change requirements" → intent B
 *    (renewing is fine, no budget) → a different pill;
 *  - after a reload the panel has no intent and a fresh form (only the suggested date);
 *  - the panel never calls Storage.setItem (local or session) or indexedDB.open, has no chrome.storage
 *    (no "storage" permission), and leaves no IndexedDB database or web-storage key behind.
 */
import { test, expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { launch, teardown, SHOP, type Env } from '../fixtures/pages/_support/env.js';
import type { Hit } from '../security/sink.js';

const TITLE = 'Fictional demo store — Square Deal test checkout';
const T = Math.floor(Date.now() / 60_000) * 60_000;
const utcMinute = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
const HORIZON = utcMinute(T + 395 * 86_400_000);

type Counts = { setItem: string[]; idbOpen: string[] };
declare global { var __sdWrites: Counts; }

const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;

let e: Env;
/** Hosts the browser contacted on its own right after launch, before any panel or page (differential baseline). */
let launchHosts = new Set<string>();
test.beforeAll(async () => {
  if (!existsSync('apps/web/dist/store/index.html')) throw new Error('apps/web/dist/store missing — run `pnpm build` first');
  e = await launch();
  await new Promise((r) => setTimeout(r, 3000));
  launchHosts = new Set(e.sink.hits.map(hostOf));
});
test.afterAll(async () => { await teardown(e); });

/** Counts every web-storage write and IndexedDB open on the panel page, from before any panel script runs. */
async function spyStorage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const c: Counts = { setItem: [], idbOpen: [] };
    globalThis.__sdWrites = c;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) { c.setItem.push(k); return setItem.call(this, k, v); };
    if (typeof IDBFactory !== 'undefined') {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) { c.idbOpen.push(name); return open.call(this, name, version); };
    }
  });
}
async function persisted(page: Page): Promise<{ writes: Counts; local: number; session: number; idb: string[]; chromeStorage: boolean }> {
  return page.evaluate(async () => ({
    writes: globalThis.__sdWrites,
    local: localStorage.length,
    session: sessionStorage.length,
    idb: (await indexedDB.databases()).map((d) => d.name ?? ''),
    chromeStorage: typeof (globalThis as { chrome?: { storage?: unknown } }).chrome?.storage !== 'undefined',
  }));
}
const crashPill = (panel: Page) => panel.locator('.sd-crash .sd-card__head .sd-pill__word').first();

async function openPanel(): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await spyStorage(panel);
  await panel.goto(`chrome-extension://${e.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}
async function checkStore(panel: Page): Promise<void> {
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await panel.getByRole('combobox', { name: 'Tab to check' }).selectOption({ label: `${TITLE} — ${SHOP}` });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
}

test.describe('F11 profile change in the real extension panel (WP4)', () => {
  test('F11: on one captured page, intent A → "Conflicts", intent B (renewing OK, no budget) → a different pill; reload → nothing carried over (fresh suggested date only); zero storage writes', async () => {
    for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP)) await p.close();
    const store = await e.ctx.newPage();
    await store.goto(`${SHOP}/store/#s=trial-annual-a&t=${utcMinute(T)}Z&m=none`);
    await store.waitForSelector('[data-sd-demo-controls]');

    const { panel, errors } = await openPanel();
    await checkStore(panel);

    // Intent A.
    await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
    await panel.getByLabel('Check charges up to (UTC)').fill(HORIZON);
    await panel.getByRole('button', { name: 'Review requirements' }).click();
    await panel.getByRole('button', { name: 'Confirm requirements' }).click();
    await expect(crashPill(panel)).toHaveText('Conflicts');
    const readLine = await panel.getByText(`Read: ${TITLE}`).textContent();

    // Intent B through the real IntentForm, same capture (no "Check this page" in between).
    await panel.getByRole('button', { name: 'Change requirements' }).click();
    await expect(panel.getByLabel('Most you want to pay in total (US dollars, optional)')).toHaveValue('');
    await panel.getByLabel('Check charges up to (UTC)').fill(HORIZON);
    await panel.getByLabel('Renewing is fine').check();
    await panel.getByRole('button', { name: 'Review requirements' }).click();
    await expect(panel.getByRole('region', { name: 'Review your requirements' })).toContainText('No overall budget limit.');
    await panel.getByRole('button', { name: 'Confirm requirements' }).click();
    await expect(panel.getByRole('region', { name: 'Your requirements' })).toContainText('No overall budget limit.');
    await expect(crashPill(panel)).not.toHaveText('Conflicts');
    const pillB = (await crashPill(panel).textContent())?.trim() ?? '';
    console.log(`[observation] F11 real panel: intent A pill=Conflicts; intent B pill="${pillB}" headline="${(await panel.locator('.sd-crash .sd-headline').first().textContent())?.trim()}"`);
    // The store's trial-annual-a terms are complete for this profile: renewal $119.88/year is fine, no budget.
    expect(pillB).toBe('Matches');
    await expect(panel.locator('.sd-crash .sd-headline').first()).toHaveText('Matches what you asked for — within what we could check');
    await expect(panel.getByText(`Read: ${TITLE}`)).toHaveText(readLine ?? '');

    const before = await persisted(panel);
    expect(before.writes).toEqual({ setItem: [], idbOpen: [] });

    // Reload: nothing about either profile survives.
    await panel.reload();
    await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
    await expect(panel.getByLabel('Most you want to pay in total (US dollars, optional)')).toHaveValue('');
    // Nothing carried over: not the HORIZON entered before the reload, only the fresh one-year
    // suggestion from the panel's real clock (flagged as a suggestion).
    const h = await panel.getByLabel('Check charges up to (UTC)').inputValue();
    expect(h).not.toBe(HORIZON);
    expect(h).toMatch(new RegExp(`^${new Date().getUTCFullYear() + 1}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$`));
    await expect(panel.getByText(/Suggested: one year from now\./)).toBeVisible();
    await expect(panel.getByLabel('I need access until (UTC, optional)')).toHaveValue('');
    await expect(panel.getByLabel('No renewal charge')).toBeChecked();
    await expect(panel.getByRole('button', { name: 'Change requirements' })).toHaveCount(0);
    await expect(panel.locator('.sd-crash')).toHaveCount(0);
    await checkStore(panel);
    await expect(panel.locator('.sd-crash')).toHaveCount(0);
    await expect(panel.getByText('Check a page and confirm what you want to see the crash test.')).toBeVisible();

    const after = await persisted(panel);
    console.log(`[observation] F11 storage after reload: ${JSON.stringify(after)}`);
    expect(after).toEqual({ writes: { setItem: [], idbOpen: [] }, local: 0, session: 0, idb: [], chromeStorage: false });
    expect(errors).toEqual([]);
    await panel.close();
    await store.close();
  });
});

test.describe('F11 no profile is uploaded (real panel, ground-truth egress sink)', () => {
  // Distinctive synthetic requirement values (canaries): a budget and an odd horizon/access minute.
  const BUDGET = '4321.09';
  const H = new Date(T + 401 * 86_400_000); H.setUTCHours(13, 37, 0, 0);
  const ACCESS = new Date(T + 203 * 86_400_000); ACCESS.setUTCHours(5, 29, 0, 0);
  const CANARIES = [BUDGET, '432109', '4,321.09', utcMinute(H.getTime()), utcMinute(ACCESS.getTime()), String(H.getTime() / 1000), String(ACCESS.getTime() / 1000)];

  test('F11: confirmed requirements (A, then B, then again after a reload) never leave the browser: no canary in any connection, no AI/Firebase host, no host beyond the launch baseline', async () => {
    for (const p of e.ctx.pages()) if (p.url().startsWith(SHOP)) await p.close();
    const store = await e.ctx.newPage();
    await store.goto(`${SHOP}/store/#s=trial-annual-a&t=${utcMinute(T)}Z&m=none`);
    await store.waitForSelector('[data-sd-demo-controls]');
    const { panel, errors } = await openPanel();
    const confirmCanary = async (renewOk: boolean): Promise<void> => {
      await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill(renewOk ? '' : BUDGET);
      await panel.getByLabel('Check charges up to (UTC)').fill(utcMinute(H.getTime()));
      await panel.getByLabel('I need access until (UTC, optional)').fill(utcMinute(ACCESS.getTime()));
      if (renewOk) await panel.getByLabel('Renewing is fine').check();
      await panel.getByRole('button', { name: 'Review requirements' }).click();
      await panel.getByRole('button', { name: 'Confirm requirements' }).click();
      await expect(panel.getByRole('region', { name: 'Your requirements' })).toBeVisible();
    };
    await checkStore(panel);
    await confirmCanary(false);
    await expect(panel.getByRole('region', { name: 'Your requirements' })).toContainText('$4,321.09');
    await panel.getByRole('button', { name: 'Change requirements' }).click();
    await confirmCanary(true);
    await panel.reload();
    await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
    await checkStore(panel);
    await confirmCanary(false);
    await expect(panel.locator('.sd-crash').first()).toBeVisible();
    await panel.waitForTimeout(1500); // let any (forbidden) late request reach the sink

    const bad = e.sink.hits.filter((h) => {
      const b = h.bytes.toString('latin1');
      return CANARIES.some((c) => b.includes(c)) || FORBIDDEN_HOST.test(hostOf(h)) || !launchHosts.has(hostOf(h));
    }).map((h) => `${hostOf(h)} ${h.first}`);
    const udp = e.sink.udp.filter((u) => CANARIES.some((c) => u.bytes.toString('latin1').includes(c))).map((u) => `udp ${u.from}`);
    console.log(`[observation] F11 egress: ${e.sink.hits.length} sink connection(s) in total, launch-baseline hosts: ${[...launchHosts].join(', ') || '(none)'}`);
    expect([...bad, ...udp]).toEqual([]);
    expect(errors).toEqual([]);
    await panel.close();
    await store.close();
  });
});
