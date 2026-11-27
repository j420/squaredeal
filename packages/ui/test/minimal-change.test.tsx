// @vitest-environment jsdom
/**
 * F13 (critic-added clause): the plans checked are ranked minimal change first — fewest edits from
 * what the page shows, then a plan that works in every modeled case, then the lower known worst
 * total (unknown never as 0), then the earlier cancellation request, then a stable id. Real engine
 * outputs (planExits with searchOptions) on synthetic fixtures only.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { planExits, type EngineDecision, type PlanCandidate } from '@sd/engine';
import type { Offer } from '@sd/domain';
import { ExitPlan, exitPlanView, minimalChangeOrder } from '../src/index.js';
import { A_NOW, C_S, caseAIntent, caseAIntro, caseAOffer, caseAOneTime, caseCIntent, caseCOffer, obs } from '../../engine/test/fixtures.js';

afterEach(cleanup);

const offerA = (): Offer => caseAOffer({ optionsComplete: true, options: [{ ...caseAIntro(), label: 'Intro plan' }, { ...caseAOneTime(), label: 'One-time box' }] });
const shuffled = (d: EngineDecision, perm: (xs: PlanCandidate[]) => PlanCandidate[]): EngineDecision =>
  ({ ...d, planSearch: d.planSearch ? { ...d.planSearch, candidates: perm([...d.planSearch.candidates]) } : null });

describe('F13 minimal change ranking of the plans checked', () => {
  it('meal kit, complete option list: rows ordered by changes; the switch (1 change) after the 0-change plan; the table shows the count', () => {
    const offer = offerA();
    const d = planExits({ offer, intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    const v = exitPlanView(d, offer);
    const changes = v.candidates.map((c) => c.changes);
    expect(changes).toEqual([...changes].sort((a, b) => a - b));
    expect(v.candidates[0]?.text.startsWith('Buy the option shown')).toBe(true);
    const sw = v.candidates.findIndex((c) => c.text.startsWith('Switch to One-time box'));
    expect(sw).toBeGreaterThan(0);
    expect(v.candidates[sw]?.changes).toBeGreaterThanOrEqual(1);
    render(<ExitPlan decision={d} offer={offer} />);
    const table = screen.getByRole('table');
    expect([...table.querySelectorAll('thead th')].map((t) => t.textContent)).toEqual(['Plan', 'Result', 'Worst modeled total', 'Changes from the page']);
    expect([...table.querySelectorAll('tbody tr')].map((tr) => Number(tr.lastElementChild?.textContent))).toEqual(changes);
  });

  it('trial C: among plans with the same number of changes, a plan that works in every modeled case comes first, then the earlier request', () => {
    const offer = caseCOffer(obs('at_period_end', 'keep access until the trial ends'));
    const d = planExits({ offer, intent: caseCIntent(), now: C_S });
    const cands = [...(d.planSearch?.candidates ?? [])].sort(minimalChangeOrder);
    expect(cands.length).toBeGreaterThan(2);
    for (let i = 1; i < cands.length; i++) {
      const a = cands[i - 1]!, b = cands[i]!;
      expect(a.edits <= b.edits).toBe(true);
      if (a.edits === b.edits && a.robust !== b.robust) expect(a.robust).toBe(true);
    }
    // The first robust plan in the table is the engine's own recommendation (fewest edits, stable ties).
    expect(cands.find((c) => c.robust)?.plan).toEqual(d.planSearch?.recommended);
  });

  it('the order never depends on the engine’s candidate order (any permutation gives the same table)', () => {
    const offer = offerA();
    const d = planExits({ offer, intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    const base = JSON.stringify(exitPlanView(d, offer).candidates);
    fc.assert(fc.property(fc.integer(), (seed) => {
      const perm = (xs: PlanCandidate[]) => xs.map((x, i) => ({ x, k: (i * 2654435761 + seed) % 1000003 })).sort((p, q) => p.k - q.k).map((p) => p.x);
      expect(JSON.stringify(exitPlanView(shuffled(d, perm), offer).candidates)).toBe(base);
    }), { seed: 20261127, numRuns: 200 });
    expect(JSON.stringify(exitPlanView(shuffled(d, (xs) => xs.reverse()), offer).candidates)).toBe(base);
  });

  it('an unknown worst total is never ranked as 0: it comes after a known one with the same changes', () => {
    const mk = (id: string, worst: string | null): PlanCandidate => ({
      planId: id, plan: { optionId: 'o', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null }, edits: 1, robust: false,
      worstTotal: worst === null ? null : { currency: 'USD', minor: worst }, violated: [], unresolved: [], coverageComplete: true, worldIds: [],
    });
    expect([mk('a', null), mk('b', '999999'), mk('c', '0')].sort(minimalChangeOrder).map((c) => c.planId)).toEqual(['c', 'b', 'a']);
  });

  it('same changes: a plan that works in every modeled case ranks before a cheaper one that does not; exact ties fall back to the plan id', () => {
    const mk = (id: string, robust: boolean, worst: string): PlanCandidate => ({
      planId: id, plan: { optionId: 'o', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null }, edits: 1, robust,
      worstTotal: { currency: 'USD', minor: worst }, violated: robust ? [] : ['max_total'], unresolved: [], coverageComplete: true, worldIds: [],
    });
    expect([mk('cheap', false, '100'), mk('works', true, '5000')].sort(minimalChangeOrder).map((c) => c.planId)).toEqual(['works', 'cheap']);
    expect([mk('z', true, '100'), mk('a', true, '100')].sort(minimalChangeOrder).map((c) => c.planId)).toEqual(['a', 'z']);
    expect([mk('a', true, '100'), mk('z', true, '100')].sort(minimalChangeOrder).map((c) => c.planId)).toEqual(['a', 'z']);
  });
});
