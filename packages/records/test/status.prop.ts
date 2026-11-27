/** F17 property: derivation is invariant under permutation and duplication of the event multiset. */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { ReceiptEvent } from '@sd/domain';
import { deriveStatus } from '../src/index.js';
import { RID, receiptFor } from './fixtures.js';

const TYPES = ['OFFER_OBSERVED', 'SELECTION_VERIFIED', 'PURCHASE_REPORTED', 'CONFIRMATION_OBSERVED', 'CANCEL_REQUEST_OBSERVED', 'CANCEL_EFFECTIVE_OBSERVED', 'CHARGE_OBSERVED', 'REFUND_OBSERVED', 'CORRECTION_RECORDED'] as const;
const day = (d: number) => new Date(Date.UTC(2026, 10, 26) + d * 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z');

const eventsArb = fc.array(fc.record({
  type: fc.constantFrom(...TYPES),
  occ: fc.option(fc.integer({ min: 0, max: 200 }), { nil: null }),
  obsDay: fc.integer({ min: 0, max: 220 }),
  source: fc.constantFrom('observed', 'user_report', 'simulated'),
  amount: fc.option(fc.constantFrom(999, 1499, 2000), { nil: null }),
  key: fc.integer({ min: 0, max: 12 }),
  sup: fc.option(fc.integer({ min: 0, max: 30 }), { nil: null }),
}), { maxLength: 30 }).map((rows) => rows.map((r, i): ReceiptEvent => ({
  id: `evt_p${String(i).padStart(7, '0')}`, receiptId: RID, eventType: r.type, occurredAt: r.occ === null ? null : day(r.occ),
  observedAt: day(r.obsDay), source: r.source as ReceiptEvent['source'], evidenceIds: [],
  amount: r.amount === null ? null : { currency: 'USD', minor: String(r.amount) }, planLabel: r.amount === null ? null : 'Plus monthly',
  dedupeKey: `k${r.key}`, supersedes: r.sup === null ? null : `evt_p${String(r.sup).padStart(7, '0')}`,
})));

describe('F17 property: permutation and duplication invariance', () => {
  const receipt = receiptFor('intro');
  it('same derived status for any permutation with duplicates (with and without receipt)', () => {
    fc.assert(fc.property(eventsArb, fc.integer(), fc.array(fc.nat(), { maxLength: 10 }), (events, seed, dupIdx) => {
      const shuffled = fc.sample(fc.shuffledSubarray(events, { minLength: events.length, maxLength: events.length }), { numRuns: 1, seed })[0] ?? [];
      const dups = events.length === 0 ? [] : dupIdx.map((i) => events[i % events.length] as ReceiptEvent);
      for (const opts of [{}, { receipt }, { mode: 'demo' as const }]) {
        expect(deriveStatus([...shuffled, ...dups], opts)).toEqual(deriveStatus(events, opts));
      }
    }), { numRuns: 300 });
  });
  it('completion is only ever advanced by a non-simulated CANCEL_EFFECTIVE_OBSERVED', () => {
    fc.assert(fc.property(eventsArb, (events) => {
      const s = deriveStatus(events);
      if (s.flags.includes('CANCEL_EFFECTIVE_OBSERVED')) {
        expect(s.timeline.concat(s.timeUnknown).some((t) => t.event.eventType === 'CANCEL_EFFECTIVE_OBSERVED' && t.supersededBy === null && t.event.source !== 'simulated')).toBe(true);
      }
      expect(s.flags.includes('CANCEL_REQUESTED') && s.flags.includes('CANCEL_EFFECTIVE_OBSERVED')).toBe(false);
    }), { numRuns: 300 });
  });
  it('review M-1 chains: along a linear correction chain, exactly the base is in effect iff the chain length is even', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 12 }), (n) => {
      // base E, then C1 ⊃ E, C2 ⊃ C1, …, Cn ⊃ C(n-1): withdrawals alternate the effect of E
      const base: ReceiptEvent = { id: 'evt_chain00000', receiptId: RID, eventType: 'CANCEL_REQUEST_OBSERVED', occurredAt: day(1), observedAt: day(1), source: 'observed', evidenceIds: [], amount: null, planLabel: null, dedupeKey: 'base', supersedes: null };
      const chain: ReceiptEvent[] = [base];
      for (let i = 1; i <= n; i++) chain.push({ ...base, id: `evt_chain${String(i).padStart(5, '0')}`, eventType: 'CORRECTION_RECORDED', occurredAt: null, observedAt: day(1 + i), dedupeKey: `c${i}`, supersedes: chain[i - 1]!.id });
      const flags = deriveStatus(chain).flags;
      expect(flags.includes('CANCEL_REQUESTED')).toBe(n % 2 === 0);
    }), { numRuns: 50 });
  });
});

describe('review WP5 property: repeated user reports are idempotent', () => {
  const receipt = receiptFor('intro');
  const KINDS = ['CANCEL_REQUEST_OBSERVED', 'CANCEL_EFFECTIVE_OBSERVED'] as const;
  // Same keying as the panel's userReportEvent: kind + date (or "date_not_given"); fresh id and recording time per click.
  const report = (kind: (typeof KINDS)[number], occ: number | null, copy: number, i: number): ReceiptEvent => ({
    id: `evt_r${String(i).padStart(3, '0')}c${String(copy).padStart(3, '0')}`, receiptId: RID, eventType: kind,
    occurredAt: occ === null ? null : day(occ), observedAt: day(150 + copy), source: 'user_report', evidenceIds: [],
    amount: null, planLabel: null, dedupeKey: `user:${kind}:${occ === null ? 'date_not_given' : day(occ)}`, supersedes: null,
  });
  it('k ≥ 1 copies of each report derive the same flags, cancellation time, deadline and number of entries as one copy', () => {
    fc.assert(fc.property(fc.array(fc.record({ kind: fc.constantFrom(...KINDS), occ: fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }), copies: fc.integer({ min: 1, max: 4 }) }), { maxLength: 6 }),
      (specs) => {
        const once = specs.map((x, i) => report(x.kind, x.occ, 0, i));
        const many = specs.flatMap((x, i) => Array.from({ length: x.copies }, (_, c) => report(x.kind, x.occ, c, i)));
        const a = deriveStatus(once, { receipt }), b = deriveStatus(many, { receipt });
        expect(b.flags).toEqual(a.flags);
        expect(b.cancelEffectiveAt).toEqual(a.cancelEffectiveAt);
        expect(b.deadline).toEqual(a.deadline);
        expect(b.timeline.length + b.timeUnknown.length).toBe(a.timeline.length + a.timeUnknown.length);
        expect(b.warnings.filter((w) => w.kind === 'dedupe_conflict')).toEqual([]);
      }), { numRuns: 300 });
  });
});
