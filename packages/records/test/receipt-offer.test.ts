/**
 * F45 support: the receipt keeps the observed offer it was saved from (validated on every read).
 * Synthetic fictional fixtures; decisions from the real pure engine.
 */
import { describe, expect, it } from 'vitest';
import { EphemeralRecordStore, MAX_SAVED_OFFER_CHARS, ReceiptRecordSchema, type ReceiptRecord } from '../src/index.js';
import { introOption, offerOf, receiptFor } from './fixtures.js';

const bad = (r: unknown) => {
  const p = ReceiptRecordSchema.safeParse(r);
  return p.success ? null : p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('receipt offer snapshot', () => {
  it('createReceiptRecord keeps a copy of the offer it was checked against', () => {
    const r = receiptFor('intro');
    expect(r.offer).toEqual(offerOf(introOption(), 'plus_monthly'));
    expect(r.offer?.revision).toBe(r.decision.offerRevision);
  });

  it('a record without a snapshot (older format) still reads', () => {
    const r: ReceiptRecord = receiptFor('intro');
    delete r.offer;
    expect(bad(r)).toBeNull();
  });

  it('stored snapshots are untrusted: wrong revision, invalid offer, non-object or oversize are rejected', () => {
    const r = receiptFor('intro');
    expect(bad({ ...r, offer: { ...r.offer, revision: 'rev_other' } })?.join()).toMatch(/offer\.revision: offer revision differs/);
    expect(bad({ ...r, offer: { ...r.offer, options: [] } })?.join()).toMatch(/offer: offer: no options/);
    expect(bad({ ...r, offer: [] })).not.toBeNull();
    expect(bad({ ...r, offer: 'x' })).not.toBeNull();
    const big = structuredClone(r);
    if (!big.offer) throw new Error('no offer');
    big.offer.unsupported = Array.from({ length: Math.ceil(MAX_SAVED_OFFER_CHARS / 60) }, (_, i) => `u${String(i).padStart(58, '0')}`);
    expect(bad(big)?.join()).toMatch(/offer snapshot too large/);
  });

  it('round-trips through the record store unchanged', async () => {
    const s = new EphemeralRecordStore('real');
    const r = receiptFor('intro');
    await s.saveReceipt(r);
    expect((await s.loadReceipt(r.receiptId)).receipt.offer).toEqual(r.offer);
  });
});
