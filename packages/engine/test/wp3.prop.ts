/**
 * WP3 properties (F04 value breakpoints, F13 discount dependency). Fixed seeds; synthetic generated
 * offers only. Breakpoints are checked against the `evaluate` grid itself: re-running the engine with
 * the budget / quantity set to threshold − 1, threshold, and random values must give exactly the step
 * function the breakpoints describe.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { DiscountDependency, Fact, Intent, Offer, Verdict } from '@sd/domain';
import { planExits, type EngineDecision, type ValueBreakpoint } from '../src/index.js';
import { choicesKey } from '../src/util.js';
import { NOW, caseArb, verify } from './gen.js';
import { usd } from './fixtures.js';

const SEED = 20261127;
const runs = (n: number) => ({ seed: SEED, numRuns: n });
const RANK: Record<Verdict, number> = { SAT: 0, UNK: 1, VIOL: 2 };

type Param = ValueBreakpoint['param'];
const cid = (p: Param) => (p === 'maxTotal' ? 'max_total' : 'quantity') as 'max_total' | 'quantity';
const withValue = (i: Intent, p: Param, v: bigint): Intent => (p === 'maxTotal'
  ? { ...i, maxTotal: usd(v) }
  : { ...i, quantity: { op: i.quantity?.op ?? 'le', n: Number(v) } });

/** Worst verdict of the constraint over one (plan, interpretation) group of a decision. */
function groupVerdict(d: EngineDecision, planId: string, interp: string, p: Param): Verdict | null {
  const ws = d.worlds.filter((w) => w.planId === planId && choicesKey(w.interpretation) === interp);
  if (ws.length === 0) return null;
  return ws.map((w) => w.constraints[cid(p)].verdict).reduce<Verdict>((a, v) => (RANK[v] > RANK[a] ? v : a), 'SAT');
}

/** Verdict predicted by the reported breakpoints of one group at value v (null when none reported). */
function predicted(bps: ValueBreakpoint[], v: bigint): Verdict | null {
  const s = [...bps].sort((a, b) => (BigInt(a.threshold) < BigInt(b.threshold) ? -1 : 1));
  if (s.length === 0) return null;
  let out: Verdict = (s[0] as ValueBreakpoint).below;
  for (const b of s) if (BigInt(b.threshold) <= v) out = b.above;
  return out;
}

const valueArb = (p: Param) => (p === 'maxTotal' ? fc.bigInt({ min: 0n, max: 200000n }) : fc.bigInt({ min: 0n, max: 12n }));

describe('F04 value breakpoints agree with the evaluate grid', () => {
  for (const p of ['maxTotal', 'quantity'] as const) {
    it(`${p}: every reported threshold flips exactly there; random values follow the step function; no floats`, () => {
      fc.assert(fc.property(caseArb, fc.array(valueArb(p), { minLength: 3, maxLength: 3 }), ({ offer, intent, cancel }, probes) => {
        fc.pre(p === 'maxTotal' ? intent.maxTotal !== undefined : intent.quantity !== undefined);
        const d = verify(offer, intent, cancel);
        const mine = d.valueBreakpoints.filter((b) => b.param === p);
        const groups = new Map<string, ValueBreakpoint[]>();
        for (const b of mine) {
          expect(b.threshold).toMatch(/^(0|[1-9]\d*)$/);
          expect(b.currency).toBe(p === 'maxTotal' ? intent.currency : null);
          const k = `${b.planId}\u0000${choicesKey(b.interpretation)}`;
          groups.set(k, [...(groups.get(k) ?? []), b]);
        }
        const nonMono = new Set(d.valueNonMonotone.filter((n) => n.param === p).map((n) => `${n.planId}\u0000${choicesKey(n.interpretation)}`));
        for (const [k, bps] of groups) {
          expect(nonMono.has(k)).toBe(false);
          const [planId, interp] = k.split('\u0000') as [string, string];
          for (const b of bps) {
            const t = BigInt(b.threshold);
            const below = verify(offer, withValue(intent, p, t - 1n), cancel);
            const above = verify(offer, withValue(intent, p, t), cancel);
            expect(below.worlds.map((w) => w.worldId)).toEqual(d.worlds.map((w) => w.worldId));
            expect(groupVerdict(below, planId, interp, p)).toBe(b.below);
            expect(groupVerdict(above, planId, interp, p)).toBe(b.above);
          }
          for (const v of probes) {
            const r = verify(offer, withValue(intent, p, v), cancel);
            expect(groupVerdict(r, planId, interp, p)).toBe(predicted(bps, v));
          }
        }
        // Groups with no breakpoint and no nonMonotone record: the verdict is constant over the probes.
        const interps = new Set(d.worlds.map((w) => `${w.planId}\u0000${choicesKey(w.interpretation)}`));
        for (const k of interps) {
          if (groups.has(k) || nonMono.has(k) || d.worlds.length >= 128) continue;
          const [planId, interp] = k.split('\u0000') as [string, string];
          const base = groupVerdict(d, planId, interp, p);
          for (const v of probes) expect(groupVerdict(verify(offer, withValue(intent, p, v), cancel), planId, interp, p)).toBe(base);
        }
      }), runs(p === 'maxTotal' ? 300 : 300));
    }, 600_000);
  }

  it('unknown never becomes zero: a breakpoint into SAT for the budget only where every world in the group has a known total', () => {
    fc.assert(fc.property(caseArb, ({ offer, intent, cancel }) => {
      fc.pre(intent.maxTotal !== undefined);
      const d = verify(offer, intent, cancel);
      for (const b of d.valueBreakpoints.filter((x) => x.param === 'maxTotal' && x.above === 'SAT')) {
        const ws = d.worlds.filter((w) => w.planId === b.planId && choicesKey(w.interpretation) === choicesKey(b.interpretation));
        for (const w of ws) expect(w.total).not.toBeNull();
        // ...and the threshold is the largest known total of the group (the worst case), never below it.
        const max = ws.reduce((a, w) => (w.total && BigInt(w.total.minor) > a ? BigInt(w.total.minor) : a), 0n);
        expect(BigInt(b.threshold)).toBe(max);
      }
    }), runs(400));
  }, 600_000);
});

describe('F13 unknown discount dependency never yields a recommendation of that option', () => {
  const depArb: fc.Arbitrary<Fact<DiscountDependency>> = fc.constantFrom<Fact<DiscountDependency>>(
    { kind: 'unknown', missing: 'discount', reason: 'gen' },
    { kind: 'conflict', refs: [{ evidenceId: 'ev_gen', quote: 'a' }, { evidenceId: 'ev_gen', quote: 'b' }], reason: 'gen' },
  );
  it('plan search over options: no robust plan and no recommendation uses the dependent option', () => {
    fc.assert(fc.property(caseArb, depArb, fc.constantFrom('o1', 'o2'), ({ offer, intent }, dep, target) => {
      fc.pre(offer.options.some((o) => o.id === target));
      const o: Offer = { ...offer, options: offer.options.map((x) => (x.id === target ? { ...x, discountDependency: dep } : x)) };
      const d = planExits({ offer: o, intent, now: NOW, searchOptions: true, clarify: false });
      expect(d.planSearch?.recommended?.optionId).not.toBe(target);
      expect(d.planSearch?.ties.some((t) => t.optionId === target)).toBe(false);
      for (const c of d.planSearch?.candidates ?? []) if (c.plan.optionId === target) { expect(c.robust).toBe(false); expect(c.worstTotal).toBeNull(); }
      // Verifying the as-selected plan of the dependent option is never SUPPORTED either.
      if (target === o.selectedOptionId) expect(verify(o, intent, null).state).not.toBe('SUPPORTED_IN_MODEL');
    }), runs(300));
  }, 600_000);
});
