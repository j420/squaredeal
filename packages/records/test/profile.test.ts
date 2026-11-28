/**
 * F11 saved requirements: encrypted revision history with delete/reset (fake-indexeddb + real
 * WebCrypto from Node). Synthetic intents only.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { money } from '@sd/domain';
import { PROFILE_DB, RecordsError, openProfileStore, resetProfileStorage } from '../src/index.js';
import { intentOf } from './fixtures.js';

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
const T1 = '2026-11-27T10:00:00Z', T2 = '2026-11-27T11:00:00Z';
const A = intentOf({ id: 'intent_manual', revision: 'r1', maxTotal: money('USD', 432109n) });
const B = intentOf({ id: 'intent_manual', revision: 'r2', recurrencePolicy: 'no_renewal_charge' });

async function raw(): Promise<{ text: string; revs: { id: string; ct: Uint8Array }[] }> {
  const db = await openDB(PROFILE_DB);
  const revs = await db.getAll('profileRevisions') as { id: string; ct: Uint8Array }[];
  const head = await db.getAll('profileHead');
  db.close();
  const flat = (v: unknown): string => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v && typeof v === 'object' ? Object.values(v).map(flat).join('|') : String(v));
  return { text: flat([...revs, ...head]), revs };
}

describe('F11 encrypted profile store', () => {
  it('saves revisions, reopens (close/reopen) to the same history, and stores no plaintext', async () => {
    const s = await openProfileStore();
    expect(await s.history()).toEqual({ state: 'ok', revisions: [], current: null });
    expect((await s.saveRevision(A, T1)).n).toBe(1);
    expect((await s.saveRevision(B, T2)).n).toBe(2);
    s.close();
    const again = await openProfileStore();
    const h = await again.history();
    expect(h).toEqual({ state: 'ok', revisions: [{ n: 1, savedAt: T1, intent: A }, { n: 2, savedAt: T2, intent: B }], current: { n: 2, savedAt: T2, intent: B } });
    const r = await raw();
    for (const p of ['432109', 'intent_manual', 'no_renewal_charge', 'USD', 'recurring_ok']) expect(r.text).not.toContain(p);
    again.close();
  });

  it('refuses an invalid intent (schema) and an unconfirmed one', async () => {
    const s = await openProfileStore();
    await expect(s.saveRevision({ ...A, explicitlyConfirmed: false } as never, T1)).rejects.toMatchObject({ code: 'schema' });
    await expect(s.saveRevision({ ...A, maxTotal: { currency: 'USD', minor: '-1' } } as never, T1)).rejects.toBeInstanceOf(RecordsError);
    expect(await s.history()).toEqual({ state: 'ok', revisions: [], current: null });
  });

  it('a changed ciphertext makes the whole history unreadable (never guessed) and blocks appends', async () => {
    const s = await openProfileStore();
    await s.saveRevision(A, T1);
    await s.saveRevision(B, T2);
    s.close();
    const db = await openDB(PROFILE_DB);
    const rec = await db.get('profileRevisions', 'rev_000001') as { ct: Uint8Array };
    const ct = new Uint8Array(rec.ct); ct[3]! ^= 0x01;
    await db.put('profileRevisions', { ...rec, ct });
    db.close();
    const t = await openProfileStore();
    expect(await t.history()).toEqual({ state: 'unreadable', storedRevisions: 2 });
    await expect(t.saveRevision(A, T1)).rejects.toBeInstanceOf(RecordsError);
    t.close();
  });

  it('a dropped revision (truncation) or swapped ids are detected', async () => {
    const s = await openProfileStore();
    await s.saveRevision(A, T1);
    await s.saveRevision(B, T2);
    s.close();
    const db = await openDB(PROFILE_DB);
    await db.delete('profileRevisions', 'rev_000002');
    db.close();
    const t = await openProfileStore();
    expect((await t.history()).state).toBe('unreadable');
    t.close();
    // Swap: move rev 1's ciphertext under id rev 2 (AAD binds the id).
    globalThis.indexedDB = new IDBFactory();
    const u = await openProfileStore();
    await u.saveRevision(A, T1); await u.saveRevision(B, T2); u.close();
    const db2 = await openDB(PROFILE_DB);
    const r1 = await db2.get('profileRevisions', 'rev_000001') as { id: string };
    await db2.put('profileRevisions', { ...r1, id: 'rev_000002' });
    db2.close();
    const v = await openProfileStore();
    expect((await v.history()).state).toBe('unreadable');
    v.close();
  });

  it('reset crypto-erases: data and key gone, database deleted, the store is closed; a new store starts empty', async () => {
    const s = await openProfileStore();
    await s.saveRevision(A, T1);
    await s.reset();
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(PROFILE_DB);
    await expect(s.history()).rejects.toMatchObject({ code: 'store_closed' });
    const t = await openProfileStore();
    expect(await t.history()).toEqual({ state: 'ok', revisions: [], current: null });
    t.close();
  });

  it('reset also clears an unreadable history', async () => {
    const s = await openProfileStore();
    await s.saveRevision(A, T1);
    s.close();
    const db = await openDB(PROFILE_DB);
    await db.clear('profileHead');
    db.close();
    const t = await openProfileStore();
    expect((await t.history()).state).toBe('unreadable');
    await t.reset();
    const u = await openProfileStore();
    expect((await u.history()).state).toBe('ok');
    u.close();
  });

  it('crypto failure creates no profile database at all', async () => {
    const realSubtle = Object.getOwnPropertyDescriptor(globalThis.crypto, 'subtle');
    const fake = Object.create(crypto.subtle) as SubtleCrypto;
    Object.defineProperty(fake, 'generateKey', { value: () => Promise.reject(new DOMException('no', 'NotSupportedError')) });
    Object.defineProperty(globalThis.crypto, 'subtle', { value: fake, configurable: true });
    try {
      await expect(openProfileStore()).rejects.toMatchObject({ code: 'crypto_unavailable' });
      expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(PROFILE_DB);
    } finally {
      // `subtle` is normally an inherited getter: drop the own override, or restore an own one.
      if (realSubtle) Object.defineProperty(globalThis.crypto, 'subtle', realSubtle); else delete (globalThis.crypto as { subtle?: unknown }).subtle;
    }
  });

  it('keyless reset: an unusable stored key blocks opening; resetProfileStorage deletes everything without the key', async () => {
    const s = await openProfileStore();
    await s.saveRevision(A, T1);
    s.close();
    const db = await openDB(PROFILE_DB);
    await db.put('keyRecords', { id: 'k1', key: 'not-a-key' });
    db.close();
    await expect(openProfileStore()).rejects.toMatchObject({ code: 'key_unavailable' });
    await resetProfileStorage();
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(PROFILE_DB);
    const t = await openProfileStore();
    expect(await t.history()).toEqual({ state: 'ok', revisions: [], current: null });
    t.close();
    await resetProfileStorage(); // also fine when it is open elsewhere-free and empty
  });
});
