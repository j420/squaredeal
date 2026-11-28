/**
 * F33 encrypted storage (unit level): fake-indexeddb (an in-memory IndexedDB implementation, test
 * only) + Node's real WebCrypto. The real-browser restart proof is test/browser/records-restart.spec.ts.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Evidence } from '@sd/domain';
import {
  EphemeralRecordStore, RecordsError, deriveStatus, openEncryptedStore, openRecordsWithFallback, resetDemo, type Envelope,
} from '../src/index.js';
import { RID, ev, receiptFor, usd } from './fixtures.js';

const CANARY = 'SDCANARY-RECEIPT-4c1e77';

function evidence(): Evidence {
  return {
    id: 'ev_checkout', sourceKind: 'checkout',
    scope: { merchantKey: 'fictional-streams', observedAt: '2026-11-26T10:00:00Z', language: 'en' },
    revision: 'rev_d1', normalizedText: `$9.99/month for your first 3 months, then $14.99/month. Account ${CANARY}`,
    sanitizedOrigin: 'https://store.fictional.test', captureMethod: 'fixture',
    contentDigest: `sha256:${'a'.repeat(64)}`, capturedAt: '2026-11-26T10:00:00Z', visibility: 'visible', redaction: 'none',
  };
}
const receipt = () => ({ ...receiptFor('intro'), merchantLabel: `Fictional Streams ${CANARY}` });

/** Raw access to the database, bypassing the store (what a disk inspector would see). */
async function raw(name = 'sd-private') { return openDB(name); }

/** Scan every value in every object store (recursively, binary decoded as latin1 and utf-8). */
async function scanForCanary(name: string, canary: string): Promise<{ hits: string[]; values: number }> {
  const db = await raw(name);
  const hits: string[] = [];
  let values = 0;
  const visit = (v: unknown, path: string): void => {
    values += 1;
    if (typeof v === 'string') { if (v.includes(canary)) hits.push(path); return; }
    if (v instanceof Uint8Array || v instanceof ArrayBuffer) {
      const b = v instanceof Uint8Array ? v : new Uint8Array(v);
      if (Buffer.from(b).toString('latin1').includes(canary) || Buffer.from(b).toString('utf8').includes(canary)) hits.push(path);
      return;
    }
    if (v && typeof v === 'object' && !(v instanceof CryptoKey)) for (const [k, x] of Object.entries(v)) visit(x, `${path}.${k}`);
  };
  for (const s of [...db.objectStoreNames]) for (const v of await db.getAll(s)) visit(v, s);
  db.close();
  return { hits, values };
}

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });

describe('F33 encrypted IndexedDB store', () => {
  it('round trip: save, append, close, reopen, decrypt and verify', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    expect(s.persistence).toBe('encrypted');
    await s.saveReceipt(receipt(), [evidence()]);
    const e1 = ev({ eventType: 'CONFIRMATION_OBSERVED', occurredAt: '2026-11-26T10:01:00Z' });
    const e2 = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-11-26T10:02:00Z', amount: usd(999), planLabel: 'Plus monthly' });
    expect(await s.appendEvent(e1)).toBe('appended');
    expect(await s.appendEvent(e2)).toBe('appended');
    s.close();
    const s2 = await openEncryptedStore({ db: 'sd-private' });
    const l = await s2.loadReceipt(RID);
    expect(l.receipt).toEqual(receipt());
    expect(l.events).toEqual([e1, e2]);
    expect(l.evidence).toEqual([evidence()]);
    expect(await s2.listReceiptIds()).toEqual([RID]);
    s2.close();
  });

  it('receipt records are immutable; exact duplicate events are idempotent; reused ids are rejected', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt());
    await expect(s.saveReceipt(receipt())).rejects.toMatchObject({ code: 'exists' });
    const e = ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-12-26T10:00:00Z', amount: usd(999), dedupeKey: 'stmt-7' });
    expect(await s.appendEvent(e)).toBe('appended');
    expect(await s.appendEvent(e)).toBe('duplicate');
    expect(await s.appendEvent({ ...e, id: 'evt_recaptured01', observedAt: '2026-12-27T00:00:00Z' })).toBe('duplicate');
    await expect(s.appendEvent({ ...e, amount: usd(1) })).rejects.toMatchObject({ code: 'id_conflict' });
    expect((await s.loadReceipt(RID)).events).toHaveLength(1);
    // Same dedupeKey, different content: preserved (append-only), surfaced by derivation as a conflict.
    const other = { ...e, id: 'evt_conflicting01', observedAt: '2026-12-28T00:00:00Z', amount: usd(1499) };
    expect(await s.appendEvent(other)).toBe('appended');
    const st = deriveStatus((await s.loadReceipt(RID)).events);
    expect(st.warnings).toContainEqual({ kind: 'dedupe_conflict', dedupeKey: 'stmt-7', keptId: e.id, otherIds: [other.id] });
    expect(st.flags).toContain('NEEDS_EVIDENCE');
    s.close();
  });

  it('simulated events can never enter the real store (sd-private); the demo store admits them', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt());
    const sim = ev({ eventType: 'CANCEL_EFFECTIVE_OBSERVED', occurredAt: '2027-01-01T00:00:00Z', source: 'simulated' });
    await expect(s.appendEvent(sim)).rejects.toMatchObject({ code: 'simulated_rejected' });
    expect((await s.loadReceipt(RID)).events).toEqual([]);
    s.close();
    const eph = new EphemeralRecordStore('real');
    await eph.saveReceipt(receipt());
    await expect(eph.appendEvent(sim)).rejects.toMatchObject({ code: 'simulated_rejected' });
    const demo = await openEncryptedStore({ db: 'sd-demo' });
    await demo.saveReceipt(receipt());
    expect(await demo.appendEvent(sim)).toBe('appended');
    demo.close();
  });

  it('no canary plaintext anywhere in the raw stored records (all stores, all values)', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt(), [evidence()]);
    await s.appendEvent(ev({ eventType: 'CHARGE_OBSERVED', occurredAt: '2026-12-26T10:00:00Z', amount: usd(999), planLabel: `Plus ${CANARY}`.slice(0, 120) }));
    s.close();
    const scan = await scanForCanary('sd-private', CANARY);
    expect(scan.values).toBeGreaterThan(20);
    expect(scan.hits).toEqual([]);
    // Sensitivity: the same scan does find a plaintext canary when one is present.
    const db = await raw();
    await db.put('heads', { id: 'probe', store: 'heads', envVersion: 1, iv: new Uint8Array(12), ct: new TextEncoder().encode(CANARY) });
    db.close();
    expect((await scanForCanary('sd-private', CANARY)).hits).toEqual(['heads.ct']);
    // Plaintext index fields are opaque ids only.
    const db2 = await raw();
    for (const e of await db2.getAll('events') as Envelope[]) expect(Object.keys(e).sort()).toEqual(['ct', 'envVersion', 'id', 'iv', 'rid', 'store']);
    db2.close();
  });

  it('fresh 96-bit IV per write: no two envelopes share an IV', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt(), [evidence()]);
    for (let i = 0; i < 5; i++) await s.appendEvent(ev({ eventType: 'OFFER_OBSERVED' }));
    s.close();
    const db = await raw();
    const ivs: string[] = [];
    for (const st of ['receipts', 'heads', 'events', 'evidence']) for (const e of await db.getAll(st) as Envelope[]) { expect(e.iv.length).toBe(12); ivs.push(Buffer.from(e.iv).toString('hex')); }
    db.close();
    expect(new Set(ivs).size).toBe(ivs.length);
  });

  it('wrong key is rejected', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt());
    s.close();
    const db = await raw();
    const other = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await db.put('keyRecords', { id: 'k1', key: other });
    db.close();
    const s2 = await openEncryptedStore({ db: 'sd-private' });
    await expect(s2.loadReceipt(RID)).rejects.toMatchObject({ code: 'decrypt_failed' });
    s2.close();
  });

  it('a stored key that is extractable or not AES-GCM-256 is refused (key_unavailable)', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    s.close();
    const db = await raw();
    await db.put('keyRecords', { id: 'k1', key: await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']) });
    db.close();
    await expect(openEncryptedStore({ db: 'sd-private' })).rejects.toMatchObject({ code: 'key_unavailable' });
  });

  it('modified ciphertext is rejected (single bit flip)', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt());
    s.close();
    const db = await raw();
    const env = await db.get('receipts', RID) as Envelope;
    env.ct[10] = (env.ct[10] ?? 0) ^ 1;
    await db.put('receipts', env);
    db.close();
    const s2 = await openEncryptedStore({ db: 'sd-private' });
    await expect(s2.loadReceipt(RID)).rejects.toMatchObject({ code: 'decrypt_failed' });
    s2.close();
  });

  it('AAD swap: a record moved to another id or another store is rejected', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt());
    await s.saveReceipt({ ...receipt(), receiptId: 'rcpt_secondreceipt01' });
    s.close();
    // (a) receipt A's ciphertext placed under receipt B's id
    let db = await raw();
    const a = await db.get('receipts', RID) as Envelope;
    await db.put('receipts', { ...a, id: 'rcpt_secondreceipt01' });
    db.close();
    let s2 = await openEncryptedStore({ db: 'sd-private' });
    await expect(s2.loadReceipt('rcpt_secondreceipt01')).rejects.toMatchObject({ code: 'decrypt_failed' });
    s2.close();
    // (b) receipt A's head ciphertext placed in the receipts store under the same id
    db = await raw();
    const h = await db.get('heads', RID) as Envelope;
    await db.put('receipts', { ...h, store: 'receipts' });
    db.close();
    s2 = await openEncryptedStore({ db: 'sd-private' });
    await expect(s2.loadReceipt(RID)).rejects.toMatchObject({ code: 'decrypt_failed' });
    s2.close();
  });

  it('hash chain: truncation, deletion of a middle event, stale-head rollback and cross-receipt moves are detected', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt());
    await s.saveReceipt({ ...receipt(), receiptId: 'rcpt_secondreceipt01' });
    for (let i = 0; i < 3; i++) await s.appendEvent(ev({ eventType: 'OFFER_OBSERVED' }));
    s.close();
    const snapshot = async () => { const db = await raw(); const out = { events: await db.getAll('events') as Envelope[], head: await db.get('heads', RID) as Envelope }; db.close(); return out; };
    const restore = async (x: Awaited<ReturnType<typeof snapshot>>) => { const db = await raw(); await db.clear('events'); for (const e of x.events) await db.put('events', e); await db.put('heads', x.head); db.close(); };
    const expectIntegrity = async () => { const st = await openEncryptedStore({ db: 'sd-private' }); await expect(st.loadReceipt(RID)).rejects.toMatchObject({ code: 'integrity' }); st.close(); };
    const orig = await snapshot();
    const bySeq = async () => {
      // find seq of each event by loading through a fresh store isn't possible without decrypting; use the store
      const st = await openEncryptedStore({ db: 'sd-private' }); const ok = await st.loadReceipt(RID); st.close(); return ok.events.length;
    };
    expect(await bySeq()).toBe(3);

    // Truncation: drop all events but keep the head → chain does not reach head.
    { const db = await raw(); await db.clear('events'); db.close(); }
    await expectIntegrity();
    await restore(orig);
    // Delete one event (whichever) → gap or chain break.
    { const db = await raw(); await db.delete('events', orig.events[1]!.id); db.close(); }
    await expectIntegrity();
    await restore(orig);
    // Rollback of the head to an older state (after appending one more event, put the old head back).
    { const st = await openEncryptedStore({ db: 'sd-private' }); await st.appendEvent(ev({ eventType: 'OFFER_OBSERVED' })); st.close(); }
    { const db = await raw(); await db.put('heads', orig.head); db.close(); }
    await expectIntegrity();
    await restore(orig);
    { const db = await raw(); for (const k of await db.getAllKeys('events')) if (!orig.events.some((e) => e.id === k)) await db.delete('events', k); db.close(); }
    expect(await bySeq()).toBe(3);
    // Moving an event to another receipt by rewriting the plaintext index field.
    { const db = await raw(); await db.put('events', { ...orig.events[0]!, rid: 'rcpt_secondreceipt01' }); db.close(); }
    await expectIntegrity();
    const st = await openEncryptedStore({ db: 'sd-private' });
    await expect(st.loadReceipt('rcpt_secondreceipt01')).rejects.toMatchObject({ code: 'integrity' });
    st.close();
  });

  it('documented limit (review L-1): a coordinated rollback of one receipt (old head + its old events) is NOT detected', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt());
    await s.appendEvent(ev({ eventType: 'OFFER_OBSERVED' }));
    s.close();
    let db = await raw();
    const oldHead = await db.get('heads', RID) as Envelope, oldEvents = await db.getAll('events') as Envelope[];
    db.close();
    const s2 = await openEncryptedStore({ db: 'sd-private' });
    await s2.appendEvent(ev({ eventType: 'CANCEL_REQUEST_OBSERVED', occurredAt: '2027-01-10T00:00:00Z' }));
    s2.close();
    db = await raw();
    await db.clear('events'); for (const e of oldEvents) await db.put('events', e); await db.put('heads', oldHead);
    db.close();
    const s3 = await openEncryptedStore({ db: 'sd-private' });
    expect((await s3.loadReceipt(RID)).events).toHaveLength(1); // the newer event silently disappeared
    s3.close();
  });

  it('lazy data migrations on read; unknown newer versions fail closed', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt());
    s.close();
    // A store opened with a migration table for a hypothetical v0 still reads v1 data unchanged…
    const s2 = await openEncryptedStore({ db: 'sd-private', migrations: { 0: (b) => b } });
    expect((await s2.loadReceipt(RID)).receipt.receiptId).toBe(RID);
    s2.close();
    // …and a record claiming a future data version is refused, not guessed.
    const { seal } = await import('../src/envelope.js');
    const db = await raw();
    const key = (await db.get('keyRecords', 'k1') as { key: CryptoKey }).key;
    await db.put('receipts', await seal(key, 'receipts', RID, JSON.stringify({ dv: 99, body: {} })));
    db.close();
    const s3 = await openEncryptedStore({ db: 'sd-private' });
    await expect(s3.loadReceipt(RID)).rejects.toMatchObject({ code: 'unsupported_version' });
    s3.close();
  });

  it('a v0 record is migrated lazily on read via the migration table', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt());
    s.close();
    const { seal } = await import('../src/envelope.js');
    const { sha256Hex } = await import('../src/util.js');
    const db = await raw();
    const key = (await db.get('keyRecords', 'k1') as { key: CryptoKey }).key;
    const { dataVersion: _dv, ...v0body } = receipt();
    void _dv;
    const text = JSON.stringify({ dv: 0, body: v0body });
    await db.put('receipts', await seal(key, 'receipts', RID, text));
    // keep the head consistent with the new stored bytes (as a real v0 writer would have)
    const head = { receiptId: RID, seq: -1, digest: await sha256Hex(`genesis|${RID}|${await sha256Hex(text)}`), receiptDigest: await sha256Hex(text), evidenceDigests: [] };
    await db.put('heads', await seal(key, 'heads', RID, JSON.stringify({ dv: 1, body: head })));
    db.close();
    const none = await openEncryptedStore({ db: 'sd-private' });
    await expect(none.loadReceipt(RID)).rejects.toMatchObject({ code: 'unsupported_version' });
    none.close();
    const s2 = await openEncryptedStore({ db: 'sd-private', migrations: { 0: (b) => ({ ...(b as object), dataVersion: 1 }) } });
    expect((await s2.loadReceipt(RID)).receipt).toEqual(receipt());
    s2.close();
  });

  it('deleteReceipt removes the receipt, head, events and evidence (verified in raw storage)', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt(), [evidence()]);
    await s.saveReceipt({ ...receipt(), receiptId: 'rcpt_secondreceipt01' }, [evidence()]);
    await s.appendEvent(ev({ eventType: 'OFFER_OBSERVED' }));
    await s.deleteReceipt(RID);
    await expect(s.loadReceipt(RID)).rejects.toMatchObject({ code: 'not_found' });
    expect(await s.listReceiptIds()).toEqual(['rcpt_secondreceipt01']);
    s.close();
    const db = await raw();
    for (const st of ['receipts', 'heads']) expect(await db.getKey(st, RID)).toBeUndefined();
    for (const st of ['events', 'evidence']) expect((await db.getAll(st) as Envelope[]).filter((e) => e.rid === RID)).toEqual([]);
    expect(await db.count('evidence')).toBe(1);
    db.close();
  });

  it('deleteAll crypto-erases: key and data gone; an attacker-kept ciphertext copy can no longer be decrypted', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt());
    const db0 = await raw();
    const kept = await db0.get('receipts', RID) as Envelope;
    db0.close();
    await s.deleteAll();
    const names = (await indexedDB.databases()).map((d) => d.name);
    expect(names).not.toContain('sd-private');
    const s2 = await openEncryptedStore({ db: 'sd-private' });
    expect(await s2.listReceiptIds()).toEqual([]);
    s2.close();
    const db = await raw();
    await db.put('receipts', kept);
    db.close();
    const s3 = await openEncryptedStore({ db: 'sd-private' });
    const { open } = await import('../src/envelope.js');
    const db2 = await raw();
    const newKey = (await db2.get('keyRecords', 'k1') as { key: CryptoKey }).key;
    db2.close();
    await expect(open(newKey, 'receipts', RID, kept)).rejects.toMatchObject({ code: 'decrypt_failed' });
    s3.close();
  });

  it('review M-4: deleteAll with another store open — the other view closes itself; deletion completes; closed stores refuse use', async () => {
    const a = await openEncryptedStore({ db: 'sd-private' });
    const b = await openEncryptedStore({ db: 'sd-private' });
    await a.saveReceipt(receipt());
    await a.deleteAll();
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain('sd-private');
    await expect(b.listReceiptIds()).rejects.toMatchObject({ code: 'store_closed' });
    await expect(a.loadReceipt(RID)).rejects.toMatchObject({ code: 'store_closed' });
  });

  it('review M-4: a view that does not close blocks deletion → typed delete_blocked after the timeout (no hang); key already cleared', async () => {
    const a = await openEncryptedStore({ db: 'sd-private', deleteTimeoutMs: 200 });
    await a.saveReceipt(receipt());
    const stale = await raw(); // a connection without a versionchange handler (e.g. an old build in another tab)
    const t0 = Date.now();
    await expect(a.deleteAll()).rejects.toMatchObject({ code: 'delete_blocked' });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(await stale.count('keyRecords')).toBe(0);
    expect(await stale.count('receipts')).toBe(0);
    stale.close();
  });

  it('review L-2: concurrent appends (same instance and two instances) all land on one verified chain', async () => {
    const a = await openEncryptedStore({ db: 'sd-private' });
    await a.saveReceipt(receipt());
    const mk = () => ev({ eventType: 'OFFER_OBSERVED' });
    expect(await Promise.all([mk(), mk(), mk(), mk(), mk()].map((e) => a.appendEvent(e)))).toEqual(Array(5).fill('appended'));
    const b = await openEncryptedStore({ db: 'sd-private' });
    const res = await Promise.all([mk(), mk(), mk()].map((e) => a.appendEvent(e)).concat([mk(), mk(), mk()].map((e) => b.appendEvent(e))));
    expect(res).toEqual(Array(6).fill('appended'));
    expect((await a.loadReceipt(RID)).events).toHaveLength(11);
    a.close(); b.close();
  });

  it('stress (lead flake report): 50 iterations of concurrent appends across 2 instances — never a torn read, never a forked chain', async () => {
    for (let it = 0; it < 50; it++) {
      globalThis.indexedDB = new IDBFactory();
      const a = await openEncryptedStore({ db: 'sd-private' });
      const b = await openEncryptedStore({ db: 'sd-private' });
      await a.saveReceipt(receipt());
      const mk = () => ev({ eventType: 'OFFER_OBSERVED' });
      const writes = [mk(), mk(), mk()].map((e) => a.appendEvent(e)).concat([mk(), mk(), mk()].map((e) => b.appendEvent(e)));
      // concurrent verified reads from both instances while the writes race
      const reads = [a, b, a, b].map((st) => st.loadReceipt(RID).then((l) => l.events.length));
      const [w, r] = await Promise.all([Promise.all(writes), Promise.all(reads)]);
      expect(w).toEqual(Array(6).fill('appended'));
      for (const n of r) expect(n).toBeGreaterThanOrEqual(0);
      const final = await a.loadReceipt(RID);
      expect(final.events).toHaveLength(6);
      expect(new Set(final.events.map((e) => e.id)).size).toBe(6);
      a.close(); b.close();
    }
  }, 60_000);

  it('resetDemo wipes sd-demo only', async () => {
    const p = await openEncryptedStore({ db: 'sd-private' });
    await p.saveReceipt(receipt());
    p.close();
    const d = await openEncryptedStore({ db: 'sd-demo' });
    await d.saveReceipt(receipt());
    d.close();
    await resetDemo();
    const names = (await indexedDB.databases()).map((x) => x.name);
    expect(names).toContain('sd-private');
    expect(names).not.toContain('sd-demo');
  });

  it('export is plain JSON and says so', async () => {
    const s = await openEncryptedStore({ db: 'sd-private' });
    await s.saveReceipt(receipt(), [evidence()]);
    const x = await s.exportReceipt(RID);
    expect(x.unencrypted).toBe(true);
    expect(x.warning).toMatch(/NOT encrypted/);
    expect(JSON.parse(JSON.stringify(x)).receipt.receiptId).toBe(RID);
    s.close();
  });

  it('crypto or IndexedDB unavailable → typed error and an EPHEMERAL fallback, never plaintext persistence', async () => {
    const saved = globalThis.indexedDB;
    // @ts-expect-error simulate a context without IndexedDB
    delete globalThis.indexedDB;
    try {
      await expect(openEncryptedStore({ db: 'sd-private' })).rejects.toBeInstanceOf(RecordsError);
      const { store, error } = await openRecordsWithFallback({ db: 'sd-private' });
      expect(error?.code).toBe('idb_unavailable');
      expect(store.persistence).toBe('ephemeral');
      await store.saveReceipt(receipt());
      expect((await store.loadReceipt(RID)).receipt.receiptId).toBe(RID);
    } finally { globalThis.indexedDB = saved; }
    // Crypto failure: a subtle that refuses to generate keys.
    const realSubtle = Object.getOwnPropertyDescriptor(globalThis.crypto, 'subtle');
    const fake = Object.create(crypto.subtle) as SubtleCrypto;
    Object.defineProperty(fake, 'generateKey', { value: () => Promise.reject(new DOMException('no', 'NotSupportedError')) });
    Object.defineProperty(globalThis.crypto, 'subtle', { value: fake, configurable: true });
    try {
      const { store, error } = await openRecordsWithFallback({ db: 'sd-private' });
      expect(error?.code).toBe('crypto_unavailable');
      expect(store.persistence).toBe('ephemeral');
      // The key is probed before IndexedDB is touched: no database (not even an empty schema) is left.
      expect((await indexedDB.databases()).map((d) => d.name)).not.toContain('sd-private');
    } finally { if (realSubtle) Object.defineProperty(globalThis.crypto, 'subtle', realSubtle); }
  });
});
