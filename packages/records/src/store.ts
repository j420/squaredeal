/**
 * Encrypted local receipt store (F33, ADR-008) and the ephemeral fallback.
 *
 * IndexedDB databases: 'sd-private' (real receipts) and 'sd-demo' (synthetic demo; wiped on reset).
 * Object stores: keyRecords (the non-extractable AES-GCM CryptoKey, structured-cloned), receipts,
 * events, evidence, heads — every data record is an encrypted Envelope; the only plaintext index is
 * the opaque receipt id (`rid`).
 *
 * Integrity: per-receipt hash chain. Event i stores {seq:i, prevDigest}; digest_i = SHA-256 of its
 * exact stored plaintext; the encrypted head record stores the last seq + digest, the receipt
 * record digest and the evidence digests. Loading verifies all of it, so dropping, reordering or
 * inserting events, an event set that disagrees with its head (truncation or a stale head), and
 * moving records across ids, stores or receipts are detected.
 *
 * Honest threat model (ADR-008): this protects against casual disk inspection, corruption and
 * record substitution. It does NOT protect against an attacker who can run code in the extension
 * origin or read the live profile (the key is usable there by design). A *coordinated* rollback —
 * restoring an older head together with its matching older events for one receipt, or the whole
 * database to an earlier copy — is self-consistent and NOT detectable without an external anchor.
 */
import { openDB, deleteDB, type IDBPDatabase } from 'idb';
import { EvidenceSchema, ReceiptEventSchema, type Evidence, type ReceiptEvent } from '@sd/domain';
import { canonicalJson, randomId, sha256Hex } from './util.js';
import { ENV_VERSION, RecordsError, generateStorageKey, isUsableKey, open as openEnvelope, seal, type DataStoreName, type Envelope } from './envelope.js';
import { RECEIPT_DATA_VERSION, ReceiptIdSchema, ReceiptRecordSchema, type ReceiptRecord } from './receipt.js';

export type DbName = 'sd-private' | 'sd-demo';
export const DB_VERSION = 1;
const KEY_ID = 'k1';
const GENESIS = 'genesis';

export type LoadedReceipt = { receipt: ReceiptRecord; events: ReceiptEvent[]; evidence: Evidence[] };
export type ReceiptExport = {
  format: 'square-deal-receipt-export';
  formatVersion: 1;
  /** Always true: this export is plain JSON. */
  unencrypted: true;
  warning: string;
  receipt: ReceiptRecord;
  events: ReceiptEvent[];
  evidence: Evidence[];
};
export const EXPORT_WARNING = 'This export is NOT encrypted. Anyone who can open the file can read it. It contains observations you saved, not verified merchant records.';

export interface RecordStore {
  readonly persistence: 'encrypted' | 'ephemeral';
  readonly mode: 'real' | 'demo';
  saveReceipt(r: ReceiptRecord, evidence?: Evidence[]): Promise<void>;
  loadReceipt(receiptId: string): Promise<LoadedReceipt>;
  appendEvent(e: ReceiptEvent): Promise<'appended' | 'duplicate'>;
  listReceiptIds(): Promise<string[]>;
  deleteReceipt(receiptId: string): Promise<void>;
  deleteAll(): Promise<void>;
  exportReceipt(receiptId: string): Promise<ReceiptExport>;
  close(): void;
}

/** Lazy data migrations: version v → v+1 applied on read (never rewritten; digests cover stored bytes). */
export type DataMigrations = Readonly<Record<number, (body: unknown) => unknown>>;

type Payload = { dv: number; body: unknown };
type EventBody = { receiptId: string; seq: number; prevDigest: string; event: ReceiptEvent };
type HeadBody = { receiptId: string; seq: number; digest: string; receiptDigest: string; evidenceDigests: string[] };

const sameContent = (a: ReceiptEvent, b: ReceiptEvent): boolean => canonicalJson({ ...a, id: '', observedAt: '' }) === canonicalJson({ ...b, id: '', observedAt: '' });

function checkEvent(e: unknown, mode: 'real' | 'demo'): ReceiptEvent {
  const p = ReceiptEventSchema.safeParse(e);
  if (!p.success) throw new RecordsError('schema', 'invalid ReceiptEvent');
  if (p.data.source === 'simulated' && mode === 'real') throw new RecordsError('simulated_rejected', 'simulated events can never enter a real receipt store');
  return p.data;
}
function checkReceipt(r: unknown): ReceiptRecord {
  const p = ReceiptRecordSchema.safeParse(r);
  if (!p.success) throw new RecordsError('schema', 'invalid ReceiptRecord');
  return p.data;
}
function checkEvidence(list: readonly unknown[]): Evidence[] {
  return list.map((x) => { const p = EvidenceSchema.safeParse(x); if (!p.success) throw new RecordsError('schema', 'invalid Evidence'); return p.data; });
}
/** Dedupe decision for an append: exact duplicate → 'duplicate'; reused id with other content → error. */
function dedupe(existing: readonly ReceiptEvent[], e: ReceiptEvent): 'duplicate' | 'new' {
  for (const x of existing) {
    if (x.id === e.id) { if (canonicalJson(x) === canonicalJson(e)) return 'duplicate'; throw new RecordsError('id_conflict', 'event id reused with different content'); }
    if (x.dedupeKey === e.dedupeKey && sameContent(x, e)) return 'duplicate';
  }
  return 'new';
}

class EncryptedRecordStore implements RecordStore {
  readonly persistence = 'encrypted' as const;
  /** Appends from this instance run one at a time (review L-2); other instances are handled by retry. */
  private appendQueue: Promise<unknown> = Promise.resolve();
  constructor(private db: IDBPDatabase, private key: CryptoKey, readonly mode: 'real' | 'demo', private readonly name: DbName,
    private readonly migrations: DataMigrations, private readonly state: ConnState, private readonly deleteTimeoutMs: number) {}

  /** Closed by close()/deleteAll(), or by another context deleting/upgrading the database (review M-4). */
  private live(): void { if (this.state.closed) throw new RecordsError('store_closed', 'this store was closed; reopen it'); }

  private async decode(store: DataStoreName, id: string, raw: unknown, current: number): Promise<{ text: string; body: unknown }> {
    const text = await openEnvelope(this.key, store, id, raw);
    let p: Payload;
    try { p = JSON.parse(text) as Payload; } catch { throw new RecordsError('schema', 'payload not JSON'); }
    if (typeof p !== 'object' || p === null || typeof p.dv !== 'number' || !Number.isInteger(p.dv)) throw new RecordsError('schema', 'payload missing data version');
    if (p.dv > current) throw new RecordsError('unsupported_version', `data version ${p.dv} is newer than ${current}`);
    let body = p.body;
    for (let v = p.dv; v < current; v++) {
      const m = this.migrations[v];
      if (!m) throw new RecordsError('unsupported_version', `no migration from data version ${v}`);
      body = m(body);
    }
    return { text, body };
  }
  private payload(body: unknown, dv: number = RECEIPT_DATA_VERSION): string { return JSON.stringify({ dv, body }); }

  async saveReceipt(r: ReceiptRecord, evidence: Evidence[] = []): Promise<void> {
    this.live();
    const receipt = checkReceipt(r);
    const evs = checkEvidence(evidence);
    const id = receipt.receiptId;
    const rText = this.payload(receipt);
    const evTexts = evs.map((e) => this.payload({ receiptId: id, evidence: e }));
    const receiptDigest = await sha256Hex(rText);
    const evidenceDigests = (await Promise.all(evTexts.map(sha256Hex))).sort();
    const head: HeadBody = { receiptId: id, seq: -1, digest: await sha256Hex(`${GENESIS}|${id}|${receiptDigest}`), receiptDigest, evidenceDigests };
    const envR = await seal(this.key, 'receipts', id, rText);
    const envH = await seal(this.key, 'heads', id, this.payload(head));
    const envE = await Promise.all(evTexts.map(async (t) => { const eid = randomId('rec_'); return seal(this.key, 'evidence', eid, t, id); }));
    try {
      const tx = this.db.transaction(['receipts', 'heads', 'evidence'], 'readwrite');
      if ((await tx.objectStore('receipts').getKey(id)) !== undefined || (await tx.objectStore('heads').getKey(id)) !== undefined) {
        tx.done.catch(() => undefined);
        tx.abort();
        throw new RecordsError('exists', 'receipt records are immutable; append events instead');
      }
      await tx.objectStore('receipts').add(envR);
      await tx.objectStore('heads').add(envH);
      for (const e of envE) await tx.objectStore('evidence').add(e);
      await tx.done;
    } catch (e) {
      if (e instanceof RecordsError) throw e;
      throw new RecordsError('write_failed', e instanceof Error ? e.name : 'transaction failed');
    }
  }

  private async decodeHead(id: string, raw: unknown): Promise<HeadBody> {
    const { body } = await this.decode('heads', id, raw, RECEIPT_DATA_VERSION);
    const h = body as HeadBody;
    if (!h || h.receiptId !== id || !Number.isInteger(h.seq) || typeof h.digest !== 'string' || typeof h.receiptDigest !== 'string' || !Array.isArray(h.evidenceDigests)) throw new RecordsError('integrity', 'head record malformed');
    return h;
  }

  /**
   * All raw records of one receipt from ONE read-only transaction, so a concurrent append (which
   * writes event + head atomically) is seen either completely or not at all. Decryption happens
   * afterwards: awaiting WebCrypto inside an IDB transaction would let it auto-commit.
   */
  private async snapshot(id: string): Promise<{ head: Envelope | undefined; receipt: unknown; events: Envelope[]; evidence: Envelope[] }> {
    const tx = this.db.transaction(['heads', 'receipts', 'events', 'evidence'], 'readonly');
    const [head, receipt, events, evidence] = await Promise.all([
      tx.objectStore('heads').get(id) as Promise<Envelope | undefined>,
      tx.objectStore('receipts').get(id),
      tx.objectStore('events').index('rid').getAll(id) as Promise<Envelope[]>,
      tx.objectStore('evidence').index('rid').getAll(id) as Promise<Envelope[]>,
    ]);
    await tx.done;
    return { head, receipt, events, evidence };
  }

  /** Full verified load: head, receipt digest, contiguous hash chain, evidence digests. */
  async loadReceipt(receiptId: string): Promise<LoadedReceipt> {
    return (await this.loadVerified(receiptId)).loaded;
  }

  private async loadVerified(receiptId: string): Promise<{ loaded: LoadedReceipt; headRaw: Envelope; head: HeadBody }> {
    this.live();
    const id = ReceiptIdSchema.parse(receiptId);
    const snap = await this.snapshot(id);
    if (!snap.head) throw new RecordsError('not_found', 'receipt not found');
    const headRaw = snap.head;
    const head = await this.decodeHead(id, headRaw);
    const rRaw = snap.receipt;
    if (!rRaw) throw new RecordsError('integrity', 'receipt record missing for head');
    const r = await this.decode('receipts', id, rRaw, RECEIPT_DATA_VERSION);
    if (await sha256Hex(r.text) !== head.receiptDigest) throw new RecordsError('integrity', 'receipt record does not match head (substitution/rollback)');
    const receipt = checkReceipt(r.body);
    if (receipt.receiptId !== id) throw new RecordsError('integrity', 'receipt id mismatch');

    const evRaws = snap.events;
    const chain: { body: EventBody; digest: string }[] = [];
    for (const raw of evRaws) {
      const d = await this.decode('events', raw.id, raw, RECEIPT_DATA_VERSION);
      const b = d.body as EventBody;
      if (!b || b.receiptId !== id || !Number.isInteger(b.seq) || typeof b.prevDigest !== 'string') throw new RecordsError('integrity', 'event record malformed or moved between receipts');
      chain.push({ body: b, digest: await sha256Hex(d.text) });
    }
    chain.sort((a, b) => a.body.seq - b.body.seq);
    let prev = await sha256Hex(`${GENESIS}|${id}|${head.receiptDigest}`);
    chain.forEach((c, i) => {
      if (c.body.seq !== i) throw new RecordsError('integrity', 'event sequence gap or duplicate (truncation/insertion)');
      if (c.body.prevDigest !== prev) throw new RecordsError('integrity', 'hash chain broken (reordering/substitution)');
      prev = c.digest;
    });
    if (head.seq !== chain.length - 1 || head.digest !== prev) throw new RecordsError('integrity', 'hash chain does not reach head (truncation/rollback)');
    const events = chain.map((c) => checkEvent(c.body.event, this.mode));

    const vRaws = snap.evidence;
    const evidence: Evidence[] = [];
    const digests: string[] = [];
    for (const raw of vRaws) {
      const d = await this.decode('evidence', raw.id, raw, RECEIPT_DATA_VERSION);
      const b = d.body as { receiptId?: unknown; evidence?: unknown };
      if (!b || b.receiptId !== id) throw new RecordsError('integrity', 'evidence record moved between receipts');
      digests.push(await sha256Hex(d.text));
      evidence.push(...checkEvidence([b.evidence]));
    }
    if (canonicalJson(digests.sort()) !== canonicalJson([...head.evidenceDigests].sort())) throw new RecordsError('integrity', 'evidence set does not match head');
    evidence.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { loaded: { receipt, events, evidence }, headRaw, head };
  }

  appendEvent(input: ReceiptEvent): Promise<'appended' | 'duplicate'> {
    const run = this.appendQueue.then(() => this.appendOnce(input));
    this.appendQueue = run.catch(() => undefined);
    return run;
  }

  private async appendOnce(input: ReceiptEvent): Promise<'appended' | 'duplicate'> {
    this.live();
    const e = checkEvent(input, this.mode);
    for (let attempt = 0; attempt < 8; attempt++) {
      if (attempt > 0) await new Promise((ok) => setTimeout(ok, 5 + Math.floor(Math.random() * 20 * attempt))); // jittered backoff vs other instances
      // Verify a consistent snapshot, then compare-and-set against THAT head (no fork: the write
      // transaction re-reads the head and aborts if any other writer moved it).
      const { loaded, headRaw, head } = await this.loadVerified(e.receiptId);
      if (dedupe(loaded.events, e) === 'duplicate') return 'duplicate';
      const body: EventBody = { receiptId: e.receiptId, seq: head.seq + 1, prevDigest: head.digest, event: e };
      const text = this.payload(body);
      const newHead: HeadBody = { ...head, seq: body.seq, digest: await sha256Hex(text) };
      const envE = await seal(this.key, 'events', randomId('rec_'), text, e.receiptId);
      const envH = await seal(this.key, 'heads', e.receiptId, this.payload(newHead));
      try {
        const tx = this.db.transaction(['events', 'heads'], 'readwrite');
        const cur = await tx.objectStore('heads').get(e.receiptId) as Envelope | undefined;
        if (!cur || !bytesEqual(cur.iv, headRaw.iv)) { const done = tx.done.catch(() => undefined); tx.abort(); await done; continue; } // concurrent writer: retry
        await tx.objectStore('events').add(envE);
        await tx.objectStore('heads').put(envH);
        await tx.done;
        return 'appended';
      } catch (err) {
        throw new RecordsError('write_failed', err instanceof Error ? err.name : 'transaction failed');
      }
    }
    throw new RecordsError('conflict_retry_exhausted', 'concurrent writers');
  }

  async listReceiptIds(): Promise<string[]> {
    this.live();
    return (await this.db.getAllKeys('heads')).map(String).sort();
  }

  async deleteReceipt(receiptId: string): Promise<void> {
    this.live();
    const id = ReceiptIdSchema.parse(receiptId);
    const tx = this.db.transaction(['receipts', 'heads', 'events', 'evidence'], 'readwrite');
    await tx.objectStore('receipts').delete(id);
    await tx.objectStore('heads').delete(id);
    for (const s of ['events', 'evidence'] as const) {
      for (const k of await tx.objectStore(s).index('rid').getAllKeys(id)) await tx.objectStore(s).delete(k);
    }
    await tx.done;
    const left = (await this.db.getKey('receipts', id)) ?? (await this.db.getKey('heads', id))
      ?? (await this.db.getKeyFromIndex('events', 'rid', id)) ?? (await this.db.getKeyFromIndex('evidence', 'rid', id));
    if (left !== undefined) throw new RecordsError('write_failed', 'deletion could not be verified');
  }

  /**
   * Crypto-erase: clear every store including the key, then delete the database. Other open stores
   * of this database close themselves on request; a view that does not (e.g. a stale tab with an
   * old build) makes deletion fail with a typed error after a timeout instead of hanging (review M-4).
   * The data and key are already cleared at that point.
   */
  async deleteAll(): Promise<void> {
    this.live();
    const all = ['keyRecords', 'receipts', 'heads', 'events', 'evidence'] as const;
    const tx = this.db.transaction([...all], 'readwrite');
    await Promise.all(all.map((s) => tx.objectStore(s).clear()));
    await tx.done;
    this.state.closed = true;
    this.db.close();
    await deleteDatabase(this.name, this.deleteTimeoutMs);
  }

  async exportReceipt(receiptId: string): Promise<ReceiptExport> {
    this.live();
    const l = await this.loadReceipt(receiptId);
    return { format: 'square-deal-receipt-export', formatVersion: 1, unencrypted: true, warning: EXPORT_WARNING, ...l };
  }

  close(): void { this.state.closed = true; this.db.close(); }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

type ConnState = { closed: boolean };

/** Delete a database; resolves when deleted, rejects with a typed error if another view blocks it. */
async function deleteDatabase(name: DbName, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const blocked = new Promise<never>((_, ko) => { timer = setTimeout(() => ko(new RecordsError('delete_blocked', 'delete blocked by another open view of this database; data and key were cleared')), timeoutMs); });
  try {
    await Promise.race([deleteDB(name), blocked]);
  } finally { clearTimeout(timer); }
}

export type OpenOptions = { db: DbName; migrations?: DataMigrations; /** deleteAll/resetDemo blocked-view timeout, ms (default 5000). */ deleteTimeoutMs?: number };

/** Open (creating if needed) an encrypted store. Throws RecordsError; never degrades to plaintext. */
export async function openEncryptedStore(opts: OpenOptions): Promise<RecordStore> {
  if (typeof globalThis.crypto?.subtle === 'undefined' || typeof CryptoKey === 'undefined') throw new RecordsError('crypto_unavailable', 'WebCrypto unavailable');
  if (typeof indexedDB === 'undefined') throw new RecordsError('idb_unavailable', 'IndexedDB unavailable');
  // Probe WebCrypto BEFORE touching IndexedDB: if a key cannot be made, no (empty) database is created.
  // The fresh key is used only when the database has none yet.
  const fresh = await generateStorageKey();
  let db: IDBPDatabase;
  const state: ConnState = { closed: false };
  try {
    db = await openDB(opts.db, DB_VERSION, {
      // Another context wants to delete/upgrade this database: close and refuse further use.
      blocking() { state.closed = true; db.close(); },
      terminated() { state.closed = true; },
      // Structural migrations only (ADR-008); data migrations run lazily on read.
      upgrade(d, oldVersion) {
        if (oldVersion < 1) {
          d.createObjectStore('keyRecords', { keyPath: 'id' });
          d.createObjectStore('receipts', { keyPath: 'id' });
          d.createObjectStore('heads', { keyPath: 'id' });
          d.createObjectStore('events', { keyPath: 'id' }).createIndex('rid', 'rid');
          d.createObjectStore('evidence', { keyPath: 'id' }).createIndex('rid', 'rid');
        }
      },
    });
  } catch (e) {
    throw new RecordsError('open_failed', e instanceof Error ? e.name : 'open failed');
  }
  try {
    let rec = await db.get('keyRecords', KEY_ID) as { id: string; key: unknown } | undefined;
    if (!rec) {
      try { await db.add('keyRecords', { id: KEY_ID, key: fresh, createdEnvVersion: ENV_VERSION }); } catch { /* another context won the race */ }
      rec = await db.get('keyRecords', KEY_ID) as { id: string; key: unknown } | undefined;
    }
    if (!rec || !isUsableKey(rec.key)) throw new RecordsError('key_unavailable', 'stored key missing or not a non-extractable AES-GCM-256 CryptoKey');
    return new EncryptedRecordStore(db, rec.key, opts.db === 'sd-private' ? 'real' : 'demo', opts.db, opts.migrations ?? {}, state, opts.deleteTimeoutMs ?? 5000);
  } catch (e) {
    db.close();
    if (e instanceof RecordsError) throw e;
    throw new RecordsError('key_unavailable', e instanceof Error ? e.name : 'key setup failed');
  }
}

/** Wipe the synthetic demo database (demo reset). */
export async function resetDemo(timeoutMs = 5000): Promise<void> {
  await deleteDatabase('sd-demo', timeoutMs);
}

/**
 * In-memory store with the same validation, simulated-event guard and dedupe. Used when encrypted
 * persistence is unavailable: nothing survives a reload, and the UI must say so.
 */
export class EphemeralRecordStore implements RecordStore {
  readonly persistence = 'ephemeral' as const;
  private receipts = new Map<string, { receipt: ReceiptRecord; evidence: Evidence[]; events: ReceiptEvent[] }>();
  constructor(readonly mode: 'real' | 'demo') {}
  async saveReceipt(r: ReceiptRecord, evidence: Evidence[] = []): Promise<void> {
    const receipt = checkReceipt(r);
    if (this.receipts.has(receipt.receiptId)) throw new RecordsError('exists', 'receipt records are immutable');
    this.receipts.set(receipt.receiptId, { receipt: structuredClone(receipt), evidence: structuredClone(checkEvidence(evidence)), events: [] });
  }
  private get(id: string) { const r = this.receipts.get(id); if (!r) throw new RecordsError('not_found', 'receipt not found'); return r; }
  async loadReceipt(id: string): Promise<LoadedReceipt> {
    const r = this.get(id);
    return structuredClone({ receipt: r.receipt, events: r.events, evidence: [...r.evidence].sort((a, b) => (a.id < b.id ? -1 : 1)) });
  }
  async appendEvent(input: ReceiptEvent): Promise<'appended' | 'duplicate'> {
    const e = checkEvent(input, this.mode);
    const r = this.get(e.receiptId);
    if (dedupe(r.events, e) === 'duplicate') return 'duplicate';
    r.events.push(structuredClone(e));
    return 'appended';
  }
  async listReceiptIds(): Promise<string[]> { return [...this.receipts.keys()].sort(); }
  async deleteReceipt(id: string): Promise<void> { this.receipts.delete(id); }
  async deleteAll(): Promise<void> { this.receipts.clear(); }
  async exportReceipt(id: string): Promise<ReceiptExport> {
    return { format: 'square-deal-receipt-export', formatVersion: 1, unencrypted: true, warning: EXPORT_WARNING, ...(await this.loadReceipt(id)) };
  }
  close(): void { /* nothing */ }
}

/**
 * Open encrypted persistence, or fall back to an *ephemeral* store with the typed reason. Never
 * silently persists plaintext. The caller must surface `persistence: 'ephemeral'` to the user.
 */
export async function openRecordsWithFallback(opts: OpenOptions): Promise<{ store: RecordStore; error: RecordsError | null }> {
  try {
    return { store: await openEncryptedStore(opts), error: null };
  } catch (e) {
    const err = e instanceof RecordsError ? e : new RecordsError('open_failed', 'unexpected');
    return { store: new EphemeralRecordStore(opts.db === 'sd-private' ? 'real' : 'demo'), error: err };
  }
}
