/**
 * Authenticated-encryption envelope (ADR-008). AES-GCM-256, fresh random 96-bit IV per write,
 * AAD = `${store}|${id}|${envVersion}` so a record moved to another id or store fails to decrypt.
 * Uses only WebCrypto primitives (no home-grown crypto). The key is a non-extractable CryptoKey.
 */
import { subtle } from './util.js';

export const ENV_VERSION = 1 as const;
export const STORE_NAMES = ['receipts', 'events', 'evidence', 'heads', 'profileRevisions', 'profileHead'] as const;
export type DataStoreName = (typeof STORE_NAMES)[number];

/** Stored shape. `rid` (opaque receipt id) is the only plaintext index field, for events/evidence. */
export type Envelope = { id: string; store: DataStoreName; envVersion: typeof ENV_VERSION; iv: Uint8Array; ct: Uint8Array; rid?: string };

export type RecordsErrorCode =
  | 'crypto_unavailable' | 'idb_unavailable' | 'open_failed' | 'key_unavailable' | 'decrypt_failed' | 'integrity'
  | 'schema' | 'unsupported_version' | 'not_found' | 'exists' | 'simulated_rejected' | 'id_conflict' | 'write_failed' | 'conflict_retry_exhausted' | 'store_closed' | 'delete_blocked';

/** Typed failure. Callers must fall back to ephemeral mode; never to plaintext persistence. */
export class RecordsError extends Error {
  constructor(readonly code: RecordsErrorCode, detail: string) { super(`${code}: ${detail}`); this.name = 'RecordsError'; }
}

export const aadFor = (store: DataStoreName, id: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`${store}|${id}|${ENV_VERSION}`);

export async function generateStorageKey(): Promise<CryptoKey> {
  try {
    return await subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  } catch (e) {
    throw new RecordsError('crypto_unavailable', e instanceof Error ? e.name : 'generateKey failed');
  }
}

export function isUsableKey(k: unknown): k is CryptoKey {
  if (typeof CryptoKey === 'undefined' || !(k instanceof CryptoKey)) return false;
  const alg = k.algorithm as { name?: string; length?: number };
  return k.type === 'secret' && alg.name === 'AES-GCM' && alg.length === 256 && !k.extractable
    && k.usages.includes('encrypt') && k.usages.includes('decrypt');
}

export async function seal(key: CryptoKey, store: DataStoreName, id: string, plaintext: string, rid?: string): Promise<Envelope> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  let ct: ArrayBuffer;
  try {
    ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aadFor(store, id), tagLength: 128 }, key, new TextEncoder().encode(plaintext));
  } catch (e) {
    throw new RecordsError('crypto_unavailable', e instanceof Error ? e.name : 'encrypt failed');
  }
  const env: Envelope = { id, store, envVersion: ENV_VERSION, iv, ct: new Uint8Array(ct) };
  if (rid !== undefined) env.rid = rid;
  return env;
}

/** Copy into a fresh ArrayBuffer-backed view (also rejects SharedArrayBuffer-backed input). */
function asBytes(v: unknown): Uint8Array<ArrayBuffer> | null {
  if (v instanceof Uint8Array && v.buffer instanceof ArrayBuffer) return new Uint8Array(v);
  if (v instanceof ArrayBuffer) return new Uint8Array(v.slice(0));
  return null;
}

/** Validate envelope shape (stored data is untrusted), then decrypt with AAD bound to (store, id). */
export async function open(key: CryptoKey, expectStore: DataStoreName, expectId: string, raw: unknown): Promise<string> {
  if (raw === null || typeof raw !== 'object') throw new RecordsError('integrity', 'envelope missing');
  const e = raw as Record<string, unknown>;
  if (e.envVersion !== ENV_VERSION) throw new RecordsError('unsupported_version', `envelope version ${String(e.envVersion)}`);
  const iv = asBytes(e.iv), ct = asBytes(e.ct);
  if (e.id !== expectId || e.store !== expectStore || !iv || iv.length !== 12 || !ct || ct.length < 16) throw new RecordsError('integrity', 'envelope shape/id mismatch');
  try {
    const pt = await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: aadFor(expectStore, expectId), tagLength: 128 }, key, ct);
    return new TextDecoder('utf-8', { fatal: true }).decode(pt);
  } catch {
    throw new RecordsError('decrypt_failed', `authentication failed for ${expectStore} record`);
  }
}
