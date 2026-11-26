/** F31 True Total, F10 exit fees, F04 non-monotone, F15, caps, unsupported, STALE, determinism, validation. */
import { describe, expect, it } from 'vitest';
import { calendarDays, money } from '@sd/domain';
import { EngineInputError, evaluate, planExits, reconcileExpectations, trueTotal } from '../src/index.js';
import {
  A_NOW, B_NOW, F10_NOW, addOn, caseAIntent, caseAOffer, caseBIntent, caseBOffer, caseBPlan, f10Intent, f10Offer, intent, obs,
  offer, option, unk, usd,
} from './fixtures.js';

describe('F31 True Total', () => {
  it('999 + 2×2999 = 6997 minimum committed; due now 999; horizon labelled', () => {
    const t = trueTotal({ offer: caseAOffer(), intent: caseAIntent(), now: A_NOW });
    expect(t.dueNow).toEqual(usd(999));
    expect(t.minimumCommitted).toEqual(usd(6997));
    expect(t.projectedToHorizon).toEqual(usd(6997));
    expect(t.unknowns).toEqual([]);
    expect(t.horizon).toEqual({ from: A_NOW, to: '2027-01-01T00:00:00Z', label: '26 Nov 2026, 00:00 UTC to 1 Jan 2027, 00:00 UTC (end exclusive)' });
  });

  it('a selected optional add-on is reflected in due now and the projection, not in the minimum', () => {
    const o = caseAOffer({ addOns: [addOn('giftwrap')] });
    const t = trueTotal({ offer: o, intent: caseAIntent(), now: A_NOW });
    expect(t.dueNow).toEqual(usd(1499));
    expect(t.minimumCommitted).toEqual(usd(6997));
    expect(t.projectedToHorizon).toEqual(usd(7497));
    const mandatory = trueTotal({ offer: caseAOffer({ addOns: [addOn('fee', { optional: obs(false) })] }), intent: caseAIntent(), now: A_NOW });
    expect(mandatory.minimumCommitted).toEqual(usd(7497));
  });

  it('unknown tax is listed as unknown, never 0', () => {
    const o = caseAOffer({ options: [option('intro', { ...caseAOffer().options[0], extraFees: unk('tax') })] });
    const t = trueTotal({ offer: o, intent: caseAIntent(), now: A_NOW });
    expect(t.dueNow).toBeNull();
    expect(t.minimumCommitted).toBeNull();
    expect(t.projectedToHorizon).toBeNull();
    expect(t.unknowns).toContain('option:intro.extraFees');
    expect(t.components.find((c) => c.field === 'option:intro.extraFees')?.amount).toBeNull();
  });

  it('currency mismatch (intent EUR vs offer USD): currency VIOL, no arithmetic across currencies', () => {
    const i = { ...caseAIntent(), currency: 'EUR' as const, maxTotal: money('EUR', 2500n) };
    const d = evaluate({ offer: caseAOffer(), intent: i, now: A_NOW });
    expect(d.state).toBe('VIOLATION_FOUND');
    expect(d.worlds[0]?.constraints.currency.verdict).toBe('VIOL');
    expect(d.witnesses.find((w) => w.constraintId === 'currency')?.definite).toBe(true);
    expect(d.worlds[0]?.constraints.max_total.verdict).toBe('UNK');
    const t = trueTotal({ offer: caseAOffer(), intent: i, now: A_NOW });
    expect(t.currencyMismatch).toBe(true);
    expect(t.currency).toBe('USD');
  });

  it('mixed currencies inside one offer are a currency violation and the total is null', () => {
    const o = caseAOffer({ options: [option('intro', { ...caseAOffer().options[0], extraFees: obs(money('EUR', 100n)) })] });
    const d = evaluate({ offer: o, intent: caseAIntent(), now: A_NOW });
    expect(d.worlds[0]?.constraints.currency.verdict).toBe('VIOL');
    expect(d.worlds[0]?.total).toBeNull();
  });
});

describe('F10 minimum term with 50% remaining-charge exit fee', () => {
  const total = (cancelAt: string, o = f10Offer()) => {
    const d = evaluate({ offer: o, intent: f10Intent(), now: F10_NOW, plans: [{ optionId: 'monthly', addOnIds: [], purchaseAt: F10_NOW, cancelRequestAt: cancelAt }] });
    return d.worlds[0];
  };
  it('exit after 1 paid month: 2000 + 11000 = 13000', () => {
    const w = total('2027-01-16T00:00:00Z');
    expect(w?.total).toEqual(usd(13000));
    expect(w?.exitFee).toMatchObject({ kind: 'known', amount: usd(11000) });
  });
  it('exit after 6 paid months: 12000 + 6000 = 18000', () => expect(total('2027-06-16T00:00:00Z')?.total).toEqual(usd(18000)));
  it('exit after 12 paid months: 24000, no fee', () => {
    const w = total('2027-12-16T00:00:00Z');
    expect(w?.total).toEqual(usd(24000));
    expect(w?.exitFee).toEqual({ kind: 'none' });
  });
  it('missing fee trigger (minimum term unknown) → total unknown', () => {
    const w = total('2027-01-16T00:00:00Z', f10Offer({ minimumTermPeriods: unk('minimum term') }));
    expect(w?.total).toBeNull();
    expect(w?.exitFee).toEqual({ kind: 'unknown', dependsOn: ['option:monthly.minimumTermPeriods'] });
  });
  it('missing fee formula → total unknown; lower bound kept internally', () => {
    const w = total('2027-01-16T00:00:00Z', f10Offer({ exitFee: unk('fee') }));
    expect(w?.total).toBeNull();
    expect(w?.lowerBound).toEqual(usd(2000));
  });
  it('maxExitFee constraint uses the computed fee', () => {
    const d = evaluate({ offer: f10Offer(), intent: { ...f10Intent(), maxExitFee: usd(10000) }, now: F10_NOW, plans: [{ optionId: 'monthly', addOnIds: [], purchaseAt: F10_NOW, cancelRequestAt: '2027-01-16T00:00:00Z' }] });
    expect(d.worlds[0]?.constraints.max_exit_fee.verdict).toBe('VIOL');
  });
});

describe('F04 non-monotone outcome: no breakpoint / global minimum claim', () => {
  it('fixed exit fee larger than a period charge makes the budget verdict non-monotone in the delay', () => {
    const now = '2026-11-26T00:00:00Z';
    const o = offer({
      options: [option('daily', {
        recurring: obs({ amount: usd(1000), period: calendarDays(1), first: { kind: 'after_purchase', offset: calendarDays(1) } }),
        minimumTermPeriods: obs(2), exitFee: obs({ kind: 'fixed' as const, amount: usd(1500) }),
      })],
      cancellation: {
        effectiveOn: obs<'request' | 'completion'>('completion'), processing: obs({ maxSec: '259200', maxClosed: true }),
        cutoff: obs({ kind: 'after_purchase', offset: calendarDays(1) }), inclusivity: obs<'before' | 'at_or_before'>('before'), accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end'),
      },
    });
    const d = evaluate({ offer: o, intent: intent({ recurrencePolicy: 'recurring_ok', maxTotal: usd(2200) }), now, plans: [{ optionId: 'daily', addOnIds: [], purchaseAt: now, cancelRequestAt: '2026-11-26T12:00:00Z' }] });
    const seq = d.worlds.map((w) => [w.processingSec, w.total?.minor, w.constraints.max_total.verdict]);
    expect(seq).toContainEqual(['0', '1500', 'SAT']);
    expect(seq).toContainEqual(['43200', '2500', 'VIOL']);
    expect(seq).toContainEqual(['129600', '2000', 'SAT']);
    expect(seq).toContainEqual(['259200', '3000', 'VIOL']);
    expect(d.breakpoints.filter((b) => b.constraintId === 'max_total')).toEqual([]);
    expect(d.nonMonotone.map((n) => n.constraintId)).toContain('max_total');
    expect(d.state).toBe('VIOLATION_FOUND');
  });
});

describe('F13 / F09 option and add-on rescue', () => {
  it('removing an optional add-on is proposed only when its optionality is evidenced; unknown blocks a definite answer', () => {
    const withAdd = (optional: Parameters<typeof addOn>[1]) => caseAOffer({ addOns: [addOn('giftwrap', optional)] });
    const ok = planExits({ offer: withAdd({ optional: obs(true) }), intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    expect(ok.state).toBe('SUPPORTED_IN_MODEL');
    expect(ok.planSearch?.recommended).toMatchObject({ optionId: 'onetime', addOnIds: [] });
    expect(ok.planSearch?.candidates.find((c) => c.plan.optionId === 'onetime' && c.plan.addOnIds.length === 1)?.violated).toEqual(['max_total']);
    const blocked = planExits({ offer: withAdd({ optional: unk('optional?') }), intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    expect(blocked.state).toBe('UNRESOLVED');
    expect(blocked.planSearch?.recommended).toBeNull();
    expect(blocked.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'addon:giftwrap.optional' });
    const mandatory = planExits({ offer: withAdd({ optional: obs(false) }), intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    expect(mandatory.state).toBe('NO_SUPPORTED_PLAN');
  });
});

describe('F15 expectation reconciliation', () => {
  it('confirmed "no renewal" vs an evidenced recurrence → mismatch; unknown clause → uncertain', () => {
    const d = evaluate({ offer: caseBOffer({ effectiveOn: obs('completion') }), intent: caseBIntent({ recurrencePolicy: 'no_auto_enrolment' }), now: B_NOW });
    expect(reconcileExpectations(d).find((c) => c.constraintId === 'recurrence')?.status).toBe('mismatch');
    const u = evaluate({ offer: caseBOffer({}, { recurring: unk() }), intent: caseBIntent({ recurrencePolicy: 'no_auto_enrolment' }), now: B_NOW });
    expect(reconcileExpectations(u).find((c) => c.constraintId === 'recurrence')?.status).toBe('uncertain');
  });
});

describe('caps, unsupported, stale', () => {
  it('world cap trip → coverage gap, never SUPPORTED', () => {
    const d = evaluate({ offer: caseBOffer({ effectiveOn: obs('completion') }), intent: caseBIntent({ maxTotal: usd(20000) }), now: B_NOW, plans: [caseBPlan()], limits: { maxWorldsPerPlan: 2 } });
    expect(d.coverage.gaps).toContainEqual({ kind: 'cap', factor: 'worlds_per_option', limit: 2, actual: 3 });
    expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    expect(d.worlds).toHaveLength(2);
  });

  it('event cap (daily charges over 24 months) → cap gap, total null, never SUPPORTED', () => {
    const o = offer({ options: [option('daily', { recurring: obs({ amount: usd(1), period: calendarDays(1), first: { kind: 'after_purchase', offset: calendarDays(1) } }) })] });
    const d = evaluate({ offer: o, intent: intent({ recurrencePolicy: 'recurring_ok', horizonEnd: '2028-11-01T00:00:00Z' }), now: '2026-11-26T00:00:00Z' });
    expect(d.coverage.gaps.some((g) => g.kind === 'cap' && g.factor === 'events_per_world')).toBe(true);
    expect(d.worlds[0]?.total).toBeNull();
    expect(d.state).toBe('UNRESOLVED');
  });

  it('horizon over 24 months is clipped with a cap gap and a null total', () => {
    const o = offer({ options: [option('one', { dueNow: obs(usd(100)) })] });
    const d = evaluate({ offer: o, intent: intent({ horizonEnd: '2030-01-01T00:00:00Z' }), now: '2026-11-26T00:00:00Z' });
    expect(d.coverage.gaps).toContainEqual({ kind: 'cap', factor: 'horizon_months', limit: 24, actual: 25 });
    expect(d.worlds[0]?.total).toBeNull();
    expect(d.state).toBe('UNRESOLVED');
  });

  it('step budget trip → cap gap, never SUPPORTED', () => {
    const d = evaluate({ offer: caseBOffer({ effectiveOn: obs('request') }), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()], limits: { maxSteps: 1 } });
    expect(d.coverage.gaps.some((g) => g.kind === 'cap' && g.factor === 'steps')).toBe(true);
    expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
  });

  it('a non-empty unsupported list blocks SUPPORTED', () => {
    const d = evaluate({ offer: caseBOffer({ effectiveOn: obs('request') }, {}), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    const u = evaluate({ offer: { ...caseBOffer({ effectiveOn: obs('request') }), unsupported: ['usage_tiers'] }, intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] });
    expect(u.state).toBe('UNRESOLVED');
    expect(u.coverage.gaps).toContainEqual({ kind: 'unsupported', id: 'usage_tiers' });
  });

  it('STALE and UNAVAILABLE take precedence and carry no reusable worlds', () => {
    const s = evaluate({ offer: caseAOffer(), intent: caseAIntent(), now: A_NOW, stale: true });
    expect(s.state).toBe('STALE');
    expect(s.worlds).toEqual([]);
    expect(evaluate({ offer: caseAOffer(), intent: caseAIntent(), now: A_NOW, unavailable: true }).state).toBe('UNAVAILABLE');
    const expired = caseAOffer({ scope: { merchantKey: 'fictional-store', observedAt: '2026-11-01T00:00:00Z', validTo: '2026-11-20T00:00:00Z', language: 'en' } });
    expect(evaluate({ offer: expired, intent: caseAIntent(), now: A_NOW }).state).toBe('STALE');
    expect(planExits({ offer: caseAOffer(), intent: caseAIntent(), now: A_NOW, stale: true }).state).toBe('STALE');
  });
});

describe('determinism and validation', () => {
  it('evaluate twice → byte-identical JSON (no BigInt in output)', () => {
    const run = () => JSON.stringify(evaluate({ offer: caseBOffer(), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] }));
    expect(run()).toBe(run());
    const p = () => JSON.stringify(planExits({ offer: caseAOffer(), intent: caseAIntent(3000), now: A_NOW, searchOptions: true }));
    expect(p()).toBe(p());
  });

  it('invalid input is rejected with reasons (F02 invalid dates)', () => {
    expect(() => evaluate({ offer: caseAOffer(), intent: caseAIntent(), now: '2026-13-01T00:00:00Z' })).toThrow(EngineInputError);
    expect(() => evaluate({ offer: caseBOffer(), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan('2026-11-01T00:00:00Z')] })).toThrow(/before purchase/);
    const bad = caseAOffer({ options: [option('x', { dueNow: obs({ currency: 'USD', minor: '-1' }) })], selectedOptionId: 'x' });
    expect(() => evaluate({ offer: bad, intent: caseAIntent(), now: A_NOW })).toThrow(/invalid money/);
    const unconfirmed = { ...caseAIntent(), explicitlyConfirmed: false } as unknown as ReturnType<typeof caseAIntent>;
    expect(() => evaluate({ offer: caseAOffer(), intent: unconfirmed, now: A_NOW })).toThrow(EngineInputError);
  });
});
