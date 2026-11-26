/**
 * F38/F46 properties over synthetic receipts and event logs:
 *  1. Order invariance: the ledger and portfolio depend only on the multiset of receipts and events
 *     (permuting receipts and events, duplicating events and splitting a log across copies of one
 *     receipt changes nothing).
 *  2. A portfolio total is never a sum of scenario maxima: partition totals are unchanged when the
 *     saved scenarios are replaced by larger ones, and equal an independent observed-only oracle.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { ReceiptEvent } from '@sd/domain';
import { buildLedger, buildPortfolio, horizonAt, type LoadedReceipt, type ReceiptRecord } from '../src/index.js';
import { variant } from './ledger-fixtures.js';

const NOW = '2026-12-10T00:00:00Z';
const DEC = horizonAt('month', NOW, 'UTC');
const IDS = ['rcpt_propaaaa0001', 'rcpt_propbbbb0001', 'rcpt_propcccc0001', 'rcpt_propdddd0001'] as const;
const day = (d: number) => new Date(Date.UTC(2026, 10, 20) + d * 3_600_000 * 12).toISOString().replace(/\.\d{3}Z$/, 'Z');

const receiptArb = fc.record({
  idx: fc.integer({ min: 0, max: IDS.length - 1 }),
  eur: fc.boolean(),
  cutoff: fc.option(fc.integer({ min: 30, max: 120 }), { nil: null }),
});
const eventArb = fc.record({
  r: fc.integer({ min: 0, max: IDS.length - 1 }),
  type: fc.constantFrom('CHARGE_OBSERVED', 'CHARGE_OBSERVED', 'REFUND_OBSERVED', 'CANCEL_REQUEST_OBSERVED'),
  occ: fc.option(fc.integer({ min: 0, max: 80 }), { nil: null, freq: 8 }),
  amount: fc.option(fc.constantFrom(999, 1499, 2000, 1), { nil: null, freq: 8 }),
  eur: fc.boolean(),
  key: fc.integer({ min: 0, max: 40 }),
});

type Gen = { receipts: { idx: number; eur: boolean; cutoff: number | null }[]; events: { r: number; type: ReceiptEvent['eventType']; occ: number | null; amount: number | null; eur: boolean; key: number }[] };

function materialize(g: Gen, uniqueKeys = false): LoadedReceipt[] {
  // One saved receipt per id (first generated settings win): copies that disagree are a separate case.
  const recs = new Map<number, ReceiptRecord>();
  for (const x of g.receipts) {
    if (recs.has(x.idx)) continue;
    recs.set(x.idx, variant({ id: IDS[x.idx] as string, currency: x.eur ? 'EUR' : 'USD', ...(x.cutoff === null ? {} : { cutoffAt: day(x.cutoff) }) }));
  }
  const events = g.events.filter((e) => recs.has(e.r)).map((e, i): ReceiptEvent => ({
    id: `evt_q${String(i).padStart(8, '0')}`, receiptId: IDS[e.r] as string, eventType: e.type, occurredAt: e.occ === null ? null : day(e.occ),
    observedAt: day(90 + (i % 7)), source: 'user_report', evidenceIds: [],
    amount: e.type === 'CANCEL_REQUEST_OBSERVED' || e.amount === null ? null : { currency: e.eur ? 'EUR' : 'USD', minor: String(e.amount) },
    planLabel: null, dedupeKey: uniqueKeys ? `u${i}` : `k${e.key}`, supersedes: null,
  }));
  return [...recs.values()].map((receipt) => ({ receipt, events: events.filter((e) => e.receiptId === receipt.receiptId), evidence: [] }));
}

const build = (ls: readonly LoadedReceipt[]) => {
  const ledger = buildLedger(ls, { now: NOW, horizon: DEC });
  return { ledger, portfolio: buildPortfolio(ledger) };
};

const genArb = fc.record({ receipts: fc.array(receiptArb, { minLength: 1, maxLength: 6 }), events: fc.array(eventArb, { maxLength: 24 }) }) as fc.Arbitrary<Gen>;

describe('F38/F46 property: order invariance', () => {
  it('permuting receipts/events, duplicating events and splitting logs across copies never changes the result', () => {
    fc.assert(fc.property(genArb, fc.integer(), fc.array(fc.nat(), { maxLength: 8 }), (g, seed, dupIdx) => {
      const ls = materialize(g);
      const expected = build(ls);
      const rand = fc.sample(fc.array(fc.nat(), { minLength: 64, maxLength: 64 }), { numRuns: 1, seed })[0] ?? [];
      const shuffle = <T>(xs: readonly T[], off: number): T[] => xs.map((x, i) => [rand[(i + off) % rand.length] ?? 0, i, x] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((t) => t[2]);
      const permuted: LoadedReceipt[] = [];
      shuffle(ls, 3).forEach((l, i) => {
        const evs = shuffle(l.events, i);
        const dups = evs.length === 0 ? [] : dupIdx.map((k) => evs[k % evs.length] as ReceiptEvent);
        const cut = (rand[i] ?? 0) % (evs.length + 1);
        // Split the log across two copies of the same saved receipt, with duplicated events.
        permuted.push({ ...l, events: [...evs.slice(0, cut), ...dups] }, { ...l, receipt: structuredClone(l.receipt), events: evs.slice(cut) });
      });
      expect(build(shuffle(permuted, 11))).toEqual(expected);
    }), { numRuns: 150 });
  });
});

/** A saved receipt whose scenarios are replaced: the original plus a world charging `k`× every modeled amount. */
function withBiggerScenario(r: ReceiptRecord, k: bigint): ReceiptRecord {
  const w = r.decision.worlds[0];
  if (!w) return r;
  const big = { ...structuredClone(w), worldId: `${w.worldId}~big`, cashflows: w.cashflows.map((c) => ({ ...c, id: `${c.id}~big`, amount: { ...c.amount, minor: String(BigInt(c.amount.minor) * k) } })) };
  return { ...r, decision: { ...r.decision, worlds: [w, big] } };
}

describe('F46 property: a portfolio total is never a sum of scenario maxima', () => {
  it('partition totals ignore saved scenarios and equal the observed-only oracle', () => {
    fc.assert(fc.property(genArb, fc.bigInt({ min: 2n, max: 9n }), (g, k) => {
      const ls = materialize(g, true);
      const base = build(ls).portfolio;
      const widened = build(ls.map((l) => ({ ...l, receipt: withBiggerScenario(l.receipt, k) }))).portfolio;
      // Per-receipt modeled figures do change (they are ranges now) …
      const modeled = (p: typeof base) => p.partitions.flatMap((x) => x.receipts.map((r) => r.modeled));
      if (ls.length > 0) expect(modeled(widened)).not.toEqual(modeled(base));
      // … but no partition total moves: only observed cash flows are summed.
      const totals = (p: typeof base) => p.partitions.map((x) => ({ c: x.currency, charged: x.charged, refunded: x.refunded, unknown: x.unknown }));
      expect(totals(widened)).toEqual(totals(base));

      // Independent oracle over the generated observations (unique keys: no dedupe/conflicts).
      const hs = Date.parse(DEC.start), he = Date.parse(DEC.end);
      for (const part of base.partitions) {
        let sum = 0n, unknown = false;
        for (const l of ls) for (const e of l.events) {
          if (e.eventType !== 'CHARGE_OBSERVED') continue;
          const t = e.occurredAt === null ? null : Date.parse(e.occurredAt);
          if (t !== null && (t < hs || t >= he)) continue;
          // No amount = no currency: it could be in any partition (review WP5 a).
          if (e.amount === null) { unknown = true; continue; }
          if (e.amount.currency !== part.currency) continue;
          if (t === null) unknown = true; else sum += BigInt(e.amount.minor);
        }
        expect(part.charged).toEqual(unknown ? null : { currency: part.currency, minor: sum.toString() });
        // The partition never carries a value built from modeled maxima.
        const maxSum = part.receipts.reduce((s, r) => s + (r.modeled?.kind === 'range' ? BigInt(r.modeled.hi.minor) : r.modeled?.kind === 'exact' ? BigInt(r.modeled.amount.minor) : 0n), 0n);
        if (maxSum !== sum) expect(part.charged?.minor).not.toBe(maxSum.toString());
      }
    }), { numRuns: 150 });
  });
});
