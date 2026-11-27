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

// ── Review WP6 follow-ups ───────────────────────────────────────────────────────────────────────
import { calendarMonths } from '@sd/domain';
import { evaluate } from '@sd/engine';
import { createReceiptRecord, savedOfferStatus } from '../src/index.js';
import { PURCHASE, intentOf } from './fixtures.js';
import type { EvidenceRef, Fact, Offer, OfferOption } from '@sd/domain';

/** A synthetic, engine-valid offer well over the snapshot cap: 6 options, 8 add-ons, 8 refs of 600-character quotes per fact. */
function hugeOffer(): Offer {
  const refs = (tag: string): EvidenceRef[] => Array.from({ length: 8 }, (_, i) => ({ evidenceId: 'ev_checkout', quote: `${tag}${i} ${'x'.repeat(590)}`.slice(0, 600) }));
  const ob = <T>(value: T, tag: string): Fact<T> => ({ kind: 'observed', value, refs: refs(tag) });
  const nap = <T>(tag: string): Fact<T> => ({ kind: 'not_applicable', refs: refs(tag) });
  const usd = (minor: bigint) => ({ currency: 'USD' as const, minor: String(minor) });
  const option = (k: number): OfferOption => ({
    id: `plan_${k}`, label: `Plan ${k}`, quantity: ob(1, `q${k}`), dueNow: ob(usd(BigInt(100 + k)), `d${k}`),
    fixedCharges: nap(`f${k}`), recurring: ob({ amount: usd(BigInt(500 + k)), period: calendarMonths(1), first: { kind: 'after_purchase' as const, offset: calendarMonths(1) } }, `r${k}`),
    extraFees: nap(`e${k}`), minimumTermPeriods: nap(`m${k}`), exitFee: nap(`x${k}`),
  });
  const base = offerOf(introOption(), 'plan_0');
  return {
    ...base, options: Array.from({ length: 6 }, (_, k) => option(k)), selectedOptionId: 'plan_0',
    addOns: Array.from({ length: 8 }, (_, k) => ({ id: `addon_${k}`, label: `Add-on ${k}`, amount: ob(usd(100n), `a${k}`), optional: ob(true, `o${k}`), appliesTo: 'due_now' as const, initiallySelected: false })),
  } as Offer;
}

describe('review follow-up: an oversize offer is saved without a snapshot, never a failed save', () => {
  it('createReceiptRecord succeeds; offer omitted and marked too_large; not comparable', () => {
    const offer = hugeOffer();
    expect(JSON.stringify(offer).length).toBeGreaterThan(MAX_SAVED_OFFER_CHARS);
    const intent = intentOf();
    const decision = evaluate({ offer, intent, now: PURCHASE, clarify: false });
    expect(decision.worlds.length).toBeGreaterThan(0);
    const r = createReceiptRecord({ receiptId: 'rcpt_hugeoffer00001', createdAt: PURCHASE, merchantLabel: 'Fictional Streams', planLabel: 'Plan 0', offer, intent, decision });
    expect(r.offer).toBeUndefined();
    expect(r.offerOmitted).toBe('too_large');
    expect(savedOfferStatus(r)).toEqual({ ok: false, reason: 'too_large' });
    expect(bad(r)).toBeNull();
    expect(bad({ ...r, offer: receiptFor('intro').offer })?.join()).toMatch(/offerOmitted set while an offer snapshot is present/);
  });
});

describe('review follow-up: the snapshot must agree with the record’s own saved terms, scope and cancellation', () => {
  const r = receiptFor('intro');
  const tamper = (f: (o: Offer) => void): ReceiptRecord => { const c = structuredClone(r); if (c.offer) f(c.offer); return c; };
  it('an untampered snapshot is usable', () => {
    expect(savedOfferStatus(r)).toEqual({ ok: true, offer: r.offer });
  });
  it.each([
    ['due-now amount', (o: Offer) => { const p = o.options[0]; if (p && p.dueNow.kind === 'observed') p.dueNow = { ...p.dueNow, value: { currency: 'USD', minor: '1' } }; }],
    ['due-now evidence quote', (o: Offer) => { const p = o.options[0]; if (p && p.dueNow.kind === 'observed') p.dueNow = { ...p.dueNow, refs: [{ evidenceId: 'ev_checkout', quote: 'other words' }] }; }],
    ['repeating price', (o: Offer) => { const p = o.options[0]; if (p) p.recurring = { kind: 'unknown', missing: 'x', reason: 'y' }; }],
    ['fixed charges', (o: Offer) => { const p = o.options[0]; if (p) p.fixedCharges = { kind: 'unknown', missing: 'x', reason: 'y' }; }],
    ['merchant scope', (o: Offer) => { o.scope = { ...o.scope, merchantKey: 'another-merchant' }; }],
    ['plan scope', (o: Offer) => { o.scope = { ...o.scope, planId: 'another_plan' }; }],
    ['cancellation cutoff', (o: Offer) => { o.cancellation = { ...o.cancellation, cutoff: { kind: 'unknown', missing: 'x', reason: 'y' } }; }],
    ['cancellation processing', (o: Offer) => { o.cancellation = { ...o.cancellation, processing: { kind: 'unknown', missing: 'x', reason: 'y' } }; }],
    ['the saved option is missing', (o: Offer) => { const p = o.options[0]; if (p) p.id = 'renamed'; o.selectedOptionId = 'renamed'; }],
  ])('%s differs → mismatch (not comparable); the record itself still reads', (_name, f) => {
    const c = tamper(f);
    expect(savedOfferStatus(c)).toEqual({ ok: false, reason: 'mismatch' });
  });
});
