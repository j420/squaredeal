/** F46 Commitment Portfolio (E tier): cross-receipt aggregation, currency partitions, overlapping cutoffs. */
import { describe, expect, it } from 'vitest';
import {
  EphemeralRecordStore, buildLedger, buildPortfolio, horizonAt, loadLedger, type LoadedReceipt,
} from '../src/index.js';
import { charge, variant } from './ledger-fixtures.js';

const NOW = '2026-12-10T00:00:00Z';
const DEC = horizonAt('month', NOW, 'UTC');
const A = 'rcpt_portaaaaaa01', B = 'rcpt_portbbbbbb01', C = 'rcpt_portcccccc01', E = 'rcpt_porteeeeee01';
const L = (receipt: LoadedReceipt['receipt'], events: LoadedReceipt['events'] = []): LoadedReceipt => ({ receipt, events, evidence: [] });
const portfolio = (ls: LoadedReceipt[], opts: { overlapWindowSec?: bigint } = {}) => buildPortfolio(buildLedger(ls, { now: NOW, horizon: DEC }), opts);

describe('F46 partitions', () => {
  it('sums observed charges per currency; USD and EUR are never combined', () => {
    const p = portfolio([
      L(variant({ id: A }), [charge(A, '2026-12-26T10:00:00Z', 999)]),
      L(variant({ id: B }), [charge(B, '2026-12-02T10:00:00Z', 1499)]),
      L(variant({ id: E, currency: 'EUR' }), [charge(E, '2026-12-26T10:00:00Z', 999, 'EUR')]),
    ]);
    expect(p.partitions.map((x) => [x.currency, x.charged])).toEqual([
      ['EUR', { currency: 'EUR', minor: '999' }],
      ['USD', { currency: 'USD', minor: '2498' }],
    ]);
  });

  it('a duplicate event is not double-counted across the portfolio', () => {
    const c = charge(A, '2026-12-26T10:00:00Z', 999);
    const p = portfolio([L(variant({ id: A }), [c, { ...c, id: 'evt_pdup0000001' }, c])]);
    expect(p.partitions[0]?.charged).toEqual({ currency: 'USD', minor: '999' });
  });

  it('one receipt with an unknown observed total makes the partition total null (never 0), naming the receipt', () => {
    const p = portfolio([
      L(variant({ id: A }), [charge(A, '2026-12-26T10:00:00Z', 999)]),
      L(variant({ id: B }), [charge(B, null, 1499)]),
      L(variant({ id: E, currency: 'EUR' }), [charge(E, '2026-12-26T10:00:00Z', 999, 'EUR')]),
    ]);
    const usd = p.partitions.find((x) => x.currency === 'USD');
    expect(usd?.charged).toBeNull();
    expect(usd?.unknown).toEqual([{ receiptId: B, reason: 'observed_figure_unknown' }]);
    expect(p.partitions.find((x) => x.currency === 'EUR')?.charged).toEqual({ currency: 'EUR', minor: '999' });
  });

  it('review WP5 a: a charge with no amount makes every partition unknown, including other receipts\' currencies', () => {
    const p = portfolio([
      L(variant({ id: A }), [charge(A, '2026-12-06T00:00:00Z', null)]),
      L(variant({ id: E, currency: 'EUR' }), [charge(E, '2026-12-26T10:00:00Z', 999, 'EUR')]),
    ]);
    expect(p.partitions.map((x) => [x.currency, x.charged])).toEqual([['EUR', null], ['USD', null]]);
    expect(p.partitions.find((x) => x.currency === 'EUR')?.unknown).toEqual([{ receiptId: A, reason: 'currency_unknown' }]);
    // Refunds were all known: an unknown-amount charge does not blank the refund totals.
    expect(p.partitions.map((x) => x.refunded?.minor)).toEqual(['0', '0']);
  });

  it('modeled figures are per receipt only: no partition field sums scenario figures', () => {
    const p = portfolio([L(variant({ id: A })), L(variant({ id: B }))]);
    const usd = p.partitions[0];
    expect(Object.keys(usd ?? {}).sort()).toEqual(['charged', 'currency', 'receipts', 'refunded', 'unknown']);
    expect(usd?.charged).toEqual({ currency: 'USD', minor: '0' }); // nothing observed yet
    expect(usd?.receipts.map((r) => r.modeled)).toEqual([
      { currency: 'USD', kind: 'exact', amount: { currency: 'USD', minor: '999' } },
      { currency: 'USD', kind: 'exact', amount: { currency: 'USD', minor: '999' } },
    ]);
  });

  it('an unreadable receipt makes every total unknown', () => {
    const rec = variant({ id: A });
    const p = buildPortfolio(buildLedger([L(rec)], { now: NOW, horizon: DEC, unreadable: [B] }));
    expect(p.partitions[0]).toMatchObject({ charged: null, refunded: null, unknown: [{ receiptId: B, reason: 'unreadable_record' }] });
  });
});

describe('F46 deadlines', () => {
  it('two cutoffs within 72 h are flagged as overlapping; a distant one is not; unknown cutoffs are listed', () => {
    const p = portfolio([
      L(variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' })),
      L(variant({ id: B, cutoffAt: '2027-01-12T12:00:00Z' })),
      L(variant({ id: C, cutoffAt: '2027-01-30T12:00:00Z' })),
      L(variant({ id: E, cutoffAt: 'unknown', currency: 'EUR' })),
    ]);
    expect(p.overlaps).toEqual([{ a: A, b: B, gapSec: String(48 * 3600) }]);
    expect(p.upcomingCutoffs.map((c) => c.receiptId)).toEqual([A, B, C]);
    expect(p.cutoffsUnknown).toEqual([E]);
  });

  it('the window is configurable and inclusive', () => {
    const ls = [L(variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' })), L(variant({ id: B, cutoffAt: '2027-01-13T12:00:00Z' }))];
    expect(portfolio(ls).overlaps).toEqual([{ a: A, b: B, gapSec: String(72 * 3600) }]);
    expect(portfolio(ls, { overlapWindowSec: 71n * 3600n }).overlaps).toEqual([]);
    expect(() => portfolio(ls, { overlapWindowSec: -1n })).toThrow(RangeError);
  });

  it('passed cutoffs are not upcoming', () => {
    const p = portfolio([L(variant({ id: A, cutoffAt: '2026-12-01T00:00:00Z' })), L(variant({ id: B, cutoffAt: '2026-12-02T00:00:00Z' }))]);
    expect(p.upcomingCutoffs).toEqual([]);
    expect(p.overlaps).toEqual([]);
  });

  it('a cutoff known only as a zone range uses its whole range (a possible overlap is not missed)', () => {
    // Zone not evidenced, month-end purchase: A's cutoff is [2027-02-28T10Z, 2027-03-01T10Z]. B is 71 h after
    // A's latest possible cutoff (95 h after its earliest): only the whole range reveals the overlap.
    const p = portfolio([L(variant({ id: A, zone: 'missing', cutoffPurchaseAt: '2026-11-30T10:00:00Z' })), L(variant({ id: B, cutoffAt: '2027-03-04T09:00:00Z' }))]);
    const a = p.upcomingCutoffs.find((c) => c.receiptId === A);
    expect(a?.exact).toBe(false);
    expect(p.overlaps).toEqual([{ a: A, b: B, gapSec: String(71 * 3600) }]);
  });
});

describe('F46 deletion recalculates', () => {
  it('deleting a receipt removes its observed charges, cutoff and overlap', async () => {
    const store = new EphemeralRecordStore('real');
    await store.saveReceipt(variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' }));
    await store.saveReceipt(variant({ id: B, cutoffAt: '2027-01-11T12:00:00Z' }));
    await store.appendEvent(charge(A, '2026-12-26T10:00:00Z', 999));
    await store.appendEvent(charge(B, '2026-12-26T10:00:00Z', 1499));
    const before = buildPortfolio(await loadLedger(store, { now: NOW, horizon: DEC }));
    expect(before.partitions[0]?.charged?.minor).toBe('2498');
    expect(before.overlaps.length).toBe(1);
    await store.deleteReceipt(B);
    const after = buildPortfolio(await loadLedger(store, { now: NOW, horizon: DEC }));
    expect(after.partitions[0]?.charged?.minor).toBe('999');
    expect(after.overlaps).toEqual([]);
    expect(after.upcomingCutoffs.map((c) => c.receiptId)).toEqual([A]);
  });
});
