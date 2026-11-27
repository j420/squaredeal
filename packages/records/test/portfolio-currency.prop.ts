/**
 * F46 properties (synthetic receipts from the real engine):
 *  1. Portfolio totals are never summed across currencies: changing every amount in one currency
 *     (observed events and saved scenarios) never changes another currency's partition totals.
 *  2. Contingent (possible-charge) figures never move a partition total and stay per receipt:
 *     scaling every possible charge changes each receipt's contingent range only.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { ReceiptEvent } from '@sd/domain';
import { buildLedger, buildPortfolio, horizonAt, type LoadedReceipt, type Portfolio, type ReceiptRecord } from '../src/index.js';
import { variant } from './ledger-fixtures.js';
import { contingentReceipt } from './contingent-fixtures.js';

const NOW = '2027-02-01T00:00:00Z';
const FEB = horizonAt('month', '2027-02-10T00:00:00Z', 'UTC');
const IDS = ['rcpt_pcurpaaa0001', 'rcpt_pcurpbbb0001', 'rcpt_pcurpccc0001', 'rcpt_pcurpddd0001', 'rcpt_pcurpeee0001'] as const;
const day = (d: number) => new Date(Date.UTC(2027, 0, 20) + d * 43_200_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

type G = { receipts: { kind: 'plain' | 'contingent'; eur: boolean }[]; events: { r: number; refund: boolean; occ: number | null; amount: number | null; eur: boolean }[] };
const genArb = fc.record({
  receipts: fc.array(fc.record({ kind: fc.constantFrom('plain' as const, 'contingent' as const), eur: fc.boolean() }), { minLength: 1, maxLength: IDS.length }),
  events: fc.array(fc.record({ r: fc.nat({ max: IDS.length - 1 }), refund: fc.boolean(), occ: fc.option(fc.integer({ min: 0, max: 60 }), { nil: null, freq: 8 }), amount: fc.option(fc.constantFrom(1, 999, 1499, 2500), { nil: null, freq: 10 }), eur: fc.boolean() }), { maxLength: 20 }),
}) as fc.Arbitrary<G>;

const toEur = (r: ReceiptRecord): ReceiptRecord => JSON.parse(JSON.stringify(r).replaceAll('"USD"', '"EUR"')) as ReceiptRecord;
const scaleCur = (minor: string, cur: string, target: string, k: bigint) => (cur === target ? String(BigInt(minor) * k) : minor);

function materialize(g: G, scale: { currency: 'USD' | 'EUR'; k: bigint } | null, possibleK = 1n): LoadedReceipt[] {
  return g.receipts.map((x, i) => {
    const id = IDS[i] as string;
    let r = x.kind === 'plain' ? variant({ id }) : contingentReceipt(id);
    if (x.eur) r = toEur(r);
    r = structuredClone(r);
    for (const w of r.decision.worlds) {
      for (const c of w.cashflows) if (scale) c.amount.minor = scaleCur(c.amount.minor, c.amount.currency, scale.currency, scale.k);
      for (const u of w.uncertainCharges) if (u.amount) u.amount.minor = String(BigInt(scale ? scaleCur(u.amount.minor, u.amount.currency, scale.currency, scale.k) : u.amount.minor) * possibleK);
    }
    const events = g.events.filter((e) => e.r === i).map((e, j): ReceiptEvent => {
      const cur = e.eur ? 'EUR' : 'USD';
      return {
        id: `evt_c${String(i)}${String(j).padStart(7, '0')}`, receiptId: id, eventType: e.refund ? 'REFUND_OBSERVED' : 'CHARGE_OBSERVED',
        occurredAt: e.occ === null ? null : day(e.occ), observedAt: day(70), source: 'user_report', evidenceIds: [],
        amount: e.amount === null ? null : { currency: cur, minor: scale ? scaleCur(String(e.amount), cur, scale.currency, scale.k) : String(e.amount) },
        planLabel: null, dedupeKey: `u${String(i)}_${String(j)}`, supersedes: null,
      };
    });
    return { receipt: r, events, evidence: [] };
  });
}
const portfolio = (ls: LoadedReceipt[]): Portfolio => buildPortfolio(buildLedger(ls, { now: NOW, horizon: FEB }));
const totals = (p: Portfolio, c: string) => p.partitions.filter((x) => x.currency === c).map((x) => ({ charged: x.charged, refunded: x.refunded, unknown: x.unknown }));

describe('F46 property: currencies are never combined', () => {
  it('scaling every amount in one currency leaves the other currency’s partition totals unchanged', () => {
    fc.assert(fc.property(genArb, fc.constantFrom('USD' as const, 'EUR' as const), fc.bigInt({ min: 2n, max: 7n }), (g, cur, k) => {
      const other = cur === 'USD' ? 'EUR' : 'USD';
      const base = portfolio(materialize(g, null));
      const scaled = portfolio(materialize(g, { currency: cur, k }));
      expect(totals(scaled, other)).toEqual(totals(base, other));
      for (const p of scaled.partitions) for (const v of [p.charged, p.refunded]) if (v) expect(v.currency).toBe(p.currency);
    }), { numRuns: 200 });
  });
});

describe('F46 property: possible charges stay per receipt', () => {
  it('scaling every possible charge changes per-receipt contingent ranges only, never a partition total', () => {
    fc.assert(fc.property(genArb, fc.bigInt({ min: 2n, max: 9n }), (g, k) => {
      const base = portfolio(materialize(g, null));
      const bigger = portfolio(materialize(g, null, k));
      for (const c of ['USD', 'EUR']) expect(totals(bigger, c)).toEqual(totals(base, c));
      const his = (p: Portfolio) => p.partitions.flatMap((x) => x.receipts.map((r) => (r.contingent?.kind === 'range' ? BigInt(r.contingent.hi.minor) : null)));
      const b0 = his(base), b1 = his(bigger);
      b0.forEach((h, i) => expect(b1[i]).toBe(h === null ? null : h * k));
    }), { numRuns: 150 });
  });
});
