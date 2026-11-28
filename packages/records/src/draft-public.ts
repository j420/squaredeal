/**
 * `@sd/records/draft` — the pure Case File surface (F37) for the hosted studio: the local factual
 * draft, its grounding filter and approval digest, plus the record/reconciliation TYPES it reads.
 * Nothing here reaches the encrypted store, IndexedDB or WebCrypto keys (only SHA-256 digests);
 * depcruise rule `studio-records-draft-only` keeps the studio on this entry.
 */
export * from './draft.js';
export type { ReceiptRecord } from './receipt.js';
export type { Reconciliation } from './reconcile.js';
