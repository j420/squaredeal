/**
 * F33 save → BROWSER RESTART → decrypt, with F17 (lifecycle events), F38 (ledger) and F46 (portfolio)
 * over the persisted store — real Chromium, real unpacked TEST build, real panel UI, real IndexedDB +
 * WebCrypto (AES-GCM-256, non-extractable key) under the production CSP. Synthetic fictional page.
 *
 * Persistence is DEFAULT OFF in every build (owner G4 pending). Only the TEST build honours the
 * per-page opt-in `panel.html?sdPersistRecords=1`; the release build is not changed by this spec.
 *
 * A restart here is a real one: the whole persistent browser context (browser process) is closed and
 * a new one is launched on the SAME profile directory with the SAME unpacked extension (same id).
 * This is the container-provable part of the clause; the owner's desktop-Chrome G4 run is separate
 * and NOT replaced by this spec.
 */
import { test, expect, chromium, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openFixture, prepareExtension, resolverArgs, startFixtureServer, type Env, type FixtureServer } from '../fixtures/pages/_support/env.js';
import { startSink, type Hit } from '../security/sink.js';

const FIXTURE = 'panel-honest-trial.html';
const TITLE = 'Checkout · Brightline Annual (fictional)';
/** Strings from the synthetic page and the user's reports that must never be in IndexedDB as plaintext. */
const PLAINTEXT = ['Brightline', 'Annual', '119.88', '11988', 'fictional', 'shop.sd-fixture.test', 'Renews', 'CANCEL_', 'user_report'];
const FORBIDDEN_HOST = /(sd-canary|firebase|googleapis|generativelanguage|aiplatform|recaptcha|gstatic)/;
const hostOf = (h: Hit): string => h.sni ?? (/\r\nHost: ([^\r\n:]+)/i.exec(h.bytes.toString('latin1'))?.[1] ?? `raw:${h.first.slice(0, 40)}`);

type Shared = { profile: string; ext: string; fixtures: FixtureServer; sink: Awaited<ReturnType<typeof startSink>> };
let shared: Shared;
let e: Env | null = null;

/** Launch (or relaunch) the browser on the shared profile + extension directory. */
async function launchBrowser(): Promise<Env> {
  const ctx = await chromium.launchPersistentContext(shared.profile, {
    channel: 'chromium', headless: true, acceptDownloads: true,
    args: [`--disable-extensions-except=${shared.ext}`, `--load-extension=${shared.ext}`, ...resolverArgs(shared.fixtures.port, shared.sink.port)],
  });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 10_000 });
  const id = new URL(sw.url()).host;
  const harness = await ctx.newPage();
  await harness.goto(`chrome-extension://${id}/test-pages/capture/capture-harness.html`);
  await harness.waitForFunction(() => document.title === 'capture-harness-ready');
  return { ctx, sw, id, harness, ...shared };
}
async function restart(): Promise<Env> {
  if (e) await e.ctx.close(); // the whole browser process exits
  e = await launchBrowser();
  return e;
}

test.beforeAll(async () => {
  shared = {
    sink: await startSink(), fixtures: await startFixtureServer(), ext: prepareExtension(),
    profile: mkdtempSync(join(tmpdir(), 'sd-restart-profile-')),
  };
});
test.afterAll(async () => {
  if (e) await e.ctx.close();
  await shared.sink.close(); await shared.fixtures.close();
  rmSync(shared.profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); rmSync(shared.ext, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function openPanel(env: Env, query: string, init?: string): Promise<{ panel: Page; errors: string[] }> {
  const panel = await env.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  if (init) await panel.addInitScript(init);
  await panel.goto(`chrome-extension://${env.id}/panel.html${query}`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}
/** The id of the newest fixture tab opened by openFixture() (see below). */
let currentTabId: number | null = null;
async function openFixtureTab(env: Env): Promise<void> {
  currentTabId = (await openFixture(env, FIXTURE)).tabId;
}
async function checkPage(panel: Page, first: boolean): Promise<void> {
  if (first) {
    const select = panel.getByRole('combobox', { name: 'Tab to check' });
    await panel.getByRole('button', { name: 'Refresh tab list' }).click();
    // Pick the tab by its id, never by title: a list fetched before openFixture() replaced the tab
    // still shows the closed tab under the same title until the refresh lands (race seen in full runs).
    const option = currentTabId === null ? select.locator('option', { hasText: TITLE }) : select.locator(`option[value="${currentTabId}"]`);
    await expect(option).toHaveCount(1);
    await select.selectOption({ value: (await option.getAttribute('value')) ?? '' });
  }
  await panel.getByRole('button', { name: 'Check this page', exact: true }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  if (first) {
    await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
    await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
    await panel.getByRole('button', { name: 'Review requirements' }).click();
    await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  }
  await expect(panel.locator('.sd-crash').first()).toBeVisible({ timeout: 15_000 });
}
async function saveDefault(panel: Page, n: number): Promise<void> {
  await panel.getByRole('button', { name: 'Save a record on this device' }).click();
  await panel.getByRole('button', { name: 'Save the selected fields' }).click();
  await expect(panel.getByText(new RegExp(`^Record saved \\(${n} in this session\\)\\.$`))).toBeVisible();
}

/** Raw IndexedDB dump (every value; byte arrays as latin1). */
async function rawIdb(panel: Page): Promise<{ dbs: string[]; text: string; receipts: number; events: number }> {
  return panel.evaluate(async () => {
    const dbs = (await indexedDB.databases()).map((d) => d.name ?? '');
    if (!dbs.includes('sd-private')) return { dbs, text: '', receipts: 0, events: 0 };
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('sd-private'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = async (store: string): Promise<unknown[]> => new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result as unknown[]); r.onerror = () => rej(r.error); });
    const flat = (v: unknown): string => {
      if (v instanceof ArrayBuffer) return String.fromCharCode(...new Uint8Array(v));
      if (ArrayBuffer.isView(v)) return String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
      if (v instanceof CryptoKey) return '[CryptoKey]';
      if (Array.isArray(v)) return v.map(flat).join('\n');
      if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}=${flat(x)}`).join('\n');
      return String(v);
    };
    let text = '';
    for (const s of Array.from(db.objectStoreNames)) text += `\n[${s}]\n${flat(await all(s))}`;
    const receipts = (await all('receipts')).length, events = (await all('events')).length;
    db.close();
    return { dbs, text, receipts, events };
  });
}

/**
 * Everything "My subscriptions" shows that is derived from the stored records (ledger rows, reported
 * flags, deadlines, overlaps, per-currency totals, month-by-month partition), without the clock line.
 */
async function ledgerSnapshotOnce(panel: Page): Promise<{ text: string; overlaps: number; upcoming: number; records: number }> {
  const ledger = panel.getByRole('region', { name: 'My subscriptions' });
  await expect(ledger.getByText('Loading your saved records…')).toHaveCount(0);
  const text = await ledger.evaluate((el) => {
    const c = el.cloneNode(true) as HTMLElement;
    for (const p of [...c.querySelectorAll('p')]) if ((p.textContent ?? '').startsWith('Figures as of')) p.remove();
    for (const d of [...c.querySelectorAll('details')]) d.setAttribute('open', '');
    return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
  });
  return {
    text,
    overlaps: await ledger.locator('[data-overlap="true"]').count(),
    upcoming: await ledger.locator('ol.sd-list > li').count(),
    records: await ledger.locator('.sd-ledger__record').count(),
  };
}
/**
 * The ledger re-renders after a save; a snapshot taken mid-render mixed the old text with the new
 * counts (seen in a full run). Read until two reads 300 ms apart agree, so 'before' is the settled view.
 */
async function ledgerSnapshot(panel: Page): Promise<{ text: string; overlaps: number; upcoming: number; records: number }> {
  let prev = await ledgerSnapshotOnce(panel);
  for (let i = 0; i < 30; i++) {
    await panel.waitForTimeout(300);
    const next = await ledgerSnapshotOnce(panel);
    if (JSON.stringify(next) === JSON.stringify(prev)) return next;
    prev = next;
  }
  throw new Error('ledger did not settle within 9 s');
}
/** The open record's locked snapshot + timeline + derived pills (no clock-dependent parts). */
async function recordSnapshot(panel: Page): Promise<string> {
  const rec = panel.getByRole('region', { name: 'Your record' });
  await expect(rec.getByText('Loading the saved record…')).toHaveCount(0);
  await expect(rec.getByText('Working out the reminder time…')).toHaveCount(0);
  return rec.evaluate((el) => {
    const keep = [...el.querySelectorAll('.sd-receipt__facts, .sd-receipt__pills, li.sd-receipt__entry, [data-testid="receipt-controls"]')];
    return keep.map((x) => (x.textContent ?? '').replace(/\s+/g, ' ').trim()).join(' | ');
  });
}
async function exportJson(panel: Page): Promise<unknown> {
  const rec = panel.getByRole('region', { name: 'Your record' });
  await rec.getByRole('button', { name: 'Export this record (unencrypted file)' }).click();
  await expect(rec.getByTestId('export-warning')).toContainText('This export is NOT encrypted.');
  const [dl] = await Promise.all([panel.waitForEvent('download'), rec.getByRole('button', { name: 'Download unencrypted file (.json)' }).click()]);
  expect(dl.suggestedFilename()).toBe('square-deal-record-export.json');
  return JSON.parse(readFileSync(await dl.path(), 'utf8'));
}
const utcDay = (d: Date, plusDays = 0): string => new Date(d.getTime() + plusDays * 86_400_000).toISOString().slice(0, 10);

function assertNoEgress(): void {
  const bad = shared.sink.hits.filter((h) => { const b = h.bytes.toString('latin1'); return b.includes('Brightline') || b.includes('119.88') || FORBIDDEN_HOST.test(hostOf(h)); });
  expect(bad.map((h) => `${hostOf(h)} ${h.first}`)).toEqual([]);
}

test.describe.configure({ mode: 'serial' });

let before: { ledger: Awaited<ReturnType<typeof ledgerSnapshot>>; record: string; exported: unknown } | null = null;

test('F33/F17/F38/F46 (TEST build opt-in): save two records + reports → close the browser → relaunch the same profile → decrypted, identical', async () => {
  const env = await restart();
  await openFixtureTab(env);
  const { panel, errors } = await openPanel(env, '?sdPersistRecords=1');
  await expect(panel.getByText('Records are encrypted on this device.')).toBeVisible();
  await checkPage(panel, true);
  await saveDefault(panel, 1);

  // F17: lifecycle reports on the first record (request, a charge, a confirmation; one duplicate).
  const savedAt = new Date();
  const rec = panel.getByRole('region', { name: 'Your record' });
  await rec.getByRole('button', { name: 'I requested cancellation' }).click();
  await expect(rec.getByText('You reported: you requested cancellation')).toBeVisible();
  await rec.getByLabel('Amount (US dollars)').fill('119.88');
  await rec.getByLabel('Charge date').fill(utcDay(savedAt, 0));
  await rec.getByRole('button', { name: 'I saw a charge' }).click();
  await expect(rec.getByText('Added to your record as your report.')).toBeVisible();
  await rec.getByLabel('When it happened (optional)').fill(utcDay(savedAt, 0));
  await rec.getByRole('button', { name: 'I saw a cancellation confirmation' }).click();
  await expect(rec.getByText('You reported a cancellation confirmation').first()).toBeVisible();
  await rec.getByLabel('When it happened (optional)').fill(utcDay(savedAt, 0));
  await rec.getByRole('button', { name: 'I saw a cancellation confirmation' }).click();
  await expect(rec.getByText('You already reported this. Your record is unchanged.')).toBeVisible();
  const firstId = await panel.locator('.sd-ledger__record').first().getAttribute('data-receipt-id');
  const recordBefore = await recordSnapshot(panel);
  const exportedBefore = await exportJson(panel);

  // F46: a second record of the same offer → same cancellation cutoff → an overlap.
  await checkPage(panel, false);
  await saveDefault(panel, 2);
  const ledgerBefore = await ledgerSnapshot(panel);
  expect(ledgerBefore.records).toBe(2);
  expect(ledgerBefore.overlaps).toBe(2);
  expect(ledgerBefore.text).toContain('You reported a cancellation request.');
  expect(ledgerBefore.text).toContain('You reported seeing a cancellation confirmation.');
  expect(ledgerBefore.text).toContain('Charges you recorded');
  expect(ledgerBefore.text).toContain('$119.88');

  const raw = await rawIdb(panel);
  expect(raw.receipts).toBe(2);
  expect(raw.events).toBe(3); // the duplicate confirmation was not stored twice
  for (const p of PLAINTEXT) expect(raw.text, `plaintext "${p}" in IndexedDB`).not.toContain(p);
  expect(raw.text.length).toBeGreaterThan(2000);
  expect(errors).toEqual([]);
  before = { ledger: ledgerBefore, record: recordBefore, exported: exportedBefore };
  console.log(`[observation] before restart: ${ledgerBefore.records} records, ${ledgerBefore.overlaps} overlap flags, ${raw.events} events, IndexedDB dump ${raw.text.length} chars without plaintext markers`);

  // ── Real restart: the browser process exits; a new one opens the same profile. ──
  const env2 = await restart();
  const { panel: p2, errors: e2 } = await openPanel(env2, '?sdPersistRecords=1');
  await expect(p2.getByText('Records are encrypted on this device.')).toBeVisible();
  const ledgerAfter = await ledgerSnapshot(p2);
  expect(ledgerAfter).toEqual(ledgerBefore);
  await p2.locator(`.sd-ledger__record[data-receipt-id="${firstId}"]`).getByRole('button', { name: 'Show this record' }).click();
  expect(await recordSnapshot(p2)).toBe(recordBefore);
  expect(await exportJson(p2)).toEqual(exportedBefore);
  await expect(p2.locator('.sd-ledger__unreadable')).toHaveCount(0);
  expect(e2).toEqual([]);
  assertNoEgress();
  console.log('[observation] after restart: ledger, portfolio, record timeline and export JSON equal to before');
});

test('F38/F46 delete in real Chromium: totals, deadlines and overlaps recalculate; the deletion survives a restart', async () => {
  expect(before, 'runs after the restart test (serial)').not.toBeNull();
  const env = e ?? await restart();
  const { panel, errors } = await openPanel(env, '?sdPersistRecords=1');
  const ledger = panel.getByRole('region', { name: 'My subscriptions' });
  await expect(ledger.locator('.sd-ledger__record')).toHaveCount(2, { timeout: 10_000 });
  const ids = await ledger.locator('.sd-ledger__record').evaluateAll((ls) => ls.map((l) => l.getAttribute('data-receipt-id') ?? ''));
  expect(ids).toHaveLength(2);
  // Delete the record WITHOUT reports: the overlap disappears; the reported charge total stays.
  const plain = await ledger.locator('.sd-ledger__record', { hasNotText: 'You reported' }).getAttribute('data-receipt-id');
  expect(plain).not.toBeNull();
  const row = ledger.locator(`.sd-ledger__record[data-receipt-id="${plain}"]`);
  await row.getByRole('button', { name: 'Delete this record' }).click();
  await row.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(ledger.getByText('The record was deleted from this device.')).toBeVisible();
  const after = await ledgerSnapshot(panel);
  expect(after.records).toBe(1);
  expect(after.overlaps).toBe(0);
  expect(after.upcoming).toBe(before!.ledger.upcoming - 1);
  expect(after.text).not.toContain('Within 72 hours of another deadline');
  expect(after.text).toContain('all records: $119.88');
  expect((await rawIdb(panel)).receipts).toBe(1);

  // Delete the record WITH the reported charge: the recorded total goes back to "none recorded".
  const rest = ledger.locator('.sd-ledger__record').first();
  await rest.getByRole('button', { name: 'Delete this record' }).click();
  await rest.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(ledger.getByText('No saved records yet.')).toBeVisible();
  await expect(ledger.locator('ol.sd-list > li')).toHaveCount(0);
  const raw = await rawIdb(panel);
  expect(raw.receipts).toBe(0);
  expect(raw.events).toBe(0);
  expect(errors).toEqual([]);

  const env2 = await restart();
  const { panel: p2 } = await openPanel(env2, '?sdPersistRecords=1');
  await expect(p2.getByRole('region', { name: 'My subscriptions' }).getByText('No saved records yet.')).toBeVisible();
  expect((await rawIdb(p2)).receipts).toBe(0);
});

test('F33/F38 tamper after restart: a changed ciphertext is listed as unreadable with a delete control; deleting it removes it', async () => {
  const env = e ?? await restart();
  await openFixtureTab(env);
  const { panel } = await openPanel(env, '?sdPersistRecords=1');
  await checkPage(panel, true);
  await saveDefault(panel, 1);
  await panel.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('sd-private'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = db.transaction('receipts', 'readwrite');
    const store = tx.objectStore('receipts');
    const recs = await new Promise<{ ct: Uint8Array }[]>((res) => { const r = store.getAll(); r.onsuccess = () => res(r.result as { ct: Uint8Array }[]); });
    const env0 = recs[0]!;
    const ct = new Uint8Array(env0.ct);
    ct[Math.floor(ct.length / 3)]! ^= 0x80;
    store.put({ ...env0, ct });
    await new Promise<void>((res) => { tx.oncomplete = () => res(); });
    db.close();
  });
  const env2 = await restart();
  const { panel: p2, errors } = await openPanel(env2, '?sdPersistRecords=1');
  const ledger = p2.getByRole('region', { name: 'My subscriptions' });
  await expect(ledger.getByText('One saved record could not be read, so every total below is unknown.')).toBeVisible();
  const bad = ledger.locator('.sd-ledger__unreadable');
  await expect(bad).toHaveCount(1);
  await expect(ledger.locator('.sd-ledger__record')).toHaveCount(0);
  await bad.getByRole('button', { name: 'Delete this record' }).click();
  await bad.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(ledger.getByText('No saved records yet.')).toBeVisible();
  expect((await rawIdb(p2)).receipts).toBe(0);
  expect(errors).toEqual([]);
});

test('F33 delete all (TEST build opt-in): crypto-erases every record and the key; the panel keeps working', async () => {
  const env = e ?? await restart();
  await openFixtureTab(env);
  const { panel, errors } = await openPanel(env, '?sdPersistRecords=1');
  await checkPage(panel, true);
  await saveDefault(panel, 1);
  const keyBefore = await panel.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('sd-private'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const n = await new Promise<number>((res) => { const r = db.transaction('keyRecords').objectStore('keyRecords').count(); r.onsuccess = () => res(r.result); });
    db.close();
    return n;
  });
  expect(keyBefore).toBe(1);
  // Keep a copy of the stored (encrypted) record envelopes, made under the OLD key.
  const copied = await panel.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('sd-private'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const out: Record<string, unknown[]> = {};
    for (const st of ['receipts', 'heads', 'evidence', 'events']) out[st] = await new Promise<unknown[]>((res) => { const r = db.transaction(st).objectStore(st).getAll(); r.onsuccess = () => res(r.result as unknown[]); });
    db.close();
    (globalThis as { __sdOld?: unknown }).__sdOld = out;
    return out.receipts!.length;
  });
  expect(copied).toBe(1);
  await panel.getByRole('button', { name: 'Delete all records' }).click();
  await expect(panel.getByText('Saved requirements are not affected', { exact: false })).toBeVisible();
  await panel.getByRole('button', { name: 'Delete all permanently' }).click();
  await expect(panel.getByText('All records and their encryption key were deleted from this device.')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'My subscriptions' }).getByText('No saved records yet.')).toBeVisible();
  expect((await rawIdb(panel)).receipts).toBe(0);
  // Crypto-erase: the old key is gone. Putting the old ciphertext back gives an UNREADABLE record
  // (the reopened store has a new key), never the old data.
  await panel.evaluate(async () => {
    const old = (globalThis as { __sdOld?: Record<string, unknown[]> }).__sdOld!;
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('sd-private'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = db.transaction(['receipts', 'heads', 'evidence', 'events'], 'readwrite');
    for (const [st, rows] of Object.entries(old)) for (const row of rows) tx.objectStore(st).put(row);
    await new Promise<void>((res) => { tx.oncomplete = () => res(); });
    db.close();
  });
  await panel.reload();
  const ledger = panel.getByRole('region', { name: 'My subscriptions' });
  await expect(ledger.getByText('One saved record could not be read, so every total below is unknown.')).toBeVisible({ timeout: 10_000 });
  await expect(ledger.locator('.sd-ledger__record')).toHaveCount(0);
  const bad = ledger.locator('.sd-ledger__unreadable');
  await bad.getByRole('button', { name: 'Delete this record' }).click();
  await bad.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(ledger.getByText('No saved records yet.')).toBeVisible();
  // The panel reopened a fresh encrypted store (a new key): saving works again.
  await openFixtureTab(env);
  await checkPage(panel, true);
  await saveDefault(panel, 1);
  expect((await rawIdb(panel)).receipts).toBe(1);
  expect(errors).toEqual([]);
});

test('F33 crypto/storage failure with the opt-in: ephemeral only, the panel says why, nothing written', async () => {
  const env = e ?? await restart();
  await openFixtureTab(env);
  // Remove IndexedDB from this panel page before any panel code runs (as a browser without it would).
  const { panel, errors } = await openPanel(env, '?sdPersistRecords=1', 'Object.defineProperty(globalThis, "indexedDB", { value: undefined, configurable: true });');
  await expect(panel.getByTestId('records-ephemeral-reason')).toHaveText('Encrypted on-device storage could not be used (this browser did not offer on-device storage), so records are kept in this panel’s memory only and are gone when it closes. Nothing is written to disk, encrypted or not.');
  await expect(panel.getByText('Records are encrypted on this device.')).toHaveCount(0);
  await checkPage(panel, true);
  await saveDefault(panel, 1);
  // Stored nowhere: another page of the same profile (with IndexedDB) still sees the earlier 1 record only.
  const other = await env.ctx.newPage();
  await other.goto(`chrome-extension://${env.id}/panel.html`);
  expect((await rawIdb(other)).receipts).toBe(1);
  expect(errors).toEqual([]);
});

test('F33 crypto failure in real Chromium (IndexedDB present, key generation refused): ephemeral with the reason, in-memory save works, no database or web storage written', async () => {
  const env = await restart(); // fresh browser process on the shared profile
  // Baseline taken here: remove any earlier databases so "absent" is meaningful.
  const baseline = await env.harness.evaluate(async () => {
    for (const n of ['sd-private', 'sd-profile']) await new Promise<void>((res) => { const r = indexedDB.deleteDatabase(n); r.onsuccess = () => res(); r.onerror = () => res(); r.onblocked = () => res(); });
    return (await indexedDB.databases()).map((d) => d.name ?? '');
  });
  expect(baseline).not.toContain('sd-private');
  expect(baseline).not.toContain('sd-profile');
  await openFixtureTab(env);
  const { panel, errors } = await openPanel(env, '?sdPersistRecords=1',
    'SubtleCrypto.prototype.generateKey = function () { return Promise.reject(new DOMException("refused by the test", "NotSupportedError")); };');
  await expect(panel.getByTestId('records-ephemeral-reason')).toHaveText('Encrypted on-device storage could not be used (this browser did not offer the encryption Square Deal needs), so records are kept in this panel’s memory only and are gone when it closes. Nothing is written to disk, encrypted or not.');
  await expect(panel.getByRole('region', { name: 'Saved requirements' })).toHaveCount(0);
  await checkPage(panel, true);
  await saveDefault(panel, 1);
  await expect(panel.getByRole('region', { name: 'My subscriptions' }).locator('.sd-ledger__record')).toHaveCount(1);
  const after = await panel.evaluate(async () => ({ dbs: (await indexedDB.databases()).map((d) => d.name ?? ''), local: localStorage.length, session: sessionStorage.length }));
  expect(after.dbs).not.toContain('sd-private');
  expect(after.dbs).not.toContain('sd-profile');
  expect(after.local).toBe(0);
  expect(after.session).toBe(0);
  expect(errors).toEqual([]);
});

// ── F11 saved requirements (encrypted profile store; TEST build opt-in only) ─────────────────────

async function rawProfile(panel: Page): Promise<{ dbs: string[]; text: string; revisions: number }> {
  return panel.evaluate(async () => {
    const dbs = (await indexedDB.databases()).map((d) => d.name ?? '');
    if (!dbs.includes('sd-profile')) return { dbs, text: '', revisions: 0 };
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('sd-profile'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = async (store: string): Promise<unknown[]> => new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result as unknown[]); r.onerror = () => rej(r.error); });
    const flat = (v: unknown): string => {
      if (ArrayBuffer.isView(v)) return String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
      if (v instanceof CryptoKey) return `[CryptoKey extractable=${v.extractable}]`;
      if (Array.isArray(v)) return v.map(flat).join('\n');
      if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}=${flat(x)}`).join('\n');
      return String(v);
    };
    let text = '';
    for (const s of Array.from(db.objectStoreNames)) text += `\n[${s}]\n${flat(await all(s))}`;
    const revisions = (await all('profileRevisions')).length;
    db.close();
    return { dbs, text, revisions };
  });
}
const profileCard = (panel: Page) => panel.getByRole('region', { name: 'Saved requirements' });

test('F11 (TEST build opt-in): saved requirements are encrypted, survive a browser restart, pre-fill a per-check override that leaves the saved base unchanged', async () => {
  const env = e ?? await restart();
  await openFixtureTab(env);
  const { panel, errors } = await openPanel(env, '?sdPersistRecords=1');
  await expect(profileCard(panel).getByText('None saved.')).toBeVisible();
  await expect(panel.getByText('These apply to this check only; saving them as your default is a separate step.')).toBeVisible();
  // Confirm a distinctive budget for this check, then save it explicitly as the default.
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  await select.selectOption({ label: (await select.locator('option', { hasText: TITLE }).textContent()) ?? '' });
  await panel.getByRole('button', { name: 'Check this page', exact: true }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('4321.09');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T13:37');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(panel.locator('.sd-crash').first()).toBeVisible({ timeout: 15_000 });
  expect((await rawProfile(panel)).revisions).toBe(0); // confirming never saves
  await profileCard(panel).getByRole('button', { name: 'Save these requirements as my default' }).click();
  await expect(profileCard(panel).getByText('Saved as revision 1.')).toBeVisible();
  const raw = await rawProfile(panel);
  expect(raw.revisions).toBe(1);
  for (const p of ['4321.09', '432109', '13:37', 'no_renewal_charge', 'intent_manual', 'USD']) expect(raw.text, `plaintext "${p}" in sd-profile`).not.toContain(p);
  expect(raw.text).toContain('[CryptoKey extractable=false]');
  expect(errors).toEqual([]);

  // Real restart: the saved base is decrypted on the same profile.
  const env2 = await restart();
  await openFixtureTab(env2);
  const { panel: p2, errors: e2 } = await openPanel(env2, '?sdPersistRecords=1');
  const current = profileCard(p2).getByTestId('profile-current');
  await expect(current).toHaveAttribute('data-revision', '1');
  await expect(current).toContainText('Pay at most $4,321.09 in total.');
  // Nothing is applied by itself: the form is empty until the user asks for the saved values.
  await expect(p2.getByLabel('Most you want to pay in total (US dollars, optional)')).toHaveValue('');
  // Check the page, then use the saved base as is: the decision for the saved requirements.
  const pick = p2.getByRole('combobox', { name: 'Tab to check' });
  await p2.getByRole('button', { name: 'Refresh tab list' }).click();
  await pick.selectOption({ label: (await pick.locator('option', { hasText: TITLE }).textContent()) ?? '' });
  await p2.getByRole('button', { name: 'Check this page', exact: true }).click();
  await expect(p2.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await profileCard(p2).getByRole('button', { name: 'Use my saved requirements for this check' }).click();
  await expect(p2.getByText('Filled in from your saved requirements (revision 1).', { exact: false })).toBeVisible();
  await expect(p2.getByLabel('Most you want to pay in total (US dollars, optional)')).toHaveValue('4321.09');
  await expect(p2.getByLabel('Check charges up to (UTC)')).toHaveValue('2027-12-01T13:37');
  await p2.getByRole('button', { name: 'Review requirements' }).click();
  await expect(p2.getByTestId('intent-changes')).toHaveText('No changes from your saved requirements (revision 1).');
  await p2.getByRole('button', { name: 'Confirm requirements' }).click();
  const pill = p2.locator('.sd-crash .sd-card__head .sd-pill__word').first();
  await expect(pill).toBeVisible({ timeout: 15_000 });
  const pillBase = ((await pill.textContent()) ?? '').trim();
  // Override for this check only: no budget, renewals fine. The review lists each change.
  await profileCard(p2).getByRole('button', { name: 'Use my saved requirements for this check' }).click();
  await p2.getByLabel('Most you want to pay in total (US dollars, optional)').fill('');
  await p2.getByLabel('Renewing is fine').check();
  await p2.getByRole('button', { name: 'Review requirements' }).click();
  await expect(p2.getByTestId('intent-changes').locator('li')).toHaveText(['Budget: $4,321.09 → no limit', 'Renewals: No renewal charge → Renewing is fine']);
  await p2.getByRole('button', { name: 'Confirm requirements' }).click();
  await expect(p2.getByRole('region', { name: 'Your requirements' })).toContainText('No overall budget limit.');
  await expect(pill).not.toHaveText(pillBase); // the override changed this check's decision
  console.log(`[observation] F11 override: decision pill ${pillBase} → ${((await pill.textContent()) ?? '').trim()}; saved base stays revision 1`);
  await p2.reload();
  await expect(profileCard(p2).getByTestId('profile-current')).toHaveAttribute('data-revision', '1');
  await expect(profileCard(p2).getByTestId('profile-current')).toContainText('Pay at most $4,321.09 in total.');
  expect((await rawProfile(p2)).revisions).toBe(1); // the override changed nothing saved
  expect(e2).toEqual([]);
  assertNoEgress();
});

test('F11 (TEST build opt-in): a changed ciphertext makes saved requirements unreadable (never used); delete crypto-erases them', async () => {
  const env = e ?? await restart();
  const { panel } = await openPanel(env, '?sdPersistRecords=1');
  await expect(profileCard(panel).getByTestId('profile-current')).toBeVisible();
  await panel.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('sd-profile'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = db.transaction('profileRevisions', 'readwrite');
    const st = tx.objectStore('profileRevisions');
    const recs = await new Promise<{ ct: Uint8Array }[]>((res) => { const r = st.getAll(); r.onsuccess = () => res(r.result as { ct: Uint8Array }[]); });
    const ct = new Uint8Array(recs[0]!.ct); ct[5]! ^= 0x40;
    st.put({ ...recs[0]!, ct });
    await new Promise<void>((res) => { tx.oncomplete = () => res(); });
    db.close();
  });
  await panel.reload();
  await expect(profileCard(panel).getByTestId('profile-unreadable')).toBeVisible();
  await expect(profileCard(panel).getByRole('button', { name: 'Use my saved requirements for this check' })).toHaveCount(0);
  await profileCard(panel).getByRole('button', { name: 'Delete saved requirements' }).click();
  await profileCard(panel).getByRole('button', { name: 'Delete permanently' }).click();
  await expect(profileCard(panel).getByText('Your saved requirements and their encryption key were deleted from this device.')).toBeVisible();
  await expect(profileCard(panel).getByText('None saved.')).toBeVisible();
  const raw = await rawProfile(panel);
  expect(raw.revisions).toBe(0);
  expect(raw.text).not.toContain('[profileHead]\nid=');
});

test('F11 control: without the opt-in there is no saved-requirements card and no profile database is opened', async () => {
  const env = e ?? await restart();
  const panel = await env.ctx.newPage();
  const opened: string[] = [];
  await panel.exposeFunction('__sdIdbOpen', (n: string) => { opened.push(n); });
  await panel.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) { void (globalThis as unknown as { __sdIdbOpen: (n: string) => void }).__sdIdbOpen(name); return open.call(this, name, version); };
  });
  await panel.goto(`chrome-extension://${env.id}/panel.html`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  await expect(panel.getByText('Nothing is saved in this version.')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Saved requirements' })).toHaveCount(0);
  await panel.waitForTimeout(500);
  expect(opened).toEqual([]);
});
