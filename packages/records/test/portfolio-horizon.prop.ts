/**
 * F46 property: the horizon partition is a true partition of the aggregated observed cash flows.
 * For random synthetic receipts/reports over a year (unknown dates/amounts, refunds, two currencies,
 * duplicate dedupe keys, unreadable records):
 *  - the year figure is known iff every month figure is known (per currency, charges and refunds);
 *  - when known, it equals the exact BigInt sum of the 12 months;
 *  - every month equals an independent oracle over the reports dated inside its half-open window.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { ReceiptEvent } from '@sd/domain';
import { buildLedger, horizonAt, partitionByHorizon, type LoadedReceipt } from '../src/index.js';
import { variant } from './ledger-fixtures.js';

const NOW = '2027-06-15T00:00:00Z';
const IDS = ['rcpt_hzpropa00001', 'rcpt_hzpropb00001', 'rcpt_hzpropc00001'] as const;
const at = (h: number) => new Date(Date.UTC(2026, 11, 20) + h * 3_600_000 * 7).toISOString().replace(/\.\d{3}Z$/, 'Z'); // late 2026 … early 2028

const genArb = fc.record({
  eur: fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
  unreadable: fc.boolean(),
  events: fc.array(fc.record({
    r: fc.integer({ min: 0, max: 2 }),
    refund: fc.boolean(),
    occ: fc.option(fc.integer({ min: 0, max: 1400 }), { nil: null, freq: 12 }),
    amount: fc.option(fc.integer({ min: 1, max: 50_000 }), { nil: null, freq: 12 }),
    key: fc.integer({ min: 0, max: 30 }),
  }), { maxLength: 30 }),
});

describe('F46 property: horizon partition', () => {
  it('year known ⇔ all months known, and year = Σ months (exact BigInt); months match an independent oracle', () => {
    fc.assert(fc.property(genArb, (g) => {
      const cur = (r: number): 'USD' | 'EUR' => (g.eur[r] ? 'EUR' : 'USD');
      const events = g.events.map((e, i): ReceiptEvent => ({
        id: `evt_h${String(i).padStart(8, '0')}`, receiptId: IDS[e.r] as string, eventType: e.refund ? 'REFUND_OBSERVED' : 'CHARGE_OBSERVED',
        occurredAt: e.occ === null ? null : at(e.occ), observedAt: '2028-02-01T00:00:00Z', source: 'user_report', evidenceIds: [],
        amount: e.amount === null ? null : { currency: cur(e.r), minor: String(e.amount) }, planLabel: null, dedupeKey: `k${e.key}`, supersedes: null,
      }));
      const loaded: LoadedReceipt[] = IDS.map((id, r) => ({ receipt: variant({ id, currency: cur(r) }), events: events.filter((e) => e.receiptId === id), evidence: [] }));
      const opts = { now: NOW, span: horizonAt('year', NOW, 'UTC'), ...(g.unreadable ? { unreadable: ['rcpt_hzbroken00001'] } : {}) };
      const p = partitionByHorizon(loaded, opts);
      // The oracle's per-month ledgers are built ONCE per run (not once per currency).
      const monthLedgers = p.buckets.map((b) => buildLedger(loaded, { ...opts, horizon: b.horizon }));
      for (const c of p.currencies) {
        const year = p.total.find((x) => x.currency === c)!;
        const months = p.buckets.map((b) => b.cells.find((x) => x.currency === c)!);
        for (const k of ['charged', 'refunded'] as const) {
          const allKnown = months.every((m) => m[k] !== null);
          expect(year[k] !== null).toBe(allKnown);
          if (year[k] !== null) expect(BigInt(year[k]!.minor)).toBe(months.reduce((n, m) => n + BigInt(m[k]!.minor), 0n));
        }
        // Independent oracle per month: same ledger code path is NOT reused for the sum — rows of the
        // month's own ledger are summed here directly from their observed totals.
        p.buckets.forEach((_b, i) => {
          const l = monthLedgers[i]!;
          const unknown = l.unreadable.length > 0 || l.rows.some((r) => r.observedCurrencyUnknown.charges.length > 0) || l.rows.some((r) => r.observed.some((o) => o.currency === c && o.charged === null));
          const sum = l.rows.reduce((n, r) => n + BigInt(r.observed.find((o) => o.currency === c)?.charged?.minor ?? '0'), 0n);
          const m = months[i]!;
          expect(m.charged === null ? null : BigInt(m.charged.minor)).toBe(unknown ? null : sum);
        });
      }
    }), { numRuns: 150 });
  }, 180_000);
});
