/** F01 property: the witness-row consequence order is a strict total order, so ranking is invariant under input permutation. */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { compareWitnessRows, type WitnessRow } from '../src/index.js';

type R = WitnessRow & { metric: { edits: number; deltaSec: string } };
const CIDS = ['currency', 'max_total', 'recurrence', 'quantity', 'access', 'max_exit_fee'] as const;
const chargeArb: fc.Arbitrary<WitnessRow['charge']> = fc.oneof(
  fc.constant({ kind: 'unknown' as const }), fc.constant({ kind: 'none' as const }),
  fc.record({ cur: fc.constantFrom('USD', 'EUR', 'GBP'), minor: fc.bigInt({ min: 0n, max: 10n ** 15n }) })
    .map(({ cur, minor }) => ({ kind: 'known' as const, money: { currency: cur as 'USD', minor: minor.toString() } })),
);
const rowArb = (i: number): fc.Arbitrary<R> => fc.record({
  definite: fc.boolean(), charge: chargeArb, c: fc.constantFrom(...CIDS), edits: fc.integer({ min: 0, max: 3 }), dt: fc.bigInt({ min: 0n, max: 10n ** 12n }),
}).map(({ definite, charge, c, edits, dt }) => ({
  key: `${c}|w${i}`, constraintId: c, definite, word: '', requirement: '', changed: '', consequence: '', charge, quotes: [], assumptions: [],
  metric: { edits, deltaSec: dt.toString() },
}));
const rowsArb = fc.integer({ min: 0, max: 8 }).chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => rowArb(i))));

describe('F01 witness ranking properties', () => {
  it('R1: sorting any permutation of the rows gives the same order (stable ties, no input-order dependence)', () => {
    fc.assert(fc.property(rowsArb, fc.integer(), (rows, seed) => {
      const cmp = (a: R, b: R) => compareWitnessRows(a, b, 'USD');
      const sorted = [...rows].sort(cmp).map((r) => r.key);
      const shuffled = [...rows].map((r, i) => ({ r, k: (i * 2654435761 + seed) % 1000003 })).sort((x, y) => x.k - y.k).map((x) => x.r);
      expect(shuffled.sort(cmp).map((r) => r.key)).toEqual(sorted);
    }), { seed: 20261127, numRuns: 2000 });
  });

  it('R2: the comparator is antisymmetric and transitive; definite rows precede conditional ones; unknown precedes known within a certainty', () => {
    fc.assert(fc.property(rowArb(0), rowArb(1), rowArb(2), (a, b, c) => {
      const cmp = (x: R, y: R) => Math.sign(compareWitnessRows(x, y, 'USD'));
      expect(cmp(a, b)).toBe(-cmp(b, a));
      if (cmp(a, b) <= 0 && cmp(b, c) <= 0) expect(cmp(a, c)).toBeLessThanOrEqual(0);
      if (a.definite && !b.definite) expect(cmp(a, b)).toBe(-1);
      if (a.definite === b.definite && a.charge.kind === 'unknown' && b.charge.kind === 'known') expect(cmp(a, b)).toBe(-1);
      if (a.definite === b.definite && a.charge.kind === 'known' && b.charge.kind === 'known' && a.charge.money.currency === b.charge.money.currency
        && BigInt(a.charge.money.minor) > BigInt(b.charge.money.minor)) expect(cmp(a, b)).toBe(-1);
    }), { seed: 20261127, numRuns: 5000 });
  });
});
