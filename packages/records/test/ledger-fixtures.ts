/**
 * Synthetic ledger/portfolio fixtures (test-only). Variants are derived from the engine-produced
 * fixture receipts (fixtures.ts) by changing ids, currency or the saved cutoff, then re-validated.
 */
import type { Instant, ReceiptEvent } from '@sd/domain';
import { ReceiptRecordSchema, type ReceiptRecord } from '../src/index.js';
import { obs, receiptFor } from './fixtures.js';

const cache = new Map<string, ReceiptRecord>();
function base(kind: 'intro' | 'onetime', zone: 'evidenced' | 'missing'): ReceiptRecord {
  const k = `${kind}|${zone}`;
  let r = cache.get(k);
  if (!r) { r = receiptFor(kind, { zone }); cache.set(k, r); }
  return structuredClone(r);
}

export type VariantOpts = { id: string; kind?: 'intro' | 'onetime'; currency?: 'USD' | 'EUR'; cutoffAt?: Instant | 'unknown'; zone?: 'evidenced' | 'missing'; label?: string;
  /** Month-end purchase for the saved relative cutoff only (calendar clamping makes it zone-dependent); worlds unchanged. */
  cutoffPurchaseAt?: Instant };

/** A valid saved receipt: same engine-modeled terms, another id/currency/cutoff. */
export function variant(o: VariantOpts): ReceiptRecord {
  let r: ReceiptRecord = base(o.kind ?? 'intro', o.zone ?? 'evidenced');
  if (o.currency === 'EUR') r = JSON.parse(JSON.stringify(r).replaceAll('"USD"', '"EUR"')) as ReceiptRecord;
  r.receiptId = o.id;
  if (o.label) r.merchantLabel = o.label;
  if (o.cutoffPurchaseAt) r.purchaseAt = o.cutoffPurchaseAt;
  if (o.cutoffAt === 'unknown') r.cancellation.cutoff = { kind: 'unknown', missing: 'not stated', reason: 'not evidenced' };
  else if (o.cutoffAt) r.cancellation.cutoff = obs({ kind: 'absolute', at: o.cutoffAt }, 'cancel before the date shown');
  return ReceiptRecordSchema.parse(r);
}

let n = 0;
/** A charge/refund/cancel event for `receiptId`; unique id and dedupeKey unless given. */
export function evt(receiptId: string, over: Partial<ReceiptEvent> & Pick<ReceiptEvent, 'eventType'>): ReceiptEvent {
  n += 1;
  return {
    id: `evt_l${String(n).padStart(8, '0')}`, receiptId, occurredAt: null, observedAt: '2026-12-28T00:00:00Z', source: 'user_report',
    evidenceIds: [], amount: null, planLabel: null, dedupeKey: `lk${n}`, supersedes: null, ...over,
  };
}
export const charge = (receiptId: string, at: Instant | null, minor: number | null, currency: 'USD' | 'EUR' = 'USD', over: Partial<ReceiptEvent> = {}): ReceiptEvent =>
  evt(receiptId, { eventType: 'CHARGE_OBSERVED', occurredAt: at, amount: minor === null ? null : { currency, minor: String(minor) }, planLabel: 'Plus monthly', ...over });
