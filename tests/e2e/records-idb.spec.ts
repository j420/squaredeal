/**
 * F33 (WP2, stretch; owner G4 still required before users get it): the panel's encrypted records
 * path in real Chromium — real unpacked TEST build, real panel UI and controller, real IndexedDB +
 * WebCrypto (AES-GCM-256, non-extractable key) under the production CSP, synthetic fictional page.
 *
 * Persistence is DEFAULT OFF in every build. The TEST build alone honours a per-page opt-in
 * (`panel.html?sdPersistRecords=1`) so this spec can drive the wired path; without it the panel
 * stays in memory only and writes no database (control case).
 *
 * Flow: save → raw IndexedDB scan (no plaintext, key non-extractable) → reload → the record is read
 * back (decrypted) → one ciphertext byte changed in IndexedDB → reload → rejected as unreadable.
 */
import { test, expect, type Page } from '@playwright/test';
import { launch, teardown, openFixture, type Env } from '../fixtures/pages/_support/env.js';

const FIXTURE = 'panel-honest-trial.html';
const TITLE = 'Checkout · Brightline Annual (fictional)';
/** Strings from the synthetic page that must never appear in IndexedDB as plaintext. */
const PLAINTEXT = ['Brightline', 'Annual', '119.88', 'fictional', 'shop.sd-fixture.test', 'Renews'];

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

async function openPanel(query: string): Promise<{ panel: Page; errors: string[] }> {
  const panel = await e.ctx.newPage();
  const errors: string[] = [];
  panel.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  panel.on('pageerror', (err) => errors.push(err.message));
  await panel.goto(`chrome-extension://${e.id}/panel.html${query}`);
  await expect(panel.getByRole('heading', { level: 1, name: 'Square Deal' })).toBeVisible();
  return { panel, errors };
}
async function checkAndSave(panel: Page): Promise<void> {
  const select = panel.getByRole('combobox', { name: 'Tab to check' });
  await panel.getByRole('button', { name: 'Refresh tab list' }).click();
  const option = select.locator('option', { hasText: TITLE });
  await expect(option).toHaveCount(1);
  await select.selectOption({ label: (await option.textContent()) ?? '' });
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await expect(panel.getByText(`Read: ${TITLE}`)).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel('Most you want to pay in total (US dollars, optional)').fill('0.00');
  await panel.getByLabel('Check charges up to (UTC)').fill('2027-12-01T00:00');
  await panel.getByRole('button', { name: 'Review requirements' }).click();
  await panel.getByRole('button', { name: 'Confirm requirements' }).click();
  await panel.getByRole('button', { name: 'Save a record on this device' }).click();
  await panel.getByRole('button', { name: 'Save the selected fields' }).click(); // F33 preview: keep the default selection
  await expect(panel.getByText(/^Record saved \(1 in this session\)\.$/)).toBeVisible();
}

/** Raw IndexedDB dump from the extension origin: every value with byte arrays as latin1 text. */
async function rawIdb(panel: Page): Promise<{ dbs: string[]; text: string; key: { extractable: boolean; type: string; alg: string } | null; receipts: number }> {
  return panel.evaluate(async () => {
    const dbs = (await indexedDB.databases()).map((d) => d.name ?? '');
    if (!dbs.includes('sd-private')) return { dbs, text: '', key: null, receipts: 0 };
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
    const keyRec = (await all('keyRecords'))[0] as { key?: CryptoKey } | undefined;
    const k = keyRec?.key;
    const receipts = (await all('receipts')).length;
    db.close();
    return { dbs, text, receipts, key: k ? { extractable: k.extractable, type: k.type, alg: (k.algorithm as { name: string }).name } : null };
  });
}

test('F33 control: without the opt-in the panel keeps records in memory only and creates no database', async () => {
  await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel('');
  await expect(panel.getByText('Records are kept in this panel’s memory only', { exact: false })).toBeVisible();
  await checkAndSave(panel);
  expect((await rawIdb(panel)).dbs).not.toContain('sd-private');
  expect(errors).toEqual([]);
  await panel.close();
});

test('F33 opt-in (TEST build only): save → no plaintext in IndexedDB → reload decrypts → a changed ciphertext is rejected', async () => {
  await openFixture(e, FIXTURE);
  const { panel, errors } = await openPanel('?sdPersistRecords=1');
  await expect(panel.getByText('Records are encrypted on this device.')).toBeVisible();
  await checkAndSave(panel);

  const raw = await rawIdb(panel);
  expect(raw.dbs).toContain('sd-private');
  expect(raw.receipts).toBe(1);
  expect(raw.key).toEqual({ extractable: false, type: 'secret', alg: 'AES-GCM' });
  for (const p of PLAINTEXT) expect(raw.text, `plaintext "${p}" in IndexedDB`).not.toContain(p);
  expect(raw.text).toContain('[receipts]'); // the dump really covered the stores
  expect(raw.text).toContain('[evidence]');
  expect(raw.text.length).toBeGreaterThan(1000); // ciphertext bytes were dumped, not just keys
  console.log(`[observation] IndexedDB dump: ${raw.text.length} chars across stores, no plaintext markers`);

  // Reload: the saved record is decrypted and listed by the ledger.
  await panel.reload();
  await expect(panel.getByText('Records are encrypted on this device.')).toBeVisible();
  const row = panel.locator('.sd-ledger__record');
  await expect(row).toHaveCount(1, { timeout: 10_000 });
  await expect(panel.locator('.sd-ledger__unreadable')).toHaveCount(0);

  // Change one byte of the stored receipt ciphertext (AES-GCM tag must reject it).
  const changed = await panel.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('sd-private'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = db.transaction('receipts', 'readwrite');
    const store = tx.objectStore('receipts');
    const recs = await new Promise<{ ct: Uint8Array }[]>((res) => { const r = store.getAll(); r.onsuccess = () => res(r.result as { ct: Uint8Array }[]); });
    const env = recs[0]!;
    const ct = new Uint8Array(env.ct);
    ct[Math.floor(ct.length / 2)]! ^= 0x01;
    store.put({ ...env, ct });
    await new Promise<void>((res) => { tx.oncomplete = () => res(); });
    db.close();
    return ct.length;
  });
  expect(changed).toBeGreaterThan(16);
  await panel.reload();
  await expect(panel.getByText('One saved record could not be read', { exact: false })).toBeVisible({ timeout: 10_000 });
  await expect(panel.locator('.sd-ledger__unreadable')).toHaveCount(1);
  await expect(row).toHaveCount(0);
  expect(errors).toEqual([]);
  await panel.close();
});
