/** F04 amount / quantity breakpoints (WP3): oracle cases. Synthetic fictional fixtures. */
import { describe, expect, it } from 'vitest';
import { money } from '@sd/domain';
import { evaluate, planExits } from '../src/index.js';
import { A_NOW, caseAIntent, caseAIntro, caseAOffer, caseAOneTime, intent, obs, offer, option, unk, usd } from './fixtures.js';

const onetime = { optionId: 'onetime', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null };
const intro = { optionId: 'intro', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null };
const strip = (d: ReturnType<typeof evaluate>) => d.valueBreakpoints.map((b) => ({ param: b.param, threshold: b.threshold, below: b.below, above: b.above, currency: b.currency }));

describe('F04 budget breakpoints', () => {
  it('$26.99 one-time: budget below 2699 violates, from 2699 holds (exact minor-unit tick)', () => {
    const d = evaluate({ offer: caseAOffer(), intent: intent({ maxTotal: usd(2500) }), now: A_NOW, plans: [onetime] });
    expect(strip(d)).toEqual([{ param: 'maxTotal', threshold: '2699', below: 'VIOL', above: 'SAT', currency: 'USD' }]);
    // The grid agrees at the reported boundary.
    const at = (m: number) => evaluate({ offer: caseAOffer(), intent: intent({ maxTotal: usd(m) }), now: A_NOW, plans: [onetime] }).worlds[0]?.constraints.max_total.verdict;
    expect([at(2698), at(2699), at(2700)]).toEqual(['VIOL', 'SAT', 'SAT']);
  });

  it('intro box: 999 + 2 × 2999 = 6997 is the threshold', () => {
    const d = evaluate({ offer: caseAOffer(), intent: intent({ maxTotal: usd(2500), recurrencePolicy: 'recurring_ok' }), now: A_NOW, plans: [intro] });
    expect(strip(d)).toEqual([{ param: 'maxTotal', threshold: '6997', below: 'VIOL', above: 'SAT', currency: 'USD' }]);
  });

  it('unknown component: below the known part violates, above it is unknown — never SAT (unknown is not zero)', () => {
    const o = caseAOffer({ options: [caseAIntro(), caseAOneTime({ extraFees: unk('shipping') })] });
    const d = evaluate({ offer: o, intent: intent({ maxTotal: usd(2500) }), now: A_NOW, plans: [onetime] });
    expect(strip(d)).toEqual([{ param: 'maxTotal', threshold: '2699', below: 'VIOL', above: 'UNK', currency: 'USD' }]);
  });

  it('currency mismatch: no budget breakpoint at all', () => {
    const eur = offer({ options: [option('one', { dueNow: obs(money('EUR', 2699n)) })] });
    const d = evaluate({ offer: eur, intent: intent({ maxTotal: usd(2500) }), now: A_NOW });
    expect(d.valueBreakpoints).toEqual([]);
    expect(d.valueNonMonotone).toEqual([]);
  });

  it('no budget set → no budget breakpoint (the intent is never changed)', () => {
    const i = intent({});
    const d = evaluate({ offer: caseAOffer(), intent: i, now: A_NOW, plans: [onetime] });
    expect(d.valueBreakpoints).toEqual([]);
    expect(i.maxTotal).toBeUndefined();
  });

  it('plan query reports one budget breakpoint per evaluated plan', () => {
    const d = planExits({ offer: caseAOffer(), intent: caseAIntent(2500), now: A_NOW, searchOptions: true });
    const byPlan = Object.fromEntries(d.valueBreakpoints.filter((b) => b.param === 'maxTotal').map((b) => [b.planId, b.threshold]));
    expect(byPlan).toEqual({ 'intro+[]@2026-11-26T00:00:00Z>never': '6997', 'onetime+[]@2026-11-26T00:00:00Z>never': '2699' });
  });
});

describe('F04 quantity breakpoints', () => {
  const q = (op: 'eq' | 'le' | 'ge', n: number) => evaluate({ offer: caseAOffer(), intent: intent({ quantity: { op, n }, recurrencePolicy: 'recurring_ok' }), now: A_NOW, plans: [intro] });
  it('le: intro has 3 boxes → n < 3 violates, n ≥ 3 holds', () => {
    expect(strip(q('le', 1))).toEqual([{ param: 'quantity', threshold: '3', below: 'VIOL', above: 'SAT', currency: null }]);
  });
  it('ge: n ≤ 3 holds, from 4 violates', () => {
    expect(strip(q('ge', 1))).toEqual([{ param: 'quantity', threshold: '4', below: 'SAT', above: 'VIOL', currency: null }]);
  });
  it('eq: verdict flips twice → nonMonotone, no breakpoint', () => {
    const d = q('eq', 1);
    expect(d.valueBreakpoints).toEqual([]);
    expect(d.valueNonMonotone.map((n) => [n.param, n.sequence.filter((s) => s.verdict === 'SAT').map((s) => s.value)])).toEqual([['quantity', ['3']]]);
  });
  it('unknown quantity → no quantity breakpoint', () => {
    const o = caseAOffer({ options: [{ ...caseAIntro(), quantity: unk<number>() }, caseAOneTime()] });
    const d = evaluate({ offer: o, intent: intent({ quantity: { op: 'le', n: 1 }, recurrencePolicy: 'recurring_ok' }), now: A_NOW, plans: [intro] });
    expect(d.valueBreakpoints).toEqual([]);
  });
});
