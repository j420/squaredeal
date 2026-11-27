/**
 * F02 FutureLab input handling in the pure engine (synthetic fixtures). Invalid request times are
 * rejected with typed reasons before any arithmetic; a request at or after the end of the period
 * being checked is a valid input with pinned semantics (nothing inside the horizon changes), not a
 * silent rewrite of the plan.
 */
import { describe, expect, it } from 'vitest';
import { EngineInputError, evaluate } from '../src/index.js';
import { B_NOW, caseBIntent, caseBOffer, caseBPlan } from './fixtures.js';

const run = (cancelRequestAt: unknown, purchaseAt: unknown = B_NOW) => evaluate({
  offer: caseBOffer(), intent: caseBIntent(), now: B_NOW,
  plans: [{ ...caseBPlan(), purchaseAt, cancelRequestAt } as ReturnType<typeof caseBPlan>],
});
const issuesOf = (fn: () => unknown): string[] => {
  try { fn(); } catch (e) { if (e instanceof EngineInputError) return e.issues; throw e; }
  return [];
};

describe('F02: invalid FutureLab input is rejected by the engine', () => {
  it.each([
    ['not a time', 'next tuesday'],
    ['impossible calendar date', '2026-02-30T12:00:00Z'],
    ['impossible clock time', '2026-12-02T24:00:00Z'],
    ['sub-second precision', '2026-12-02T12:00:00.500Z'],
    ['non-UTC offset', '2026-12-02T12:00:00+05:30'],
    ['missing zone', '2026-12-02T12:00:00'],
    ['number instead of a string', 1764676800],
  ])('cancel request time: %s → EngineInputError naming cancelRequestAt', (_label, value) => {
    const issues = issuesOf(() => run(value));
    expect(issues).toContain('plans[0].cancelRequestAt: invalid instant');
  });

  it('a request one second before purchase is rejected; at the purchase second it is accepted', () => {
    expect(issuesOf(() => run('2026-11-25T23:59:59Z'))).toContain('plans[0].cancelRequestAt: before purchase');
    expect(issuesOf(() => run(B_NOW))).toEqual([]);
  });

  it('a purchase time before now, or a horizon that ends at the purchase, is rejected', () => {
    expect(issuesOf(() => run(null, '2026-11-25T23:59:59Z'))).toContain('plans[0].purchaseAt: before now');
    expect(issuesOf(() => run(null, caseBIntent().horizonEnd))).toContain('plans[0]: horizon ends before purchase');
  });

  it('a request at or after the horizon end is valid and changes nothing inside the horizon (no definite saving claimed)', () => {
    const none = run(null);
    const h = caseBIntent().horizonEnd;
    for (const late of [h, '2031-01-01T00:00:00Z']) {
      const d = run(late);
      expect(d.state).toBe(none.state);
      // Late requests open more readings (effective-on, processing delay); every one of them has
      // exactly the in-horizon outcome of not cancelling at all.
      const outcome = (w: (typeof d.worlds)[number]) => JSON.stringify([w.total, w.lowerBound, w.cashflows.map((c) => [c.at, c.amount, c.kind])]);
      expect(new Set(d.worlds.map(outcome))).toEqual(new Set(none.worlds.map(outcome)));
      // The plan is the one asked about: the late request is kept, never silently dropped or moved.
      expect(d.worlds.every((w) => w.plan.cancelRequestAt === late)).toBe(true);
    }
  });
});
