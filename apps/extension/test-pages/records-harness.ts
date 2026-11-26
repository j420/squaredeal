/**
 * TEST BUILD ONLY — real-browser proof for G4 / F33 (records). Runs inside the real extension page
 * under the production CSP, against the real IndexedDB + WebCrypto of Chrome. Fictional synthetic
 * data only. Driven by packages/records/test/browser/records-restart.spec.ts (or by hand via the
 * buttons). Every check reports what actually happened; nothing is assumed.
 */
import '../src/panel/boot.js';
import { calendarMonths, money, type EvidenceRef, type Fact, type Offer, type ReceiptEvent } from '@sd/domain';
import { evaluate } from '@sd/engine';
import {
  RecordsError, canonicalJson, createReceiptRecord, deriveStatus, open as openEnvelope, openEncryptedStore,
  sha256Hex, type Envelope, type ReceiptRecord,
} from '@sd/records';

const DB = 'sd-private' as const;
const RID = 'rcpt_harnesssynthetic01';
const CANARY = 'SDCANARY-RECORDS-HARNESS-91b2';
const PURCHASE = '2026-11-26T10:00:00Z';

const ref = (quote: string): EvidenceRef => ({ evidenceId: 'ev_checkout', quote });
const obs = <T>(value: T, quote: string): Fact<T> => ({ kind: 'observed', value, refs: [ref(quote)] });
const na = <T>(quote: string): Fact<T> => ({ kind: 'not_applicable', refs: [ref(quote)] });
const usd = (minor: number) => money('USD', BigInt(minor));

/** Deterministic synthetic receipt (fictional merchant), backed by a real engine decision. */
function syntheticReceipt(): ReceiptRecord {
  const q = '$9.99/month for your first 3 months, then $14.99/month';
  const offer: Offer = {
    id: 'offer_h', revision: 'rev_h1', scope: { merchantKey: 'fictional-streams', planId: 'plus_monthly', observedAt: PURCHASE, language: 'en', zone: obs('UTC', 'All times are in UTC') },
    options: [{
      id: 'plus_monthly', label: 'Plus monthly', quantity: obs(1, 'one membership'), dueNow: obs(usd(999), q),
      fixedCharges: obs({ amount: usd(999), count: 2, period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }, q),
      recurring: obs({ amount: usd(1499), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(3) } }, q),
      extraFees: na('Taxes included'), minimumTermPeriods: na('Cancel anytime'), exitFee: na('Cancel anytime'),
    }],
    addOns: [], selectedOptionId: 'plus_monthly', optionsComplete: true,
    cancellation: {
      effectiveOn: obs('request', 'Cancellation takes effect when you request it'),
      processing: obs({ maxSec: String(72 * 3600), maxClosed: true }, 'processed within 72 hours'),
      cutoff: obs({ kind: 'after_purchase', offset: calendarMonths(3) }, 'cancel before your first full-price month'),
      inclusivity: obs('before', 'before'), accessEnd: { kind: 'unknown', missing: 'access end', reason: 'not stated' },
    },
    unsupported: [], evidenceIds: ['ev_checkout'],
  };
  const intent = { id: 'intent_h', revision: 'i_h1', currency: 'USD' as const, horizonEnd: '2027-11-26T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: PURCHASE };
  const decision = evaluate({ offer, intent, now: PURCHASE, clarify: false });
  return createReceiptRecord({ receiptId: RID, createdAt: PURCHASE, merchantLabel: `Fictional Streams ${CANARY}`, planLabel: 'Plus monthly', offer, intent, decision });
}
const EVENTS: ReceiptEvent[] = [
  { id: 'evt_harness00001', receiptId: RID, eventType: 'CONFIRMATION_OBSERVED', occurredAt: PURCHASE, observedAt: '2026-11-26T10:05:00Z', source: 'observed', evidenceIds: [], amount: null, planLabel: null, dedupeKey: 'h-confirm', supersedes: null },
  { id: 'evt_harness00002', receiptId: RID, eventType: 'CHARGE_OBSERVED', occurredAt: '2027-02-26T15:00:00Z', observedAt: '2027-02-27T09:00:00Z', source: 'observed', evidenceIds: [], amount: usd(1499), planLabel: 'Plus monthly', dedupeKey: 'h-charge-1', supersedes: null },
];
const SIMULATED: ReceiptEvent = { ...EVENTS[0] as ReceiptEvent, id: 'evt_harness00003', eventType: 'CANCEL_EFFECTIVE_OBSERVED', source: 'simulated', dedupeKey: 'h-sim' };

const errCode = (e: unknown): string => (e instanceof RecordsError ? e.code : `unexpected:${e instanceof Error ? e.name : typeof e}`);
async function expectCode(p: Promise<unknown>): Promise<string> { try { await p; return 'accepted'; } catch (e) { return errCode(e); } }
/** Raw IndexedDB access (native API; what a disk inspector / tamperer would touch), bypassing the store. */
type RawDb = {
  get(s: string, k: string): Promise<unknown>; getAll(s: string): Promise<unknown[]>; put(s: string, v: unknown): Promise<void>;
  delete(s: string, k: string): Promise<void>; objectStoreNames: string[]; close(): void;
};
const req = <T>(r: IDBRequest<T>): Promise<T> => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
async function rawDb(): Promise<RawDb> {
  const db = await req(indexedDB.open(DB));
  const tx = (s: string, mode: IDBTransactionMode) => db.transaction(s, mode).objectStore(s);
  const done = (r: IDBRequest): Promise<void> => new Promise((ok, ko) => { r.transaction?.addEventListener('complete', () => ok()); r.transaction?.addEventListener('error', () => ko(r.error)); });
  return {
    get: (s, k) => req(tx(s, 'readonly').get(k)),
    getAll: (s) => req(tx(s, 'readonly').getAll()),
    put: async (s, v) => { await done(tx(s, 'readwrite').put(v)); },
    delete: async (s, k) => { await done(tx(s, 'readwrite').delete(k)); },
    objectStoreNames: [...db.objectStoreNames],
    close: () => db.close(),
  };
}

async function save(): Promise<Record<string, unknown>> {
  const store = await openEncryptedStore({ db: DB });
  const existing = await store.listReceiptIds();
  if (existing.includes(RID)) await store.deleteReceipt(RID); // idempotent re-run
  const r = syntheticReceipt();
  await store.saveReceipt(r);
  const appended = [];
  for (const e of EVENTS) appended.push(await store.appendEvent(e));
  const simulated = await expectCode(store.appendEvent(SIMULATED));
  store.close();
  const db = await rawDb();
  const k = (await db.get('keyRecords', 'k1') as { key: CryptoKey } | undefined)?.key;
  db.close();
  return {
    phase: 'save', persistence: store.persistence, appended, simulatedEventIntoRealStore: simulated,
    receiptDigest: await sha256Hex(canonicalJson(r)),
    key: k ? { type: k.type, extractable: k.extractable, algorithm: (k.algorithm as { name: string }).name, length: (k.algorithm as { length?: number }).length ?? null, usages: [...k.usages].sort() } : null,
  };
}

async function verify(): Promise<Record<string, unknown>> {
  const store = await openEncryptedStore({ db: DB });
  try {
    const l = await store.loadReceipt(RID);
    const expected = await sha256Hex(canonicalJson(syntheticReceipt()));
    const status = deriveStatus(l.events, { receipt: l.receipt });
    return {
      phase: 'verify', decryptOk: true, receiptDigest: await sha256Hex(canonicalJson(l.receipt)), receiptMatchesExpected: (await sha256Hex(canonicalJson(l.receipt))) === expected,
      eventsMatch: canonicalJson(l.events) === canonicalJson(EVENTS), flags: status.flags,
    };
  } catch (e) {
    return { phase: 'verify', decryptOk: false, error: errCode(e) };
  } finally { store.close(); }
}

/**
 * Plaintext scan of every value in every object store (strings and binary). Sensitivity first: a
 * planted plaintext canary record must be found, then it is removed and the real data is scanned.
 */
async function scan(): Promise<Record<string, unknown>> {
  const planted = await rawDb();
  await planted.put('heads', { id: 'probe-plaintext', store: 'heads', envVersion: 1, iv: new Uint8Array(12), ct: new TextEncoder().encode(`x${CANARY}x`) });
  planted.close();
  const sensitivity = await scanOnce();
  const cleanDb = await rawDb();
  await cleanDb.delete('heads', 'probe-plaintext');
  cleanDb.close();
  return { phase: 'scan', sensitivityHits: sensitivity.hits, ...(await scanOnce()) };
}
async function scanOnce(): Promise<{ values: number; canaryHits: string[]; hits: string[] }> {
  const db = await rawDb();
  const hits: string[] = [];
  let values = 0;
  const enc = new TextEncoder().encode(CANARY);
  const bytesHave = (b: Uint8Array): boolean => { outer: for (let i = 0; i + enc.length <= b.length; i++) { for (let j = 0; j < enc.length; j++) if (b[i + j] !== enc[j]) continue outer; return true; } return false; };
  const visit = (v: unknown, path: string): void => {
    values += 1;
    if (typeof v === 'string') { if (v.includes(CANARY)) hits.push(path); return; }
    if (v instanceof Uint8Array) { if (bytesHave(v)) hits.push(path); return; }
    if (v instanceof ArrayBuffer) { if (bytesHave(new Uint8Array(v))) hits.push(path); return; }
    if (v && typeof v === 'object' && !(v instanceof CryptoKey)) for (const [k, x] of Object.entries(v)) visit(x, `${path}.${k}`);
  };
  for (const s of db.objectStoreNames) for (const v of await db.getAll(s)) visit(v, s);
  db.close();
  return { values, canaryHits: hits, hits };
}

async function tamper(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { phase: 'tamper' };
  const loadCode = async (): Promise<string> => { const s = await openEncryptedStore({ db: DB }); try { return await expectCode(s.loadReceipt(RID)); } finally { s.close(); } };
  let db = await rawDb();
  const orig = await db.get('receipts', RID) as Envelope;
  const origEvents = await db.getAll('events') as Envelope[];
  const key = (await db.get('keyRecords', 'k1') as { key: CryptoKey }).key;
  db.close();
  out.baseline = await loadCode();
  // 1. modified ciphertext (one bit)
  db = await rawDb();
  const flipped = { ...orig, ct: Uint8Array.from(orig.ct) };
  flipped.ct[8] = (flipped.ct[8] ?? 0) ^ 0x01;
  await db.put('receipts', flipped); db.close();
  out.modifiedCiphertext = await loadCode();
  db = await rawDb(); await db.put('receipts', orig); db.close();
  // 2. wrong key (fresh non-extractable key cannot open the stored envelope)
  const wrong = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  out.wrongKey = await expectCode(openEnvelope(wrong, 'receipts', RID, orig));
  out.rightKeyDirect = await expectCode(openEnvelope(key, 'receipts', RID, orig));
  // 3. AAD swap: the receipt envelope placed under another id
  db = await rawDb(); await db.put('receipts', { ...orig, id: 'rcpt_harnessswapped01' }); await db.put('heads', { ...(await db.get('heads', RID) as Envelope), id: 'rcpt_harnessswapped01' }); db.close();
  { const s = await openEncryptedStore({ db: DB }); out.aadSwap = await expectCode(s.loadReceipt('rcpt_harnessswapped01')); s.close(); }
  db = await rawDb(); await db.delete('receipts', 'rcpt_harnessswapped01'); await db.delete('heads', 'rcpt_harnessswapped01'); db.close();
  // 4. truncation of the event chain (drop the last-written event)
  db = await rawDb();
  for (const e of origEvents) { await db.delete('events', e.id); }
  await db.put('events', origEvents[0] as Envelope);
  db.close();
  out.truncatedChain = await loadCode();
  db = await rawDb(); for (const e of origEvents) await db.put('events', e); db.close();
  out.restored = await loadCode();
  return out;
}

async function cleanup(): Promise<Record<string, unknown>> {
  const s = await openEncryptedStore({ db: DB });
  await s.deleteAll();
  const dbs = await indexedDB.databases();
  return { phase: 'cleanup', privateDbPresent: dbs.some((d) => d.name === DB) };
}

const out = document.getElementById('out') as HTMLPreElement;
const show = (r: unknown): unknown => { out.textContent = JSON.stringify(r, null, 2); return r; };
const run = (f: () => Promise<Record<string, unknown>>) => async () => show(await f().catch((e: unknown) => ({ error: errCode(e) })));
const api = { save: run(save), verify: run(verify), tamper: run(tamper), scan: run(scan), cleanup: run(cleanup) };
for (const k of ['save', 'verify', 'tamper', 'cleanup'] as const) document.getElementById(k)?.addEventListener('click', () => { void api[k](); });
(globalThis as Record<string, unknown>).__sdRecords = api;
document.title = 'records-ready';
