/**
 * F46 contingent stream: possible charges named by the saved model are shown per receipt as a
 * range from zero and never summed across receipts (no joint maximum). Saved decisions come from
 * the real pure engine (fixtures.ts receiptFor); synthetic fictional data only.
 */
import { describe, expect, it } from 'vitest';
import { buildLedger, buildPortfolio, contingentInHorizon, horizonAt, type LoadedReceipt, type ReceiptRecord } from '../src/index.js';
import { contingentReceipt } from './contingent-fixtures.js';
import { charge, variant } from './ledger-fixtures.js';

const NOW = '2026-12-10T00:00:00Z';
const FEB = horizonAt('month', '2027-02-10T00:00:00Z', 'UTC');
const DEC = horizonAt('month', NOW, 'UTC');
const L = (receipt: ReceiptRecord, events: LoadedReceipt['events'] = []): LoadedReceipt => ({ receipt, events, evidence: [] });

describe('contingentInHorizon (F46)', () => {
  it('possible renewals in the month: a range from $0 to the possible amount, flagged as not an upper limit', () => {
    const r = contingentReceipt('rcpt_contaaaaaa01');
    expect(r.decision.worlds.some((w) => w.uncertainCharges.length > 0)).toBe(true);
    expect(contingentInHorizon(r, FEB)).toEqual([{ currency: 'USD', kind: 'range', lo: { currency: 'USD', minor: '0' }, hi: { currency: 'USD', minor: '1499' }, count: 1, complete: false }]);
  });

  it('a complete saved model with no possible charges: range 0 to 0, complete', () => {
    expect(contingentInHorizon(variant({ id: 'rcpt_contbbbbbb01' }), DEC)).toEqual([{ currency: 'USD', kind: 'range', lo: { currency: 'USD', minor: '0' }, hi: { currency: 'USD', minor: '0' }, count: 0, complete: true }]);
  });

  it('no saved model, a period past the saved one, or a possible charge without an amount → unknown', () => {
    const r = contingentReceipt('rcpt_contcccccc01');
    expect(contingentInHorizon({ ...r, decision: { ...r.decision, state: 'STALE' } }, FEB)).toEqual([{ currency: 'USD', kind: 'unknown', reasons: ['no_saved_model'] }]);
    expect(contingentInHorizon(r, horizonAt('year', '2027-06-01T00:00:00Z', 'UTC'))).toEqual([{ currency: 'USD', kind: 'unknown', reasons: ['outside_saved_period'] }]);
    const noAmount = structuredClone(r);
    for (const w of noAmount.decision.worlds) for (const u of w.uncertainCharges) u.amount = null;
    expect(contingentInHorizon(noAmount, FEB)).toEqual([{ currency: 'USD', kind: 'unknown', reasons: ['possible_charge_amount_unknown'] }]);
  });
});

describe('portfolio: contingent figures stay per receipt (F46)', () => {
  it('two receipts with possible charges: each keeps its own range, no partition value is their sum', () => {
    const a = contingentReceipt('rcpt_contdddddd01'), b = contingentReceipt('rcpt_conteeeeee01');
    const ledger = buildLedger([L(a, [charge(a.receiptId, '2027-02-05T10:00:00Z', 500)]), L(b)], { now: '2027-02-01T00:00:00Z', horizon: FEB });
    const p = buildPortfolio(ledger);
    const usd = p.partitions.find((x) => x.currency === 'USD');
    expect(usd?.receipts.map((x) => [x.receiptId, x.contingent])).toEqual([
      [a.receiptId, { currency: 'USD', kind: 'range', lo: { currency: 'USD', minor: '0' }, hi: { currency: 'USD', minor: '1499' }, count: 1, complete: false }],
      [b.receiptId, { currency: 'USD', kind: 'range', lo: { currency: 'USD', minor: '0' }, hi: { currency: 'USD', minor: '1499' }, count: 1, complete: false }],
    ]);
    // Only the observed charge is summed; the joint maximum (2 × 14.99 = 29.98) appears nowhere.
    expect(usd?.charged).toEqual({ currency: 'USD', minor: '500' });
    expect(JSON.stringify(p)).not.toContain('"2998"');
    expect(JSON.stringify(p)).not.toContain('"3498"');
    expect(Object.keys(usd ?? {}).sort()).toEqual(['charged', 'currency', 'receipts', 'refunded', 'unknown']);
  });
});
