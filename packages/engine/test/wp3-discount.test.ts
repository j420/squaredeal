/** F13 option-to-discount dependency (WP3). Synthetic fictional fixtures; oracle answers here only. */
import { describe, expect, it } from 'vitest';
import type { DiscountDependency, Fact } from '@sd/domain';
import { EngineInputError, evaluate, planExits, trueTotal } from '../src/index.js';
import { A_NOW, addOn, alts, caseAIntent, caseAIntro, caseAOffer, caseAOneTime, conflict, na, obs, unk } from './fixtures.js';

const withDep = (dep: Fact<DiscountDependency>, addOns = [addOn('subscribe', { amount: obs({ currency: 'USD', minor: '0' } as const, 'free'), initiallySelected: false })]) =>
  caseAOffer({ options: [caseAIntro(), caseAOneTime({ discountDependency: dep })], addOns });

describe('F13 discount dependency: unknown never yields a switch', () => {
  it('baseline: no dependency recorded → $30 budget recommends the $26.99 one-time option', () => {
    const p = planExits({ offer: caseAOffer(), intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    expect(p.planSearch?.recommended?.optionId).toBe('onetime');
  });

  for (const [name, dep] of [['unknown', unk<DiscountDependency>('discount condition')], ['conflict', conflict<DiscountDependency>()]] as const) {
    it(`dependency ${name} → UNRESOLVED, no recommendation, gap names the dependency, total null (never 2699)`, () => {
      const p = planExits({ offer: withDep(dep), intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
      expect(p.state).toBe('UNRESOLVED');
      expect(p.planSearch?.recommended).toBeNull();
      const one = p.planSearch?.candidates.filter((c) => c.plan.optionId === 'onetime') ?? [];
      expect(one.length).toBeGreaterThan(0);
      for (const c of one) { expect(c.robust).toBe(false); expect(c.worstTotal).toBeNull(); }
      const field = 'option:onetime.discountDependency';
      expect(p.coverage.gaps).toContainEqual(name === 'conflict' ? { kind: 'conflict', field } : { kind: 'missing_field', field });
      const v = evaluate({ offer: withDep(dep), intent: caseAIntent(3000), now: A_NOW, plans: [{ optionId: 'onetime', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null }] });
      expect(v.state).toBe('UNRESOLVED');
      expect(v.worlds[0]?.total).toBeNull();
      expect(v.worlds[0]?.constraints.max_total.verdict).toBe('UNK');
    });
  }

  it('alternatives (which add-on?) are treated as unknown: no recommendation', () => {
    const dep = alts<DiscountDependency>([['a', { kind: 'requires_add_on', addOnId: 'subscribe' }, 'wording'], ['b', { kind: 'requires_add_on', addOnId: 'other' }, 'wording']]);
    const addOns = [addOn('subscribe', { initiallySelected: false }), addOn('other', { initiallySelected: false })];
    const p = planExits({ offer: withDep(dep, addOns), intent: caseAIntent(10000), now: A_NOW, searchOptions: true });
    expect(p.planSearch?.recommended?.optionId).not.toBe('onetime');
    expect(p.planSearch?.candidates.filter((c) => c.plan.optionId === 'onetime').every((c) => !c.robust)).toBe(true);
  });

  it('determinate dependency: met only with the add-on in the plan; the plan without it has an unknown price', () => {
    const dep = obs<DiscountDependency>({ kind: 'requires_add_on', addOnId: 'subscribe' }, '$26.99 with Subscribe & Save');
    const o = withDep(dep);
    const without = evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW, plans: [{ optionId: 'onetime', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null }] });
    expect(without.state).toBe('UNRESOLVED');
    expect(without.worlds[0]?.total).toBeNull();
    const withIt = evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW, plans: [{ optionId: 'onetime', addOnIds: ['subscribe'], purchaseAt: A_NOW, cancelRequestAt: null }] });
    expect(withIt.state).toBe('SUPPORTED_IN_MODEL');
    expect(withIt.worlds[0]?.total).toEqual({ currency: 'USD', minor: '2699' });
    const p = planExits({ offer: o, intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    expect(p.planSearch?.recommended).toMatchObject({ optionId: 'onetime', addOnIds: ['subscribe'] });
  });

  it('evidenced no dependency (not_applicable) behaves as before', () => {
    const p = planExits({ offer: withDep(na('no conditions apply')), intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    expect(p.planSearch?.recommended?.optionId).toBe('onetime');
  });

  it('trueTotal: unknown dependency → due now null and the dependency listed as unknown', () => {
    const t = trueTotal({ offer: { ...withDep(unk()), selectedOptionId: 'onetime' }, intent: caseAIntent(3000), now: A_NOW });
    expect(t.dueNow).toBeNull();
    expect(t.unknowns).toContain('option:onetime.discountDependency');
  });

  it('validation: a dependency on an add-on that is not on the offer is rejected', () => {
    const dep = obs<DiscountDependency>({ kind: 'requires_add_on', addOnId: 'ghost' });
    expect(() => evaluate({ offer: withDep(dep), intent: caseAIntent(3000), now: A_NOW })).toThrow(EngineInputError);
    const bad = obs({ kind: 'percent_off', addOnId: 'subscribe' } as unknown as DiscountDependency);
    expect(() => evaluate({ offer: withDep(bad), intent: caseAIntent(3000), now: A_NOW })).toThrow(EngineInputError);
  });
});
