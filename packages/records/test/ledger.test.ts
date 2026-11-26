/**
 * F38 My Subscriptions ledger (E tier). Synthetic fictional receipts; saved decisions come from the
 * real pure engine (fixtures.ts). Stores: EphemeralRecordStore and the encrypted store over
 * fake-indexeddb (the same unit harness store.test.ts uses; the real-browser proof is separate).
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  EphemeralRecordStore, buildLedger, filterLedgerRows, horizonAt, loadLedger, openEncryptedStore, shiftHorizon, ZONE_SHIFT_SEC,
  type LoadedReceipt, type LedgerRow,
} from '../src/index.js';
import { epochSec, seconds } from '@sd/domain';
import { evaluate } from '@sd/engine';
import { createReceiptRecord } from '../src/index.js';
import { PURCHASE, intentOf, introOption, obs, offerOf, usd } from './fixtures.js';
import { charge, evt, variant } from './ledger-fixtures.js';

const NOW = '2026-12-10T00:00:00Z';
const DEC = horizonAt('month', NOW, 'UTC');
const A = 'rcpt_ledgeraaaa01', B = 'rcpt_ledgerbbbb01';
const loaded = (receipt: LoadedReceipt['receipt'], events: LoadedReceipt['events'] = []): LoadedReceipt => ({ receipt, events, evidence: [] });
const row = (l: LoadedReceipt, h = DEC): LedgerRow => {
  const r = buildLedger([l], { now: NOW, horizon: h }).rows[0];
  if (!r) throw new Error('no row');
  return r;
};

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });

describe('horizons', () => {
  it('month and year windows are half-open calendar windows in an explicit zone', () => {
    expect(DEC).toMatchObject({ kind: 'month', start: '2026-12-01T00:00:00Z', end: '2027-01-01T00:00:00Z', zone: 'UTC' });
    const y = horizonAt('year', NOW, 'Asia/Kolkata');
    expect(y).toMatchObject({ start: '2025-12-31T18:30:00Z', end: '2026-12-31T18:30:00Z' });
    expect(shiftHorizon(DEC, 1)).toMatchObject({ start: '2027-01-01T00:00:00Z', end: '2027-02-01T00:00:00Z' });
    expect(shiftHorizon(DEC, -12).start).toBe('2025-12-01T00:00:00Z');
  });
});

describe('F38 row: next known charge, cutoff, modeled vs observed', () => {
  it('evidenced zone: next charge and cutoff are exact instants from the saved model', () => {
    const r = row(loaded(variant({ id: A })));
    expect(r.nextCharge).toEqual({ kind: 'known', at: '2026-12-26T10:00:00Z', earliest: '2026-12-26T10:00:00Z', latest: '2026-12-26T10:00:00Z', exact: true, amount: { currency: 'USD', minor: '999' } });
    expect(r.cutoff).toMatchObject({ kind: 'known', earliest: '2027-02-26T10:00:00Z', latest: '2027-02-26T10:00:00Z', exact: true, passed: 'no' });
    // effective on request, strict "before": the latest request that counts is one second earlier.
    expect(r.cutoff.kind === 'known' && r.cutoff.latestSafeRequest).toBe('2027-02-26T09:59:59Z');
    expect(r.modeled).toEqual([{ currency: 'USD', kind: 'exact', amount: { currency: 'USD', minor: '999' } }]);
    expect(r.observed).toEqual([{ currency: 'USD', charged: { currency: 'USD', minor: '0' }, refunded: { currency: 'USD', minor: '0' }, chargeCount: 0, refundCount: 0, unknown: [] }]);
  });

  it('yearly view: modeled charges over the calendar year; a year past the saved period is unknown, not zero', () => {
    const y2026 = horizonAt('year', NOW, 'UTC');
    expect(row(loaded(variant({ id: A })), y2026).modeled).toEqual([{ currency: 'USD', kind: 'exact', amount: { currency: 'USD', minor: '1998' } }]);
    expect(row(loaded(variant({ id: A })), shiftHorizon(y2026, 1)).modeled).toEqual([{ currency: 'USD', kind: 'unknown', reasons: ['outside_saved_period'] }]);
  });

  it('one-time purchase: no further charge in the saved period (not "unknown", not invented)', () => {
    const r = row(loaded(variant({ id: B, kind: 'onetime' })));
    expect(r.nextCharge).toEqual({ kind: 'none_in_saved_period', until: '2027-11-26T00:00:00Z' });
  });

  it('unevidenced merchant zone: cutoff is the earliest over all zones; model figures are unknown (incomplete)', () => {
    // Mid-month purchase: "3 months after purchase" lands on the same instant in every zone (exact).
    expect(row(loaded(variant({ id: A, zone: 'missing' }))).cutoff).toMatchObject({ exact: true, earliest: '2027-02-26T10:00:00Z' });
    // Month-end purchase: day clamping differs by zone, so the cutoff is a range; the earliest is used.
    const r = row(loaded(variant({ id: A, zone: 'missing', cutoffPurchaseAt: '2026-11-30T10:00:00Z' })));
    expect(r.cutoff).toMatchObject({ kind: 'known', exact: false, earliest: '2027-02-28T10:00:00Z', latest: '2027-03-01T10:00:00Z' });
    if (r.cutoff.kind !== 'known') return;
    expect(epochSec(r.cutoff.latest) - epochSec(r.cutoff.earliest)).toBeLessThanOrEqual(ZONE_SHIFT_SEC);
    expect(r.nextCharge).toEqual({ kind: 'unknown', reason: 'saved_terms_incomplete' });
    expect(r.modeled).toEqual([{ currency: 'USD', kind: 'unknown', reasons: ['saved_terms_incomplete'] }]);
  });

  it('review WP5 regression: within the zone allowance a charge that may have happened is not shown as next', () => {
    // 30-day periods in seconds, merchant zone not evidenced (coverage is complete: seconds need no zone).
    const DAY = 86400;
    const opt = introOption();
    opt.fixedCharges = obs({ amount: usd(999), count: 2, period: seconds(30 * DAY), first: { kind: 'after_purchase', offset: seconds(30 * DAY) } }, 'first 3 months');
    opt.recurring = obs({ amount: usd(1499), period: seconds(30 * DAY), first: { kind: 'after_purchase', offset: seconds(90 * DAY) } }, 'then monthly');
    const offer = offerOf(opt, opt.id, 'missing');
    offer.cancellation.cutoff = obs({ kind: 'after_purchase', offset: seconds(80 * DAY) }, 'cancel before');
    const intent = intentOf();
    const decision = evaluate({ offer, intent, now: PURCHASE, clarify: false });
    const rec = createReceiptRecord({ receiptId: 'rcpt_reviewsec0001', createdAt: PURCHASE, merchantLabel: 'Fictional Streams', planLabel: 'Plus', offer, intent, decision });
    expect(rec.decision.coverageComplete).toBe(true);
    expect(rec.decision.zoneEvidenced).toBe(false);
    const at = (now: string) => buildLedger([loaded(rec)], { now, horizon: horizonAt('month', now, 'UTC') }).rows[0]?.nextCharge;
    // 2 h after the modeled 2026-12-26T10:00Z charge: it may or may not have happened.
    expect(at('2026-12-26T12:00:00Z')).toEqual({ kind: 'unknown', reason: 'possible_charge_not_certain' });
    // 27 h before it: also inside the allowance (it may already have happened).
    expect(at('2026-12-25T07:00:00Z')).toEqual({ kind: 'unknown', reason: 'possible_charge_not_certain' });
    // Clear of the allowance on both sides: the next charge is known, with its possible range.
    expect(at('2026-12-28T12:00:00Z')).toMatchObject({ kind: 'known', at: '2027-01-25T10:00:00Z', exact: false, amount: { currency: 'USD', minor: '999' } });
    expect(at('2026-12-20T00:00:00Z')).toMatchObject({ kind: 'known', at: '2026-12-26T10:00:00Z', earliest: '2026-12-25T07:00:00Z' });
  });

  it('review WP5 a: a charge with no amount is not assumed to be in the receipt currency', () => {
    const r = row(loaded(variant({ id: A }), [charge(A, '2026-12-05T00:00:00Z', 500, 'EUR'), charge(A, '2026-12-06T00:00:00Z', null)]));
    expect(r.observed.map((o) => [o.currency, o.charged])).toEqual([['EUR', null], ['USD', null]]);
    expect(r.observed.every((o) => o.unknown.includes('currency_unknown'))).toBe(true);
  });

  it('unknown cutoff shows as unknown with the reason', () => {
    expect(row(loaded(variant({ id: A, cutoffAt: 'unknown' }))).cutoff).toEqual({ kind: 'unknown', reason: 'not_stated' });
  });

  it('a duplicate event is not double-counted (same dedupeKey + content, other id; and exact replay)', () => {
    const c = charge(A, '2026-12-26T10:00:00Z', 999);
    const dup = { ...c, id: 'evt_ldup0000001', observedAt: '2026-12-29T00:00:00Z' };
    const r = row(loaded(variant({ id: A }), [c, dup, c]));
    expect(r.observed[0]).toMatchObject({ charged: { currency: 'USD', minor: '999' }, chargeCount: 1 });
  });

  it('out-of-order events give the same row', () => {
    const evs = [charge(A, '2026-12-26T10:00:00Z', 999), charge(A, '2026-12-02T10:00:00Z', 500), evt(A, { eventType: 'CANCEL_REQUEST_OBSERVED', occurredAt: '2026-12-03T00:00:00Z' })];
    expect(row(loaded(variant({ id: A }), [...evs].reverse()))).toEqual(row(loaded(variant({ id: A }), evs)));
  });

  it('a superseding correction replaces the charge it corrects', () => {
    const c = charge(A, '2026-12-26T10:00:00Z', 9999);
    const fix = charge(A, '2026-12-26T10:00:00Z', 999, 'USD', { supersedes: c.id, observedAt: '2026-12-30T00:00:00Z' });
    expect(row(loaded(variant({ id: A }), [fix, c])).observed[0]?.charged).toEqual({ currency: 'USD', minor: '999' });
  });

  it('unknown amount or unknown date makes the observed total unknown (null), never 0', () => {
    const amt = row(loaded(variant({ id: A }), [charge(A, '2026-12-26T10:00:00Z', null), charge(A, '2026-12-05T10:00:00Z', 100)]));
    expect(amt.observed[0]).toMatchObject({ charged: null, unknown: ['amount_unknown', 'currency_unknown'] });
    expect(amt.observedCurrencyUnknown).toEqual({ charges: ['amount_unknown'], refunds: [] });
    const date = row(loaded(variant({ id: A }), [charge(A, null, 999)]));
    expect(date.observed[0]).toMatchObject({ charged: null, unknown: ['date_unknown'] });
    // Outside the horizon with a known date: does not affect this month.
    const out = row(loaded(variant({ id: A }), [charge(A, '2026-11-26T10:00:00Z', null)]));
    expect(out.observed[0]?.charged).toEqual({ currency: 'USD', minor: '0' });
  });

  it('conflicting reports under one key support no figure', () => {
    const c = charge(A, '2026-12-26T10:00:00Z', 999, 'USD', { dedupeKey: 'same' });
    const other = charge(A, '2026-12-26T10:00:00Z', 1499, 'USD', { dedupeKey: 'same' });
    expect(row(loaded(variant({ id: A }), [c, other])).observed[0]).toMatchObject({ charged: null, unknown: ['conflicting_reports'] });
  });

  it('currencies are never combined: a EUR report on a USD receipt is its own partition', () => {
    const r = row(loaded(variant({ id: A }), [charge(A, '2026-12-26T10:00:00Z', 999), charge(A, '2026-12-27T10:00:00Z', 500, 'EUR')]));
    expect(r.observed.map((o) => [o.currency, o.charged?.minor])).toEqual([['EUR', '500'], ['USD', '999']]);
  });

  it('refunds are listed separately, never netted against charges', () => {
    const r = row(loaded(variant({ id: A }), [charge(A, '2026-12-26T10:00:00Z', 999), evt(A, { eventType: 'REFUND_OBSERVED', occurredAt: '2026-12-27T00:00:00Z', amount: { currency: 'USD', minor: '999' } })]));
    expect(r.observed[0]).toMatchObject({ charged: { minor: '999' }, refunded: { minor: '999' } });
  });

  it('reported cancellation is carried as a report, with flags from deriveStatus', () => {
    const r = row(loaded(variant({ id: A }), [evt(A, { eventType: 'CANCEL_REQUEST_OBSERVED', occurredAt: '2026-12-03T00:00:00Z' })]));
    expect(r.reported).toEqual({ cancelRequest: true, cancelConfirmationSeen: false });
    expect(r.flags).toContain('CANCEL_REQUESTED');
  });

  it('two copies of one receipt merge events; copies that disagree are unreadable, not guessed', () => {
    const rec = variant({ id: A });
    const c = charge(A, '2026-12-26T10:00:00Z', 999);
    const l = buildLedger([loaded(rec, [c]), loaded(rec, [c])], { now: NOW, horizon: DEC });
    expect(l.rows[0]?.observed[0]?.chargeCount).toBe(1);
    const bad = buildLedger([loaded(rec), loaded({ ...rec, merchantLabel: 'Another label' })], { now: NOW, horizon: DEC });
    expect(bad).toMatchObject({ rows: [], unreadable: [A] });
  });

  it('filter by currency', () => {
    const l = buildLedger([loaded(variant({ id: A })), loaded(variant({ id: B, currency: 'EUR' }))], { now: NOW, horizon: DEC });
    expect(filterLedgerRows(l.rows, { currency: 'EUR' }).map((r) => r.receiptId)).toEqual([B]);
    expect(filterLedgerRows(l.rows, {}).length).toBe(2);
  });
});

describe('F38 refresh and deletion from a RecordStore', () => {
  async function exercise(store: Awaited<ReturnType<typeof openEncryptedStore>>) {
    await store.saveReceipt(variant({ id: A }));
    await store.saveReceipt(variant({ id: B, currency: 'EUR' }));
    const first = await loadLedger(store, { now: NOW, horizon: DEC });
    expect(first.rows.map((r) => r.receiptId)).toEqual([A, B]);
    expect(first.rows[0]?.observed[0]?.charged?.minor).toBe('0');
    const c = charge(A, '2026-12-26T10:00:00Z', 999);
    await store.appendEvent(c);
    expect(await store.appendEvent(c)).toBe('duplicate');
    const second = await loadLedger(store, { now: NOW, horizon: DEC });
    expect(second.rows[0]?.observed[0]?.charged?.minor).toBe('999');
    await store.deleteReceipt(A);
    const third = await loadLedger(store, { now: NOW, horizon: DEC });
    expect(third.rows.map((r) => r.receiptId)).toEqual([B]);
    return third;
  }

  it('EphemeralRecordStore: reload reflects appends; deleting a receipt recalculates', async () => {
    await exercise(new EphemeralRecordStore('real'));
  });

  it('encrypted store (fake-indexeddb): same ledger after close and reopen', async () => {
    const s1 = await openEncryptedStore({ db: 'sd-private' });
    const after = await exercise(s1);
    s1.close();
    const s2 = await openEncryptedStore({ db: 'sd-private' });
    expect(await loadLedger(s2, { now: NOW, horizon: DEC })).toEqual(after);
    s2.close();
  });

  it('a receipt that fails to load is listed as unreadable', async () => {
    const store = new EphemeralRecordStore('real');
    await store.saveReceipt(variant({ id: A }));
    const broken = Object.assign(Object.create(store) as EphemeralRecordStore, {
      listReceiptIds: async () => [A, B],
      loadReceipt: (id: string) => store.loadReceipt(id),
    });
    const l = await loadLedger(broken, { now: NOW, horizon: DEC });
    expect(l.rows.map((r) => r.receiptId)).toEqual([A]);
    expect(l.unreadable).toEqual([B]);
  });
});
