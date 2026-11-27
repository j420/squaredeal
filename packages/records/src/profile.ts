/**
 * F11 saved requirements ("Private Consumer Digital Twin", E persistent scope): the user's confirmed
 * Intent kept as an encrypted, append-only revision history on this device, with delete/reset.
 *
 * Storage (ADR-008 envelope, same primitives as store.ts, its own database and key):
 *   IndexedDB 'sd-profile' — keyRecords (non-extractable AES-GCM-256 CryptoKey), profileRevisions
 *   (one encrypted record per saved revision), profileHead (encrypted {n, digest}).
 *   Every revision body is {n, prevDigest, savedAt, intent}; digest_n = SHA-256 of its exact stored
 *   plaintext and the head names the last one, so dropped, reordered, inserted, moved or truncated
 *   revisions are detected. Every intent is re-validated with IntentSchema on read.
 *
 * Fail closed: an unreadable history is reported as unreadable (with its count) and never guessed
 * from; the only way forward is reset (crypto-erase: key and data cleared, database deleted). Nothing
 * here is sent anywhere; a saved profile is never applied without the user's explicit per-check
 * confirmation (the panel only pre-fills the form from it).
 *
 * Persistence is OFF in every release build (owner G4 pending); the extension opens this store only
 * when records persistence is on (TEST build: `?sdPersistRecords=1`).
 */
import { openDB, deleteDB, type IDBPDatabase } from 'idb';
import { IntentSchema, InstantSchema, type Instant, type Intent } from '@sd/domain';
import { canonicalJson, sha256Hex } from './util.js';
import { ENV_VERSION, RecordsError, generateStorageKey, isUsableKey, open as openEnvelope, seal, type Envelope } from './envelope.js';

export const PROFILE_DB = 'sd-profile';
const PROFILE_DB_VERSION = 1;
const KEY_ID = 'k1';
const HEAD_ID = 'head';
const GENESIS = 'profile-genesis';
/** Revisions kept at most (a bounded history; the oldest is never silently dropped — saving beyond it is refused). */
export const MAX_PROFILE_REVISIONS = 200;

export type ProfileRevision = { n: number; savedAt: Instant; intent: Intent };
export type ProfileHistory =
  | { state: 'ok'; revisions: ProfileRevision[]; current: ProfileRevision | null }
  /** Stored data failed authentication, schema or chain checks: nothing from it is used. */
  | { state: 'unreadable'; storedRevisions: number };

export interface ProfileStore {
  /** Append the confirmed intent as revision n+1 (validated); refuses when the history is unreadable. */
  saveRevision(intent: Intent, savedAt: Instant): Promise<ProfileRevision>;
  history(): Promise<ProfileHistory>;
  /** Crypto-erase: clear key and data, delete the database, verify it is gone. The store is closed afterwards. */
  reset(): Promise<void>;
  close(): void;
}

const revId = (n: number): string => `rev_${String(n).padStart(6, '0')}`;
type RevBody = { n: number; prevDigest: string; savedAt: Instant; intent: Intent };
type HeadBody = { n: number; digest: string };

class EncryptedProfileStore implements ProfileStore {
  private closed = false;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private db: IDBPDatabase, private key: CryptoKey, private readonly deleteTimeoutMs: number) {}
  private live(): void { if (this.closed) throw new RecordsError('store_closed', 'profile store closed'); }

  private async readAll(): Promise<{ revisions: ProfileRevision[]; head: HeadBody | null; stored: number }> {
    const tx = this.db.transaction(['profileRevisions', 'profileHead'], 'readonly');
    const [raws, headRaw] = await Promise.all([tx.objectStore('profileRevisions').getAll() as Promise<Envelope[]>, tx.objectStore('profileHead').get(HEAD_ID) as Promise<Envelope | undefined>]);
    await tx.done;
    if (!headRaw) {
      if (raws.length > 0) throw new RecordsError('integrity', 'revisions without a head');
      return { revisions: [], head: null, stored: 0 };
    }
    const head = JSON.parse(await openEnvelope(this.key, 'profileHead', HEAD_ID, headRaw)) as HeadBody;
    if (!head || !Number.isInteger(head.n) || typeof head.digest !== 'string') throw new RecordsError('integrity', 'profile head malformed');
    const chain: { body: RevBody; digest: string }[] = [];
    for (const raw of raws) {
      const text = await openEnvelope(this.key, 'profileRevisions', String((raw as { id?: unknown }).id), raw);
      let body: RevBody;
      try { body = JSON.parse(text) as RevBody; } catch { throw new RecordsError('schema', 'revision not JSON'); }
      if (!body || !Number.isInteger(body.n) || revId(body.n) !== (raw as { id?: unknown }).id || typeof body.prevDigest !== 'string') throw new RecordsError('integrity', 'revision malformed or moved');
      chain.push({ body, digest: await sha256Hex(text) });
    }
    chain.sort((a, b) => a.body.n - b.body.n);
    let prev = await sha256Hex(GENESIS);
    const revisions: ProfileRevision[] = [];
    chain.forEach((c, i) => {
      if (c.body.n !== i + 1) throw new RecordsError('integrity', 'revision gap or duplicate');
      if (c.body.prevDigest !== prev) throw new RecordsError('integrity', 'revision chain broken');
      const intent = IntentSchema.safeParse(c.body.intent);
      const savedAt = InstantSchema.safeParse(c.body.savedAt);
      if (!intent.success || !savedAt.success) throw new RecordsError('schema', 'saved intent invalid');
      revisions.push({ n: c.body.n, savedAt: savedAt.data, intent: intent.data });
      prev = c.digest;
    });
    if (head.n !== revisions.length || head.digest !== prev) throw new RecordsError('integrity', 'revision chain does not reach the head (truncation/rollback)');
    return { revisions, head, stored: raws.length };
  }

  async history(): Promise<ProfileHistory> {
    this.live();
    try {
      const { revisions } = await this.readAll();
      return { state: 'ok', revisions, current: revisions.at(-1) ?? null };
    } catch (e) {
      if (e instanceof RecordsError && e.code === 'store_closed') throw e;
      return { state: 'unreadable', storedRevisions: await this.db.count('profileRevisions') };
    }
  }

  saveRevision(intent: Intent, savedAt: Instant): Promise<ProfileRevision> {
    const run = this.queue.then(() => this.saveOnce(intent, savedAt));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async saveOnce(input: Intent, savedAtIn: Instant): Promise<ProfileRevision> {
    this.live();
    const p = IntentSchema.safeParse(input);
    if (!p.success) throw new RecordsError('schema', 'invalid Intent');
    const savedAt = InstantSchema.parse(savedAtIn);
    const { revisions, head } = await this.readAll(); // throws when unreadable: never append to a broken history
    if (revisions.length >= MAX_PROFILE_REVISIONS) throw new RecordsError('write_failed', 'revision history full; reset it first');
    const n = revisions.length + 1;
    const body: RevBody = { n, prevDigest: head ? head.digest : await sha256Hex(GENESIS), savedAt, intent: p.data };
    const text = canonicalJson(body);
    const envR = await seal(this.key, 'profileRevisions', revId(n), text);
    const envH = await seal(this.key, 'profileHead', HEAD_ID, JSON.stringify({ n, digest: await sha256Hex(text) } satisfies HeadBody));
    try {
      const tx = this.db.transaction(['profileRevisions', 'profileHead'], 'readwrite');
      if ((await tx.objectStore('profileRevisions').getKey(revId(n))) !== undefined) { tx.done.catch(() => undefined); tx.abort(); throw new RecordsError('conflict_retry_exhausted', 'concurrent profile writer'); }
      await tx.objectStore('profileRevisions').add(envR);
      await tx.objectStore('profileHead').put(envH);
      await tx.done;
    } catch (e) {
      if (e instanceof RecordsError) throw e;
      throw new RecordsError('write_failed', e instanceof Error ? e.name : 'transaction failed');
    }
    return { n, savedAt, intent: p.data };
  }

  async reset(): Promise<void> {
    this.live();
    const all = ['keyRecords', 'profileRevisions', 'profileHead'] as const;
    const tx = this.db.transaction([...all], 'readwrite');
    await Promise.all(all.map((s) => tx.objectStore(s).clear()));
    await tx.done;
    this.closed = true;
    this.db.close();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const blocked = new Promise<never>((_, ko) => { timer = setTimeout(() => ko(new RecordsError('delete_blocked', 'another open view blocks deletion; data and key were cleared')), this.deleteTimeoutMs); });
    try { await Promise.race([deleteDB(PROFILE_DB), blocked]); } finally { clearTimeout(timer); }
  }

  close(): void { this.closed = true; this.db.close(); }
}

/** Open (creating if needed) the encrypted profile store. Throws RecordsError; never degrades to plaintext. */
export async function openProfileStore(opts: { deleteTimeoutMs?: number } = {}): Promise<ProfileStore> {
  if (typeof globalThis.crypto?.subtle === 'undefined' || typeof CryptoKey === 'undefined') throw new RecordsError('crypto_unavailable', 'WebCrypto unavailable');
  if (typeof indexedDB === 'undefined') throw new RecordsError('idb_unavailable', 'IndexedDB unavailable');
  // Probe WebCrypto BEFORE touching IndexedDB: if a key cannot be made, no (empty) database is created.
  // The fresh key is used only when the database has none yet.
  const fresh = await generateStorageKey();
  let db: IDBPDatabase;
  try {
    db = await openDB(PROFILE_DB, PROFILE_DB_VERSION, {
      blocking() { db.close(); },
      upgrade(d, oldVersion) {
        if (oldVersion < 1) {
          d.createObjectStore('keyRecords', { keyPath: 'id' });
          d.createObjectStore('profileRevisions', { keyPath: 'id' });
          d.createObjectStore('profileHead', { keyPath: 'id' });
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
    if (!rec || !isUsableKey(rec.key)) throw new RecordsError('key_unavailable', 'stored key missing or unusable');
    return new EncryptedProfileStore(db, rec.key, opts.deleteTimeoutMs ?? 5000);
  } catch (e) {
    db.close();
    if (e instanceof RecordsError) throw e;
    throw new RecordsError('key_unavailable', e instanceof Error ? e.name : 'key setup failed');
  }
}

/**
 * Keyless reset of saved requirements (F11): for when the store cannot be opened (for example the
 * stored key is missing or unusable). Clears whatever stores exist and deletes the database; never
 * reads or decrypts anything. Resolves when the database is gone; rejects with 'delete_blocked'
 * when another open view keeps it (its data is cleared by then).
 */
export async function resetProfileStorage(opts: { deleteTimeoutMs?: number } = {}): Promise<void> {
  if (typeof indexedDB === 'undefined') throw new RecordsError('idb_unavailable', 'IndexedDB unavailable');
  const names = (await indexedDB.databases?.() ?? []).map((d) => d.name);
  if (names.includes(PROFILE_DB)) {
    try {
      const db = await openDB(PROFILE_DB);
      const stores = Array.from(db.objectStoreNames);
      if (stores.length > 0) {
        const tx = db.transaction(stores, 'readwrite');
        await Promise.all(stores.map((n) => tx.objectStore(n).clear()));
        await tx.done;
      }
      db.close();
    } catch { /* deletion below is what counts */ }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const blocked = new Promise<never>((_, ko) => { timer = setTimeout(() => ko(new RecordsError('delete_blocked', 'another open view blocks deletion; data was cleared')), opts.deleteTimeoutMs ?? 5000); });
  try { await Promise.race([deleteDB(PROFILE_DB), blocked]); } finally { clearTimeout(timer); }
}
