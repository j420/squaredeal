/**
 * Regression tests for the G1 adversarial review of the engine (one block per finding id). Each
 * reproduces the reported scenario with synthetic fictional data and asserts the corrected
 * behaviour. Expected answers live only here.
 */
import { describe, expect, it } from 'vitest';
import { IntentSchema, calendarDays, calendarMonths, seconds, type Fact, type Intent, type Offer, type OfferAddOn, type Plan } from '@sd/domain';
import { EngineInputError, evaluate, planExits, reconcileExpectations, trueTotal, validateInput } from '../src/index.js';
import { limitsOf } from '../src/core.js';
import {
  A_NOW, B_NOW, C_S, F10_NOW, addOn, alts, caseAIntent, caseAOffer, caseBIntent, caseBOffer, caseBPlan, caseCIntent, caseCOffer,
  f10Intent, f10Offer, intent, na, obs, offer, option, ref, scope, unk, unknownCancellation, usd, utcZone,
} from './fixtures.js';

const NOW = '2026-11-26T00:00:00Z';
const plan = (optionId: string, addOnIds: string[], cancelRequestAt: string | null = null, purchaseAt = NOW): Plan => ({ optionId, addOnIds, purchaseAt, cancelRequestAt });
const zoneScope = (z?: string): Offer['scope'] => (z === undefined
  ? { merchantKey: 'fictional-store', observedAt: '2026-11-01T00:00:00Z', language: 'en' }
  : { merchantKey: 'fictional-store', observedAt: '2026-11-01T00:00:00Z', language: 'en', zone: obs(z, 'times are merchant local time') });

// SEM-1 / FR-1 / FR-4 share one offer shape: dueNow + one due_now add-on.
const svcOffer = (optional: Fact<boolean>, initiallySelected: boolean, dueMinor = 1000, svcMinor = 500): Offer => offer({
  options: [option('x', { dueNow: obs(usd(dueMinor)) })],
  addOns: [addOn('svc', { amount: obs(usd(svcMinor)), optional, initiallySelected })],
});

describe('FR-1 a caller plan cannot leave out a mandatory add-on', () => {
  const i = intent({ maxTotal: usd(1000) });
  it('baseline (svc selected, mandatory) is VIOLATION_FOUND', () => {
    expect(evaluate({ offer: svcOffer(obs(false), true), intent: i, now: NOW }).state).toBe('VIOLATION_FOUND');
  });
  it('(a) single plan without the mandatory add-on → EngineInputError, never SUPPORTED', () => {
    expect(() => evaluate({ offer: svcOffer(obs(false), true), intent: i, now: NOW, plans: [plan('x', [])] })).toThrow(/mandatory add-on svc omitted/);
    expect(validateInput({ offer: svcOffer(obs(false), true), intent: i, now: NOW, plans: [plan('x', [])] })).toContain('plans[0].addOnIds: mandatory add-on svc omitted');
  });
  it('(b) plan query with and without the mandatory add-on → EngineInputError', () => {
    expect(() => evaluate({ offer: svcOffer(obs(false), true), intent: i, now: NOW, plans: [plan('x', ['svc']), plan('x', [])] })).toThrow(EngineInputError);
  });
  it('unknown optionality: leaving it out is a missing_field gap → UNRESOLVED, never SUPPORTED', () => {
    const d = evaluate({ offer: svcOffer(unk('optional?'), true), intent: i, now: NOW, plans: [plan('x', [])] });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'addon:svc.optional' });
    const q = evaluate({ offer: svcOffer(unk('optional?'), true), intent: i, now: NOW, plans: [plan('x', ['svc']), plan('x', [])] });
    expect(q.state).toBe('UNRESOLVED');
    expect(q.planSearch?.recommended).toBeNull();
  });
});

describe('FR-4 mandatory / unknown-optionality add-ons that are not initially selected', () => {
  const i = intent({ maxTotal: usd(1000) });
  it('optional observed false, not selected: charged (total 1500, VIOL) and reported as a conflict', () => {
    const o = svcOffer(obs(false), false);
    const d = evaluate({ offer: o, intent: i, now: NOW });
    expect(d.state).toBe('VIOLATION_FOUND');
    expect(d.worlds[0]?.total).toEqual(usd(1500));
    expect(d.coverage.gaps).toContainEqual({ kind: 'conflict', field: 'addon:svc.optional' });
    expect(planExits({ offer: o, intent: i, now: NOW }).state).not.toBe('SUPPORTED_IN_MODEL');
    const t = trueTotal({ offer: o, intent: i, now: NOW });
    expect(t.dueNow).toEqual(usd(1500));
    expect(t.minimumCommitted).toEqual(usd(1500));
  });
  it('optional unknown, not selected: UNRESOLVED with a missing_field addon:svc.optional gap', () => {
    const o = svcOffer(unk('optional?'), false);
    const d = evaluate({ offer: o, intent: i, now: NOW });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'addon:svc.optional' });
    expect(planExits({ offer: o, intent: i, now: NOW }).state).toBe('UNRESOLVED');
    expect(trueTotal({ offer: o, intent: i, now: NOW }).unknowns).toContain('addon:svc.optional');
  });
  it('control: optional observed true, not selected → SUPPORTED', () => {
    expect(evaluate({ offer: svcOffer(obs(true), false), intent: i, now: NOW }).state).toBe('SUPPORTED_IN_MODEL');
  });
});

describe('SEM-1 false SUPPORTED by dropping mandatory or unknown-optionality add-ons', () => {
  const i = intent({ maxTotal: usd(2000), recurrencePolicy: 'recurring_ok' });
  it('(a) mandatory add-on omitted by a caller plan → input error', () => {
    expect(() => evaluate({ offer: svcOffer(obs(false), true, 1000, 5000), intent: i, now: NOW, plans: [plan('x', [])] })).toThrow(EngineInputError);
  });
  it('(b) unknown optionality omitted → UNRESOLVED; (c) plan query → no recommendation of dropping it', () => {
    const o = svcOffer(unk('optional?'), true, 1000, 5000);
    expect(evaluate({ offer: o, intent: i, now: NOW, plans: [plan('x', [])] }).state).toBe('UNRESOLVED');
    const q = evaluate({ offer: o, intent: i, now: NOW, plans: [plan('x', []), plan('x', ['svc'])] });
    expect(q.state).not.toBe('SUPPORTED_IN_MODEL');
    expect(q.planSearch?.recommended).toBeNull();
  });
  it('(d) mandatory but not initially selected: baseline charges it (6000) → VIOLATION_FOUND; planExits never SUPPORTED', () => {
    const o = svcOffer(obs(false), false, 1000, 5000);
    const d = evaluate({ offer: o, intent: i, now: NOW });
    expect(d.state).toBe('VIOLATION_FOUND');
    expect(d.worlds[0]?.total).toEqual(usd(6000));
    expect(planExits({ offer: o, intent: i, now: NOW }).state).not.toBe('SUPPORTED_IN_MODEL');
  });
});

// DST scenario (FR-2 / MT-1): New York starts DST on 2027-03-14.
const DST_NOW = '2027-03-10T12:00:00Z';
const dstOffer = (sc: Offer['scope']): Offer => offer({
  scope: sc,
  options: [option('trial', { recurring: obs({ amount: usd(999), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarDays(7) } }) })],
  cancellation: {
    effectiveOn: obs<'request' | 'completion'>('request'), processing: obs({ maxSec: '0', maxClosed: true }),
    cutoff: obs({ kind: 'after_purchase', offset: calendarDays(7) }), inclusivity: obs<'before' | 'at_or_before'>('before'),
    accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('on_request'),
  },
});
const dstIntent = (): Intent => intent({ maxTotal: usd(0), accessUntil: '2027-03-17T11:30:00Z', horizonEnd: '2027-06-01T00:00:00Z', confirmedAt: DST_NOW });
const dstPlan = plan('trial', [], '2027-03-17T11:30:00Z', DST_NOW);

describe('FR-2 calendar arithmetic without an evidenced zone never gives SUPPORTED', () => {
  it('zone not evidenced: modelled in UTC but UNRESOLVED with a scope.zone gap (verify and planExits)', () => {
    const d = evaluate({ offer: dstOffer(zoneScope()), intent: dstIntent(), now: DST_NOW, plans: [dstPlan] });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'scope.zone' });
    expect(d.worlds[0]?.total).toEqual(usd(0)); // modelled value in the computing zone
    expect(planExits({ offer: dstOffer(zoneScope()), intent: dstIntent(), now: DST_NOW }).state).toBe('UNRESOLVED');
  });
  it('evidenced UTC → SUPPORTED; evidenced America/New_York → definite VIOLATION (cutoff 11:00Z)', () => {
    expect(evaluate({ offer: dstOffer(zoneScope('UTC')), intent: dstIntent(), now: DST_NOW, plans: [dstPlan] }).state).toBe('SUPPORTED_IN_MODEL');
    const ny = evaluate({ offer: dstOffer(zoneScope('America/New_York')), intent: dstIntent(), now: DST_NOW, plans: [dstPlan] });
    expect(ny.state).toBe('VIOLATION_FOUND');
    expect(ny.worlds[0]?.cashflows.filter((c) => c.amount.minor !== '0').map((c) => [c.at, c.amount.minor])).toEqual([['2027-03-17T11:00:00Z', '999']]);
    expect(planExits({ offer: dstOffer(zoneScope('America/New_York')), intent: dstIntent(), now: DST_NOW }).state).toBe('NO_SUPPORTED_PLAN');
  });
  it('a computing zone passed as input is not evidence; it must match an evidenced scope zone', () => {
    const d = evaluate({ offer: dstOffer(zoneScope()), intent: dstIntent(), now: DST_NOW, plans: [dstPlan], zone: 'America/New_York' });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.witnesses.every((w) => !w.definite)).toBe(true);
    expect(() => evaluate({ offer: dstOffer(zoneScope('UTC')), intent: dstIntent(), now: DST_NOW, zone: 'America/New_York' })).toThrow(/differs from the evidenced scope zone/);
  });
});

describe('MT-1 zone-dependent verdict flips (DST and day-boundary cases)', () => {
  it('DST case: no zone → neither SUPPORTED nor a definite violation', () => {
    const d = evaluate({ offer: dstOffer(zoneScope()), intent: dstIntent(), now: DST_NOW, plans: [dstPlan] });
    expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    expect(d.state).not.toBe('VIOLATION_FOUND');
  });
  it('day-boundary case (Jan 31 02:00Z + 1 calendar month): no zone → UNRESOLVED, violation not definite', () => {
    const now = '2027-01-31T02:00:00Z';
    const o = offer({
      scope: zoneScope(),
      options: [option('m', { recurring: obs({ amount: usd(999), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }) })],
      cancellation: { ...dstOffer(zoneScope()).cancellation, cutoff: obs({ kind: 'after_purchase', offset: calendarMonths(1) }) },
    });
    const d = evaluate({ offer: o, intent: intent({ maxTotal: usd(0), horizonEnd: '2027-06-01T00:00:00Z', confirmedAt: now }), now, plans: [plan('m', [], '2027-02-28T12:00:00Z', now)] });
    expect(d.worlds[0]?.constraints.max_total.verdict).toBe('VIOL'); // modelled in UTC
    expect(d.witnesses.find((w) => w.constraintId === 'max_total')?.definite).toBe(false);
    expect(d.state).toBe('UNRESOLVED');
  });
  it('a violation that does not rest on calendar arithmetic stays definite without a zone', () => {
    const o = { ...dstOffer(zoneScope()), options: [option('trial', { dueNow: obs(usd(500)), recurring: dstOffer(zoneScope()).options[0]?.recurring ?? na() })] };
    const d = evaluate({ offer: o, intent: dstIntent(), now: DST_NOW, plans: [dstPlan] });
    expect(d.state).toBe('VIOLATION_FOUND');
    expect(d.witnesses.find((w) => w.constraintId === 'max_total')?.definite).toBe(true);
  });
});

describe('FR-3 recurring anchor before purchase is not credited toward the minimum term', () => {
  const o = offer({
    options: [option('s', {
      recurring: obs({ amount: usd(1000), period: seconds(100), first: { kind: 'absolute', at: '2026-11-25T23:57:30Z' } }),
      minimumTermPeriods: obs(3), exitFee: obs({ kind: 'remaining_fraction' as const, num: 1, den: 1 }),
    })],
    cancellation: {
      effectiveOn: obs<'request' | 'completion'>('request'), processing: obs({ maxSec: '0', maxClosed: true }),
      cutoff: obs({ kind: 'absolute', at: '2026-11-25T23:57:30Z' }), inclusivity: obs<'before' | 'at_or_before'>('before'), accessEnd: unk(),
    },
  });
  it('the fee is unknown (unsupported gap), never a 1000 fee with SUPPORTED', () => {
    const d = evaluate({ offer: o, intent: intent({ recurrencePolicy: 'recurring_ok', maxTotal: usd(1500), maxExitFee: usd(1500), horizonEnd: '2026-11-26T00:16:40Z' }), now: NOW, plans: [plan('s', [], NOW)] });
    expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    expect(d.coverage.gaps).toContainEqual({ kind: 'unsupported', id: 'recurring_anchor_before_purchase' });
    expect(d.worlds[0]?.exitFee.kind).toBe('unknown');
    expect(d.worlds[0]?.total).toBeNull();
  });
});

describe('FR-5 reconcileExpectations never reports "consistent" on an incomplete decision', () => {
  it('unsupported construct → every constraint uncertain, none consistent', () => {
    const o = { ...offer({ options: [option('x', { dueNow: obs(usd(500)) })] }), unsupported: ['usage_tiers'] };
    const d = evaluate({ offer: o, intent: intent({ maxTotal: usd(1000) }), now: NOW });
    expect(d.state).toBe('UNRESOLVED');
    expect(reconcileExpectations(d).filter((c) => c.status === 'consistent')).toEqual([]);
  });
  it('step-budget trip → no constraint consistent', () => {
    const d = evaluate({ offer: caseBOffer({ effectiveOn: obs('request') }), intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()], limits: { maxSteps: 1 } });
    expect(reconcileExpectations(d).filter((c) => c.status === 'consistent')).toEqual([]);
  });
});

describe('FR-6 / SEM-9 scope is validated and the validity window fails closed', () => {
  const base = caseAOffer();
  const i = caseAIntent(10000000);
  const withScope = (s: Record<string, unknown>): Offer => ({ ...base, scope: { ...scope, ...s } as Offer['scope'] });
  it('validFrom in the future → STALE (verify and planExits)', () => {
    expect(evaluate({ offer: withScope({ validFrom: '2027-06-01T00:00:00Z' }), intent: i, now: A_NOW }).state).toBe('STALE');
    expect(planExits({ offer: withScope({ validFrom: '2030-01-01T00:00:00Z' }), intent: i, now: A_NOW }).state).toBe('STALE');
  });
  it('malformed validTo / observedAt / merchantKey, offset-form instants and future observedAt → EngineInputError', () => {
    for (const s of [{ validTo: 'yesterday' }, { validTo: 'garbage' }, { observedAt: 'garbage' }, { observedAt: 'x' }, { merchantKey: '' }, { validTo: '2026-11-26T05:00:00+09:00' }, { observedAt: '2027-06-01T00:00:00Z' }]) {
      expect(() => evaluate({ offer: withScope(s), intent: i, now: A_NOW })).toThrow(EngineInputError);
    }
    expect(() => evaluate({ offer: withScope({ validFrom: '2026-12-01T00:00:00Z', validTo: '2026-11-30T00:00:00Z' }), intent: i, now: A_NOW })).toThrow(/validFrom after validTo/);
  });
  it('past validTo (instant comparison) → STALE; validTo now → not stale', () => {
    expect(evaluate({ offer: withScope({ observedAt: '2026-11-01T00:00:00Z', validTo: '2026-11-25T23:00:00Z' }), intent: i, now: A_NOW }).state).toBe('STALE');
    expect(evaluate({ offer: withScope({ validTo: A_NOW }), intent: i, now: A_NOW }).state).not.toBe('STALE');
  });
});

const trialOffer = (): Offer => offer({
  options: [option('trial', { recurring: obs({ amount: usd(1000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarDays(7) } }) })],
  cancellation: {
    effectiveOn: obs<'request' | 'completion'>('request'), processing: obs({ maxSec: '0', maxClosed: true }),
    cutoff: obs({ kind: 'after_purchase', offset: calendarDays(7) }), inclusivity: obs<'before' | 'at_or_before'>('before'),
    accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end'),
  },
});

describe('FR-7 plan-search cap gaps are not dropped when a robust plan exists', () => {
  it('maxCandidatePlans=2: cap gap kept, never SUPPORTED, search marked incomplete', () => {
    const d = planExits({ offer: trialOffer(), intent: intent({ maxTotal: usd(0) }), now: NOW, limits: { maxCandidatePlans: 2 } });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps.some((g) => g.kind === 'cap' && g.factor === 'candidate_plans')).toBe(true);
    expect(d.planSearch?.latestRobustRequestAt.every((x) => !x.searchComplete)).toBe(true);
    expect(d.planSearch?.message).toMatch(/truncated by caps/);
  });
  it('control: without the cap → SUPPORTED with searchComplete', () => {
    const d = planExits({ offer: trialOffer(), intent: intent({ maxTotal: usd(0) }), now: NOW });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    expect(d.planSearch?.latestRobustRequestAt.every((x) => x.searchComplete)).toBe(true);
  });
});

describe('FR-8 / MT-5 money above the 10^16 cap is a cap gap, never an untyped RangeError', () => {
  it('(a) dueNow 9999999999999999 + extraFees 1: no throw; cap gap; definite budget violation; trueTotal dueNow null', () => {
    const o = offer({ options: [option('x', { dueNow: obs(usd(9999999999999999n)), extraFees: obs(usd(1)) })] });
    const d = evaluate({ offer: o, intent: intent({ maxTotal: usd(100) }), now: NOW });
    expect(d.worlds[0]?.total).toBeNull();
    expect(d.coverage.gaps.some((g) => g.kind === 'cap' && g.factor === 'money')).toBe(true);
    expect(d.state).toBe('VIOLATION_FOUND');
    expect(() => planExits({ offer: o, intent: intent({ maxTotal: usd(100) }), now: NOW })).not.toThrow();
    const t = trueTotal({ offer: o, intent: intent({ maxTotal: usd(100) }), now: NOW });
    expect(t.dueNow).toBeNull();
    expect(t.unknowns).toContain('cap:money');
  });
  it('FR-8: dueNow 9e15 + extraFees 9e15 → decision, not a crash', () => {
    const o = offer({ options: [option('x', { dueNow: obs(usd(9000000000000000n)), extraFees: obs(usd(9000000000000000n)) })] });
    expect(evaluate({ offer: o, intent: intent({ maxTotal: usd(100) }), now: NOW }).state).toBe('VIOLATION_FOUND');
  });
  it('(b) 9e15/month with a 1200-period term and a 0/1 fee: no intermediate overflow; fee 0', () => {
    const o = f10Offer({ recurring: obs({ amount: usd(9000000000000000n), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }), minimumTermPeriods: obs(1200), exitFee: obs({ kind: 'remaining_fraction' as const, num: 0, den: 1 }) });
    const d = evaluate({ offer: o, intent: f10Intent(), now: F10_NOW, plans: [plan('monthly', [], '2027-03-15T00:00:00Z', F10_NOW)] });
    expect(d.worlds[0]?.exitFee).toMatchObject({ kind: 'known', amount: usd(0) });
    expect(d.worlds[0]?.total).toBeNull();
    expect(d.coverage.gaps.some((g) => g.kind === 'cap' && g.factor === 'money')).toBe(true);
  });
});

// Weekly offer for EXIT-1 / EXIT-2.
const WEEK_NOW = '2027-01-01T00:00:00Z';
const weeklyOffer = (accessEnd: 'at_period_end' | 'on_request'): Offer => offer({
  options: [option('weekly', { recurring: obs({ amount: usd(100), period: calendarDays(7), first: { kind: 'after_purchase', offset: calendarDays(7) } }) })],
  cancellation: {
    effectiveOn: obs<'request' | 'completion'>('request'), processing: obs({ maxSec: '0', maxClosed: true }),
    cutoff: obs({ kind: 'after_purchase', offset: calendarDays(7) }), inclusivity: obs<'before' | 'at_or_before'>('before'),
    accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>(accessEnd),
  },
});

describe('EXIT-1 a candidate-plan cap is never hidden behind SUPPORTED', () => {
  const i = intent({ recurrencePolicy: 'recurring_ok', maxTotal: usd(4000), horizonEnd: '2027-12-31T00:00:00Z', confirmedAt: WEEK_NOW });
  it('default cap (64): UNRESOLVED with the cap gap; latest robust time marked as a partial search', () => {
    const d = planExits({ offer: weeklyOffer('at_period_end'), intent: i, now: WEEK_NOW });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps.some((g) => g.kind === 'cap' && g.factor === 'candidate_plans')).toBe(true);
    expect(d.planSearch?.latestRobustRequestAt[0]?.searchComplete).toBe(false);
  }, 20_000);
  it('with a sufficient cap the true latest robust request (2027-10-14T23:59:59Z) is found', () => {
    const d = planExits({ offer: weeklyOffer('at_period_end'), intent: i, now: WEEK_NOW, limits: { maxCandidatePlans: 256 }, clarify: false });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    expect(d.planSearch?.latestRobustRequestAt[0]).toMatchObject({ at: '2027-10-14T23:59:59Z', firstFailingAfter: '2027-10-15T00:00:00Z', searchComplete: true });
  }, 20_000);
});

describe('EXIT-2 latestRobustRequestAt reaches the horizon end when the robust region does', () => {
  it('T3: robust through H−1 → at = H−1 (2027-01-31T23:59:59Z), nothing fails after it', () => {
    const i = intent({ recurrencePolicy: 'recurring_ok', maxTotal: usd(400), accessUntil: '2027-01-30T00:00:00Z', horizonEnd: '2027-02-01T00:00:00Z', confirmedAt: WEEK_NOW });
    const d = planExits({ offer: weeklyOffer('on_request'), intent: i, now: WEEK_NOW });
    expect(d.planSearch?.latestRobustRequestAt[0]).toMatchObject({ at: '2027-01-31T23:59:59Z', firstFailingAfter: null });
    expect(evaluate({ offer: weeklyOffer('on_request'), intent: i, now: WEEK_NOW, plans: [plan('weekly', [], '2027-01-31T23:59:59Z', WEEK_NOW)] }).state).toBe('SUPPORTED_IN_MODEL');
  });
});

describe('MT-2 remaining-fraction fee rounding is not assumed to be floor', () => {
  const o = (rounding?: 'floor' | 'ceil' | 'half_up') => f10Offer({
    recurring: obs({ amount: usd(999), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }),
    minimumTermPeriods: obs(2),
    exitFee: obs(rounding ? { kind: 'remaining_fraction' as const, num: 1, den: 2, rounding } : { kind: 'remaining_fraction' as const, num: 1, den: 2 }),
  });
  const run = (maxTotal: number, maxExitFee: number, rounding?: 'floor' | 'ceil' | 'half_up') => evaluate({
    offer: o(rounding), intent: { ...f10Intent(), maxTotal: usd(maxTotal), maxExitFee: usd(maxExitFee) }, now: F10_NOW, plans: [plan('monthly', [], '2027-01-16T00:00:00Z', F10_NOW)],
  });
  it('999 × 1/2 with unevidenced rounding: fee is a 499..500 range; 1498/499 is not SUPPORTED', () => {
    const d = run(1498, 499);
    expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    expect(d.worlds[0]?.exitFee).toMatchObject({ kind: 'range', lo: usd(499), hi: usd(500) });
    expect(d.worlds[0]?.total).toBeNull();
    expect(d.worlds[0]?.lowerBound).toEqual(usd(1498));
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'option:monthly.exitFee' });
  });
  it('limits below the floor are a definite violation under any rounding; a limit at the ceiling satisfies the fee limit', () => {
    expect(run(1497, 498).state).toBe('VIOLATION_FOUND');
    expect(run(1499, 500).worlds[0]?.constraints.max_exit_fee.verdict).toBe('SAT');
  });
  it('evidenced rounding: half_up → 500 (1498 violated, 1499 supported); floor → 499 (1498 supported)', () => {
    expect(run(1498, 500, 'half_up').state).toBe('VIOLATION_FOUND');
    expect(run(1499, 500, 'half_up').state).toBe('SUPPORTED_IN_MODEL');
    expect(run(1498, 499, 'floor').state).toBe('SUPPORTED_IN_MODEL');
    expect(run(1499, 500, 'ceil').worlds[0]?.exitFee).toMatchObject({ kind: 'known', amount: usd(500) });
  });
});

describe('MT-3 minimumCommitted includes the unavoidable exit cost', () => {
  it('F10: minimum committed is 13000 (2000 + 11000 fee), never 2000', () => {
    const t = trueTotal({ offer: f10Offer(), intent: f10Intent(), now: F10_NOW });
    expect(t.minimumCommitted).toEqual(usd(13000));
    expect(t.dueNow).toEqual(usd(2000));
  });
  it('unknown cancellation with a recurrence: minimum null and the cancellation unknowns are named', () => {
    const o = offer({ options: [option('m', { recurring: obs({ amount: usd(2000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }) })], cancellation: unknownCancellation() });
    const t = trueTotal({ offer: o, intent: intent({ recurrencePolicy: 'recurring_ok', horizonEnd: '2027-06-01T00:00:00Z' }), now: NOW });
    expect(t.minimumCommitted).toBeNull();
    expect(t.unknowns).toContain('cancellation.effectiveOn');
  });
});

describe('MT-4 unknown recurrence / fixed charges: due now and minimum are unknown, not 0', () => {
  it('recurring unknown → dueNow null and minimumCommitted null', () => {
    const t = trueTotal({ offer: caseBOffer({}, { recurring: unk('renewal') }), intent: caseBIntent(), now: B_NOW });
    expect(t.dueNow).toBeNull();
    expect(t.minimumCommitted).toBeNull();
    expect(t.unknowns).toContain('option:annual.recurring');
  });
  it('fixedCharges unknown → dueNow null', () => {
    const t = trueTotal({ offer: offer({ options: [option('x', { dueNow: obs(usd(100)), fixedCharges: unk('deliveries') })] }), intent: intent(), now: NOW });
    expect(t.dueNow).toBeNull();
    expect(t.unknowns).toContain('option:x.fixedCharges');
  });
});

describe('MT-6 a per-charge add-on on a $0 due-now line is not a definite charge', () => {
  it('UNRESOLVED (not VIOLATION_FOUND), with a gap for the add-on billing', () => {
    const o = { ...caseBOffer({ effectiveOn: obs('request') }), addOns: [addOn('ins', { amount: obs(usd(200)), appliesTo: 'each_charge', optional: obs(false) })] };
    const d = evaluate({ offer: o, intent: caseBIntent(), now: B_NOW, plans: [{ ...caseBPlan(), addOnIds: ['ins'] }] });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'addon:ins.appliesTo' });
    expect(d.worlds[0]?.total).toBeNull();
    expect(trueTotal({ offer: o, intent: caseBIntent(), now: B_NOW, plans: [{ ...caseBPlan(), addOnIds: ['ins'] }] }).dueNow).toBeNull();
  });
});

describe('MT-7 due-now and a recurring charge at the purchase instant are an overlap ambiguity', () => {
  const o = offer({ options: [option('x', { dueNow: obs(usd(2000), '$20 due today'), recurring: obs({ amount: usd(2000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }) })] });
  const i = (max: number) => intent({ recurrencePolicy: 'recurring_ok', maxTotal: usd(max), horizonEnd: '2026-12-20T00:00:00Z' });
  it('budget 3000: not a definite double-count violation; UNRESOLVED with an overlap gap', () => {
    const d = evaluate({ offer: o, intent: i(3000), now: NOW });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.worlds[0]?.total).toBeNull();
    expect(d.worlds[0]?.lowerBound).toEqual(usd(2000));
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'option:x.recurring.first' });
    expect(trueTotal({ offer: o, intent: i(3000), now: NOW }).dueNow).toBeNull();
  });
  it('budget 1000: violated under either reading → VIOLATION_FOUND', () => {
    expect(evaluate({ offer: o, intent: i(1000), now: NOW }).state).toBe('VIOLATION_FOUND');
  });
});

describe('MT-8 month-end constrain policy is an interpretation; violations resting on it are not definite', () => {
  it('Jan 31 + 1 month (constrained to Feb 28): UNRESOLVED, not a definite VIOLATION', () => {
    const now = '2027-01-31T10:00:00Z';
    const o = offer({
      options: [option('m', { recurring: obs({ amount: usd(999), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }) })],
      cancellation: {
        effectiveOn: obs<'request' | 'completion'>('request'), processing: obs({ maxSec: '0', maxClosed: true }),
        cutoff: obs({ kind: 'after_purchase', offset: calendarMonths(1) }), inclusivity: obs<'before' | 'at_or_before'>('before'), accessEnd: unk(),
      },
    });
    const d = evaluate({ offer: o, intent: intent({ maxTotal: usd(0), horizonEnd: '2027-06-01T00:00:00Z', confirmedAt: now }), now, plans: [plan('m', [], '2027-03-01T00:00:00Z', now)] });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.worlds[0]?.openFields.map((f) => f.field)).toContain('calendar.month_end');
    expect(d.witnesses.every((w) => !w.definite)).toBe(true);
    expect(d.worlds[0]?.trace.some((t) => /month-end 'constrain'/.test(t.detail))).toBe(true);
  });
});

describe('MT-9 an open processing bound admits sub-second delays up to the bound', () => {
  const run = (maxClosed: boolean, maxSec: string) => evaluate({
    offer: caseBOffer({ effectiveOn: obs('completion'), processing: obs({ maxSec, maxClosed }), inclusivity: obs('at_or_before') }),
    intent: caseBIntent(), now: B_NOW, plans: [caseBPlan('2026-12-02T12:00:01Z')],
  });
  it('open bound 86400 with at_or_before and cut − r = 86399: not SUPPORTED (a delay in (86399, 86400) misses the cutoff)', () => {
    const d = run(false, '86400');
    expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    expect(d.worlds.find((w) => w.processingSec === '86399')?.total).toEqual(usd(11988));
  });
  it('control: closed bound 86399 → SUPPORTED (no delay can pass the cutoff)', () => {
    expect(run(true, '86399').state).toBe('SUPPORTED_IN_MODEL');
  });
});

describe('MT-10 intent limits must be in the intent currency', () => {
  it('maxTotal / maxExitFee in another currency → rejected', () => {
    const bad = { ...intent(), currency: 'EUR' as const, maxTotal: usd(0) };
    expect(IntentSchema.safeParse(bad).success).toBe(false);
    expect(() => evaluate({ offer: offer({ options: [option('x', { dueNow: na() })] }), intent: bad, now: NOW })).toThrow(EngineInputError);
    expect(IntentSchema.safeParse({ ...intent(), currency: 'JPY' as const, maxExitFee: usd(1) }).success).toBe(false);
  });
});

describe('SEM-2 hypothesis-sourced alternatives never yield a definite witness or SUPPORTED', () => {
  const run = (cands: [string, ReturnType<typeof usd>, 'wording' | 'hypothesis'][], max: number) => {
    const o = offer({ options: [option('x', { dueNow: alts(cands, true) })] });
    return { v: evaluate({ offer: o, intent: intent({ maxTotal: usd(max) }), now: NOW }), p: planExits({ offer: o, intent: intent({ maxTotal: usd(max) }), now: NOW }) };
  };
  it('(1) two exhaustive hypotheses both violating → UNRESOLVED, conditional witness, no NO_SUPPORTED_PLAN', () => {
    const { v, p } = run([['a', usd(5000), 'hypothesis'], ['b', usd(6000), 'hypothesis']], 1000);
    expect(v.state).toBe('UNRESOLVED');
    expect(v.witnesses.find((w) => w.constraintId === 'max_total')?.definite).toBe(false);
    expect(v.coverage.gaps).toContainEqual({ kind: 'non_exhaustive', field: 'option:x.dueNow' });
    expect(v.nextQuestion?.field).toBe('option:x.dueNow');
    expect(p.state).toBe('UNRESOLVED');
  });
  it('(2) wording + hypothesis → UNRESOLVED', () => {
    expect(run([['a', usd(5000), 'wording'], ['b', usd(6000), 'hypothesis']], 1000).v.state).toBe('UNRESOLVED');
  });
  it('(3) hypotheses all satisfying → never SUPPORTED', () => {
    const { v, p } = run([['a', usd(100), 'hypothesis'], ['b', usd(200), 'hypothesis']], 1000);
    expect(v.state).toBe('UNRESOLVED');
    expect(p.state).toBe('UNRESOLVED');
  });
  it('control: exhaustive wording alternatives keep their definite violation', () => {
    expect(run([['a', usd(5000), 'wording'], ['b', usd(6000), 'wording']], 1000).v.state).toBe('VIOLATION_FOUND');
  });
});

describe('SEM-3 unsupported constructs are unknown in totals, ranges and violations', () => {
  const o = (u: string[]) => ({ ...offer({ options: [option('x', { dueNow: obs(usd(5000)) })] }), unsupported: u });
  it('a possibly mitigating construct (refund_proration): no definite violation, no range, projection null', () => {
    const d = evaluate({ offer: o(['refund_proration']), intent: intent({ maxTotal: usd(1000) }), now: NOW });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.worlds[0]?.total).toBeNull();
    expect(d.worlds[0]?.totalUnknowns).toContain('unsupported:refund_proration');
    expect(d.uncertainty?.overallRange).toBeNull();
    const t = trueTotal({ offer: o(['refund_proration']), intent: intent({ maxTotal: usd(1000) }), now: NOW });
    expect(t.projectedToHorizon).toBeNull();
    expect(t.unknowns).toContain('unsupported:refund_proration');
  });
  it('a construct that can only add charges (usage_tiers) keeps the violation definite', () => {
    expect(evaluate({ offer: o(['usage_tiers']), intent: intent({ maxTotal: usd(1000) }), now: NOW }).state).toBe('VIOLATION_FOUND');
  });
});

describe('SEM-4 reconcileExpectations uses complete coverage and the relevant plan', () => {
  it('(a) world-cap truncation hides a violating reading → max_total uncertain, not consistent', () => {
    const o = offer({ options: [option('x', { dueNow: alts([['a', usd(100), 'wording'], ['b', usd(200), 'wording'], ['c', usd(99999), 'wording']], true) })] });
    const d = evaluate({ offer: o, intent: intent({ maxTotal: usd(500), recurrencePolicy: 'recurring_ok' }), now: NOW, limits: { maxWorldsPerPlan: 2 } });
    expect(d.state).toBe('UNRESOLVED');
    expect(reconcileExpectations(d).find((c) => c.constraintId === 'max_total')?.status).toBe('uncertain');
  });
  it('(b) plan query: judged on the recommended plan, not on rejected candidates', () => {
    const d = planExits({ offer: caseCOffer(obs('at_period_end')), intent: caseCIntent(), now: C_S });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    const r = reconcileExpectations(d);
    expect(r.find((c) => c.constraintId === 'max_total')?.status).toBe('consistent');
    expect(r.find((c) => c.constraintId === 'recurrence')?.status).toBe('consistent');
  });
});

describe('SEM-5 one shared step budget across clarification re-runs; fair option truncation', () => {
  it('clarification re-runs are counted in steps and stop with a cap gap when the budget is spent', () => {
    const input = { offer: caseBOffer({ inclusivity: unk<'before' | 'at_or_before'>() }), intent: caseBIntent({ quantity: { op: 'eq' as const, n: 1 } }), now: B_NOW, plans: [caseBPlan()] };
    const plain = evaluate({ ...input, clarify: false });
    const full = evaluate(input);
    expect(full.steps).toBeGreaterThan(plain.steps);
    expect(full.clarifications.length).toBeGreaterThan(1);
    const tight = evaluate({ ...input, limits: { maxSteps: plain.steps + 1 } });
    expect(tight.state).toBe(plain.state);
    expect(tight.coverage.gaps.some((g) => g.kind === 'cap' && g.factor === 'clarification_steps')).toBe(true);
    expect(tight.clarifications.length).toBeLessThan(full.clarifications.length);
  });
  it('a truncated multi-option search keeps cancel-time candidates for every option (round-robin)', () => {
    const opt = (id: string) => option(id, { recurring: obs({ amount: usd(100), period: calendarDays(7), first: { kind: 'after_purchase', offset: calendarDays(7) } }) });
    const o = { ...weeklyOffer('at_period_end'), options: [opt('a'), opt('b'), opt('c')], selectedOptionId: 'a' };
    const d = planExits({ offer: o, intent: intent({ recurrencePolicy: 'recurring_ok', maxTotal: usd(4000), horizonEnd: '2027-12-31T00:00:00Z', confirmedAt: WEEK_NOW }), now: WEEK_NOW, searchOptions: true, limits: { maxCandidatePlans: 12 }, clarify: false });
    const per = (id: string) => d.planSearch?.candidates.filter((c) => c.plan.optionId === id && c.plan.cancelRequestAt !== null).length ?? 0;
    expect([per('a'), per('b'), per('c')].every((n) => n >= 3)).toBe(true);
    expect(d.state).toBe('UNRESOLVED');
  });
});

describe('SEM-6 breakpoints are labelled by their adjacent atoms', () => {
  it('SAT → UNK (range) → VIOL reports two thresholds, never "VIOL from 39601"', () => {
    const now = NOW;
    const o = offer({
      options: [option('daily', { recurring: obs({ amount: usd(100), period: calendarDays(1), first: { kind: 'absolute', at: '2026-12-01T00:00:00Z' } }) })],
      cancellation: {
        effectiveOn: obs<'request' | 'completion'>('completion'), processing: obs({ maxSec: '259200', maxClosed: true }),
        cutoff: obs({ kind: 'absolute', at: '2026-11-30T23:00:00Z' }), inclusivity: obs<'before' | 'at_or_before'>('before'), accessEnd: unk(),
      },
    });
    const d = evaluate({ offer: o, intent: intent({ maxTotal: usd(150), horizonEnd: '2026-12-02T12:00:00Z', recurrencePolicy: 'recurring_ok' }), now, plans: [plan('daily', [], '2026-11-30T12:00:00Z', now)] });
    const seq = d.worlds.map((w) => [w.processingSec, w.constraints.max_total.verdict]);
    expect(seq).toContainEqual(['39599', 'SAT']);
    expect(seq).toContainEqual(['39601', 'UNK']);
    expect(seq).toContainEqual(['129601', 'VIOL']);
    const bps = d.breakpoints.filter((b) => b.constraintId === 'max_total').map((b) => ({ threshold: b.threshold, side: b.side, below: b.below, above: b.above }));
    expect(bps).toEqual([
      { threshold: '39600', side: 'closed', below: 'SAT', above: 'UNK' },
      { threshold: '129600', side: 'open', below: 'UNK', above: 'VIOL' },
    ]);
  });
});

describe('SEM-7 evidence refs differing only in `end` are both kept, independent of order', () => {
  it('refs [a,b] and [b,a] give byte-identical output containing both', () => {
    const a = { evidenceId: 'ev_checkout', quote: 'q', start: 1, end: 2 }, b = { evidenceId: 'ev_checkout', quote: 'q', start: 1, end: 5 };
    const mk = (refs: typeof a[]): Offer => offer({ options: [option('o', { dueNow: { kind: 'observed', value: usd(500), refs } })] });
    const x = JSON.stringify(planExits({ offer: mk([a, b]), intent: intent({ maxTotal: usd(1000) }), now: NOW }));
    const y = JSON.stringify(planExits({ offer: mk([b, a]), intent: intent({ maxTotal: usd(1000) }), now: NOW }));
    expect(x).toBe(y);
    expect(x).toContain('"end":2');
    expect(x).toContain('"end":5');
  });
});

describe('SEM-8 structurally invalid input is an EngineInputError, never a TypeError/RangeError', () => {
  const i = intent({ maxTotal: usd(1000), recurrencePolicy: 'recurring_ok' });
  it('(a) observed fact without refs', () => {
    const o = offer({ options: [option('x', { dueNow: { kind: 'observed', value: usd(1) } as unknown as Fact<ReturnType<typeof usd>> })] });
    expect(validateInput({ offer: o, intent: i, now: NOW }).some((s) => s.includes('refs'))).toBe(true);
    expect(() => evaluate({ offer: o, intent: i, now: NOW })).toThrow(EngineInputError);
  });
  it('(b) offer.addOns missing: validateInput reports, does not throw', () => {
    const o = { ...offer({ options: [option('x')] }), addOns: undefined } as unknown as Offer;
    expect(validateInput({ offer: o, intent: i, now: NOW })).toContain('offer.addOns: must be an array');
    expect(() => evaluate({ offer: o, intent: i, now: NOW })).toThrow(EngineInputError);
  });
  it('(c) sums above the money cap → a decision with a cap gap', () => {
    const o = offer({ options: [option('x', { dueNow: obs(usd(9999999999999999n)), fixedCharges: obs({ amount: usd(9999999999999999n), count: 2, period: calendarDays(1), first: { kind: 'after_purchase', offset: calendarDays(1) } }) })] });
    const d = evaluate({ offer: o, intent: i, now: NOW });
    expect(d.coverage.gaps.some((g) => g.kind === 'cap' && g.factor === 'money')).toBe(true);
  });
  it('(d) a recurring offset beyond the supported time range → EngineInputError', () => {
    const o = offer({ options: [option('x', { recurring: obs({ amount: usd(1), period: { unit: 'calendar_year', n: 12 }, first: { kind: 'after_purchase', offset: seconds(9999999999999n) } }) })] });
    expect(() => evaluate({ offer: o, intent: i, now: NOW })).toThrow(EngineInputError);
  });
  it('wording alternatives need evidence refs; malformed refs are rejected', () => {
    const o = offer({ options: [option('x', { dueNow: { kind: 'alternatives', exhaustive: true, candidates: [{ altId: 'a', value: usd(1), refs: [], source: 'wording' }, { altId: 'b', value: usd(2), refs: [ref('b')], source: 'wording' }] } })] });
    expect(() => evaluate({ offer: o, intent: i, now: NOW })).toThrow(EngineInputError);
    const bad = offer({ options: [option('x', { dueNow: { kind: 'observed', value: usd(1), refs: [{ evidenceId: 'ev_checkout', quote: 'q', start: 5, end: 2 }] } })] });
    expect(() => evaluate({ offer: bad, intent: i, now: NOW })).toThrow(/end before start/);
  });
});

describe('SEM-10 caps are clamped and H input caps enforced', () => {
  it('limits above the hard maxima are clamped', () => {
    const l = limitsOf({ offer: caseAOffer(), intent: caseAIntent(), now: A_NOW, limits: { maxWorldsPerPlan: 1e9, maxHorizonMonths: 100000, maxSteps: 1e12 } });
    expect(l).toMatchObject({ maxWorldsPerPlan: 128, maxHorizonMonths: 24, maxSteps: 1_000_000 });
    const d = evaluate({ offer: offer({ options: [option('x', { dueNow: obs(usd(100)) })] }), intent: intent({ horizonEnd: '2030-01-01T00:00:00Z' }), now: NOW, limits: { maxHorizonMonths: 100000 } });
    expect(d.coverage.gaps).toContainEqual({ kind: 'cap', factor: 'horizon_months', limit: 24, actual: 25 });
  });
  it('more than 6 options, a past purchase, or a foreign-currency budget are input errors', () => {
    const many = offer({ options: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => option(id)) });
    expect(() => evaluate({ offer: many, intent: intent(), now: NOW })).toThrow(/more than 6 options/);
    expect(() => evaluate({ offer: caseAOffer(), intent: caseAIntent(), now: A_NOW, plans: [plan('intro', [], null, '2000-01-01T00:00:00Z')] })).toThrow(/before now/);
    expect(() => evaluate({ offer: caseAOffer(), intent: { ...caseAIntent(), currency: 'USD', maxTotal: { currency: 'EUR', minor: '1' } }, now: A_NOW })).toThrow(EngineInputError);
  });
});

describe('SEM-11 plan-query output is invariant to the order of caller plans', () => {
  it('[p1, p2] and [p2, p1] → byte-identical JSON', () => {
    const o = caseAOffer({ addOns: [addOn('g')] });
    const p1 = plan('intro', ['g'], null, A_NOW), p2 = plan('onetime', [], null, A_NOW);
    const x = JSON.stringify(evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW, plans: [p1, p2] }));
    expect(JSON.stringify(evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW, plans: [p2, p1] }))).toBe(x);
  });
});

describe('domain additions are optional and validated', () => {
  it('scope.zone is a Fact<string>; an invalid IANA zone is rejected', () => {
    const o = (z: Fact<string>): Offer => ({ ...caseAOffer(), scope: { ...scope, zone: z } });
    expect(() => evaluate({ offer: o(obs('Mars/Olympus')), intent: caseAIntent(), now: A_NOW })).toThrow(/invalid time zone/);
    expect(evaluate({ offer: o(utcZone), intent: caseAIntent(), now: A_NOW }).state).toBe('VIOLATION_FOUND');
    const addOnShape: OfferAddOn = addOn('z');
    expect(addOnShape.optional.kind).toBe('observed');
  });
});

// ── Re-verification findings ND-1..ND-5 (synthetic fictional data) ───────────────────────────

describe('reverify ND-1 calendar taint covers every instant the exit fee consults', () => {
  // Monthly 2000 from purchase, 12-period term, remaining-fraction fee 1/1, cutoff = charge (lead 0).
  const feeOffer = (z?: string): Offer => offer({
    scope: zoneScope(z),
    options: [option('m', {
      dueNow: na('first month billed as the monthly charge'),
      recurring: obs({ amount: usd(2000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }),
      minimumTermPeriods: obs(12),
      exitFee: obs({ kind: 'remaining_fraction' as const, num: 1, den: 1 }),
    })],
    cancellation: {
      effectiveOn: obs<'request' | 'completion'>('request'), processing: obs({ maxSec: '0', maxClosed: true }),
      cutoff: obs({ kind: 'after_purchase', offset: seconds(0) }), inclusivity: obs<'before' | 'at_or_before'>('before'),
      accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end'),
    },
  });
  // Horizon of one day: the term-charge instants that decide the fee lie months past it.
  const i = intent({ recurrencePolicy: 'recurring_ok', horizonEnd: '2026-11-27T00:00:00Z', maxExitFee: usd(9000) });
  it('(a) no false SUPPORTED: unevidenced zone → UNRESOLVED with a scope.zone gap; Sydney → VIOLATION_FOUND', () => {
    const p = plan('m', [], '2027-06-26T00:30:00Z');
    const d = evaluate({ offer: feeOffer(), intent: i, now: NOW, plans: [p] });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'scope.zone' });
    expect(d.worlds[0]?.openFields).toContainEqual({ field: 'scope.zone', kind: 'unknown' });
    const syd = evaluate({ offer: feeOffer('Australia/Sydney'), intent: i, now: NOW, plans: [p] });
    expect(syd.state).toBe('VIOLATION_FOUND');
    expect(syd.worlds[0]?.exitFee).toMatchObject({ kind: 'known', amount: usd(10000) });
  });
  it('(b) no false definite VIOLATION: unevidenced zone → UNRESOLVED (non-definite witness); New York → SUPPORTED', () => {
    const p = plan('m', [], '2027-06-25T23:30:00Z');
    const d = evaluate({ offer: feeOffer(), intent: i, now: NOW, plans: [p] });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.witnesses.find((w) => w.constraintId === 'max_exit_fee')?.definite).toBe(false);
    expect(d.worlds[0]?.constraints.max_exit_fee.dependsOnUnknown).toContain('scope.zone');
    expect(evaluate({ offer: feeOffer('America/New_York'), intent: i, now: NOW, plans: [p] }).state).toBe('SUPPORTED_IN_MODEL');
  });
  it('(c) a long processing delay carries the effective instant (and the taint window) past the horizon', () => {
    const o = feeOffer();
    const r = '2026-11-26T12:00:00Z';
    o.cancellation.effectiveOn = obs<'request' | 'completion'>('completion');
    o.cancellation.processing = obs({ maxSec: String((Date.parse('2027-06-26T00:30:00Z') - Date.parse(r)) / 1000), maxClosed: true });
    const d = evaluate({ offer: o, intent: i, now: NOW, plans: [plan('m', [], r)], clarify: false });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'scope.zone' });
  });
  it('(d) evidenced zone: month-end clamping that decides the fee is a calendar.month_end gap, never SUPPORTED', () => {
    const now = '2027-01-31T10:00:00Z';
    const o = feeOffer('UTC');
    // Constrain: charge #1 on Feb 28 is charged before e = Mar 1 (fee 20000 ≤ 21000); a non-clamping
    // reading puts it after e (fee 22000 > 21000).
    const i2 = intent({ recurrencePolicy: 'recurring_ok', horizonEnd: '2027-02-01T10:00:00Z', maxExitFee: usd(21000), confirmedAt: now });
    const d = evaluate({ offer: o, intent: i2, now, plans: [plan('m', [], '2027-03-01T00:00:00Z', now)] });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'calendar.month_end' });
    expect(d.worlds[0]?.exitFee).toMatchObject({ kind: 'known', amount: usd(20000) });
  });
  it('control: an evidenced zone with no month-end/DST dependence stays decisive', () => {
    const d = evaluate({ offer: feeOffer('UTC'), intent: i, now: NOW, plans: [plan('m', [], '2027-06-26T00:30:00Z')] });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    expect(d.worlds[0]?.exitFee).toMatchObject({ kind: 'known', amount: usd(8000) });
  });
});

describe('reverify ND-2 a violation resting on an interpretation never yields NO_SUPPORTED_PLAN', () => {
  it('month-end clamping alone: plan query UNRESOLVED with calendar.month_end, agreeing with verify', () => {
    const now = '2027-01-31T10:00:00Z';
    const o = offer({
      options: [option('m', { recurring: obs({ amount: usd(999), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }) })],
      addOns: [addOn('wrap', { amount: obs(usd(0)), initiallySelected: false })],
    });
    const i = intent({ horizonEnd: '2027-03-01T00:00:00Z', confirmedAt: now });
    const ps = [plan('m', [], null, now), plan('m', ['wrap'], null, now)];
    const v = evaluate({ offer: o, intent: i, now, plans: [ps[0] as Plan] });
    const q = evaluate({ offer: o, intent: i, now, plans: ps });
    for (const d of [v, q]) {
      expect(d.state).toBe('UNRESOLVED');
      expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'calendar.month_end' });
      expect(d.witnesses.every((w) => !w.definite)).toBe(true);
    }
    expect(q.planSearch?.message).toContain('calendar.month_end');
  });
  it('a violation under only one of exhaustive worded readings: UNRESOLVED (no decisive reason), not NO_SUPPORTED_PLAN', () => {
    const o = offer({
      options: [option('x', { dueNow: alts([['hi', usd(5000), 'wording'], ['lo', usd(100), 'wording']]) })],
      addOns: [addOn('a', { amount: obs(usd(0)), initiallySelected: false })],
    });
    const i = intent({ maxTotal: usd(1000) });
    const q = evaluate({ offer: o, intent: i, now: NOW, plans: [plan('x', []), plan('x', ['a'])] });
    expect(q.coverage.gaps).toEqual([]);
    expect(q.state).toBe('UNRESOLVED');
    expect(q.planSearch?.message).toMatch(/only under some readings/);
    expect(evaluate({ offer: o, intent: i, now: NOW, plans: [plan('x', [])] }).state).toBe('UNRESOLVED');
  });
  it('control: definite violations in every candidate with complete coverage stay NO_SUPPORTED_PLAN', () => {
    const o = offer({ options: [option('x', { dueNow: obs(usd(5000)) })], addOns: [addOn('a', { amount: obs(usd(0)), initiallySelected: false })] });
    expect(evaluate({ offer: o, intent: intent({ maxTotal: usd(1000) }), now: NOW, plans: [plan('x', []), plan('x', ['a'])] }).state).toBe('NO_SUPPORTED_PLAN');
  });
});

describe('reverify ND-3 trueTotal never reports a projection from a truncated enumeration', () => {
  const o = offer({ options: [option('m', { dueNow: alts([['hi', usd(999), 'wording'], ['lo', usd(100), 'wording']]) })] });
  const i = intent({ recurrencePolicy: 'recurring_ok' });
  it('step caps that truncate the projection give null + cap:projection, never one reading as definite', () => {
    let capped = 0;
    for (let s = 1; s <= 60; s++) {
      const t = trueTotal({ offer: o, intent: i, now: NOW, limits: { maxSteps: s } });
      // Two readings: a single definite projection would silently drop one of them.
      expect(t.projectedToHorizon).toBeNull();
      if (t.projectedRange === null) { expect(t.unknowns).toContain('cap:projection'); capped++; }
      else expect(t.projectedRange).toEqual({ min: usd(100), max: usd(999) });
    }
    expect(capped).toBeGreaterThan(0);
  });
  it('control: default limits give the full range 100..999', () => {
    const t = trueTotal({ offer: o, intent: i, now: NOW });
    expect(t.projectedToHorizon).toBeNull();
    expect(t.projectedRange).toEqual({ min: usd(100), max: usd(999) });
    expect(t.unknowns).not.toContain('cap:projection');
  });
});

describe('reverify ND-4 reconcileExpectations without a recommended or evaluated baseline plan', () => {
  const now = NOW;
  it('every evaluated plan definitely violates → mismatch', () => {
    const o = offer({ options: [option('x', { dueNow: obs(usd(5000)) })], addOns: [addOn('a', { initiallySelected: false }), addOn('b', { initiallySelected: false })] });
    const d = evaluate({ offer: o, intent: intent({ maxTotal: usd(1000) }), now, plans: [plan('x', ['a']), plan('x', ['b'])] });
    expect(d.state).toBe('NO_SUPPORTED_PLAN');
    expect(reconcileExpectations(d).find((c) => c.constraintId === 'max_total')).toMatchObject({ status: 'mismatch' });
  });
  it('only some evaluated plans definitely violate → uncertain with an accurate count, never "No current modelled result"', () => {
    const o = offer({ options: [option('x', { dueNow: obs(usd(500)) })], addOns: [addOn('a', { amount: obs(usd(5000)), initiallySelected: false }), addOn('b', { amount: unk(), initiallySelected: false })] });
    const d = evaluate({ offer: o, intent: intent({ maxTotal: usd(1000) }), now, plans: [plan('x', ['a']), plan('x', ['b'])] });
    expect(d.planSearch?.recommended).toBeNull();
    const c = reconcileExpectations(d).find((x) => x.constraintId === 'max_total');
    expect(c?.status).toBe('uncertain');
    expect(c?.detail).toMatch(/in 1 of 2 evaluated plans/);
  });
});

describe('reverify ND-5 minimumCommitted for ordinary weekly subscriptions', () => {
  const weekly = (effectiveOn: 'request' | 'completion', exitFee: Fact<{ kind: 'remaining_fraction'; num: number; den: number } | { kind: 'fixed'; amount: ReturnType<typeof usd> }>): Offer => offer({
    options: [option('w', {
      dueNow: obs(usd(999)),
      recurring: obs({ amount: usd(500), period: calendarDays(7), first: { kind: 'after_purchase', offset: calendarDays(7) } }),
      minimumTermPeriods: obs(4), exitFee,
    })],
    cancellation: {
      effectiveOn: obs(effectiveOn), processing: obs({ maxSec: String(2 * 86400), maxClosed: true }),
      cutoff: obs({ kind: 'after_purchase', offset: calendarDays(7) }), inclusivity: obs<'before' | 'at_or_before'>('before'), accessEnd: unk(),
    },
  });
  const i = intent({ recurrencePolicy: 'recurring_ok', horizonEnd: '2027-11-01T00:00:00Z' });
  const fraction = obs({ kind: 'remaining_fraction' as const, num: 1, den: 1 });
  for (const eff of ['request', 'completion'] as const) {
    it(`${eff}: about a year of weekly renewals gives a minimum (no cap), equal to the exhaustive plan-search minimum`, () => {
      const o = weekly(eff, fraction);
      const t = trueTotal({ offer: o, intent: i, now: NOW });
      expect(t.unknowns).not.toContain('cap:candidate_plans');
      // Cancelling at purchase: 999 + a 4 × 500 exit fee; any later cancel costs at least as much.
      expect(t.minimumCommitted).toEqual(usd(2999));
      // Cross-check against every engine cancel-time candidate (generous candidate cap).
      const px = planExits({ offer: o, intent: i, now: NOW, clarify: false, limits: { maxCandidatePlans: 256, maxSteps: 1_000_000 } });
      expect(px.coverage.gaps.some((g) => g.kind === 'cap')).toBe(false);
      const worst = (px.planSearch?.candidates ?? []).map((c) => c.worstTotal);
      expect(worst.every((w) => w !== null)).toBe(true);
      expect(worst.reduce((m, w) => (w !== null && BigInt(w.minor) < m ? BigInt(w.minor) : m), 1n << 60n)).toBe(2999n);
    }, 20_000);
  }
  it('a fixed exit fee is not monotone (no reduction): the minimum is after the term, within the dedicated candidate cap', () => {
    const o = weekly('request', obs({ kind: 'fixed' as const, amount: usd(3000) }));
    // Cancelling at purchase costs 999 + 3000; serving the 4-week term costs 999 + 4 × 500.
    for (const horizonEnd of ['2027-02-01T00:00:00Z', '2028-11-01T00:00:00Z']) {
      const t = trueTotal({ offer: o, intent: intent({ recurrencePolicy: 'recurring_ok', horizonEnd }), now: NOW });
      expect(t.minimumCommitted).toEqual(usd(2999));
      expect(t.unknowns).toEqual([]);
    }
  }, 30_000); // review: explicit timeout (two long horizons); the global timeout is unchanged
});

describe('final hunt F1..F5 money summaries never rest on an unevidenced reading', () => {
  it('F1: no evidenced zone → no projection, minimum or overall range (the true values differ by zone)', () => {
    const now = '2027-03-01T02:00:00Z';
    const noZone = { merchantKey: 'fictional-store', observedAt: now, language: 'en' };
    const mk = (sc: Offer['scope']): Offer => offer({ scope: sc, options: [option('m', {
      dueNow: obs(usd(1000)),
      fixedCharges: obs({ amount: usd(1000), count: 1, period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }),
    })] });
    const i = intent({ horizonEnd: '2027-03-31T00:00:00Z', confirmedAt: now, maxTotal: usd(1500) });
    const d = evaluate({ offer: mk(noZone), intent: i, now });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.uncertainty?.overallRange).toBeNull();
    expect(d.uncertainty?.groups.every((g) => g.range === null && !g.note.includes('bounded, complete'))).toBe(true);
    const t = trueTotal({ offer: mk(noZone), intent: i, now });
    expect(t.projectedToHorizon).toBeNull();
    expect(t.projectedRange).toBeNull();
    expect(t.minimumCommitted).toBeNull();
    expect(t.unknowns).toContain('scope.zone');
    expect(t.dueNow).toEqual(usd(1000)); // due now does not rest on calendar arithmetic
    // Evidenced New York zone: the fixed charge falls on 29 Mar 01:00Z, inside the horizon.
    const ny = { ...noZone, zone: obs('America/New_York') };
    expect(evaluate({ offer: mk(ny), intent: i, now }).state).toBe('VIOLATION_FOUND');
    const tz = trueTotal({ offer: mk(ny), intent: i, now });
    expect(tz.projectedToHorizon).toEqual(usd(2000));
    expect(tz.minimumCommitted).toEqual(usd(2000));
  });

  it('F2: an unselected add-on of unknown optionality makes due now, projection and minimum unknown', () => {
    const mk = (optional: Fact<boolean>): Offer => offer({ options: [option('x', { dueNow: obs(usd(1000)) })], addOns: [addOn('svc', { amount: obs(usd(500)), optional, initiallySelected: false })] });
    const i = intent({ maxTotal: usd(1200) });
    const d = evaluate({ offer: mk(unk('optional?')), intent: i, now: NOW });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.uncertainty?.overallRange).toBeNull();
    const t = trueTotal({ offer: mk(unk('optional?')), intent: i, now: NOW });
    expect(t.dueNow).toBeNull();
    expect(t.projectedToHorizon).toBeNull();
    expect(t.projectedRange).toBeNull();
    expect(t.minimumCommitted).toBeNull();
    expect(t.unknowns).toContain('addon:svc.optional');
    // Mandatory (determinate): 1500 everywhere, VIOLATION_FOUND.
    expect(evaluate({ offer: mk(obs(false)), intent: i, now: NOW }).state).toBe('VIOLATION_FOUND');
    const m = trueTotal({ offer: mk(obs(false)), intent: i, now: NOW });
    expect([m.dueNow, m.projectedToHorizon, m.minimumCommitted]).toEqual([usd(1500), usd(1500), usd(1500)]);
    // Evidenced optional and not selected: 1000 everywhere.
    const o = trueTotal({ offer: mk(obs(true)), intent: i, now: NOW });
    expect([o.dueNow, o.projectedToHorizon, o.minimumCommitted]).toEqual([usd(1000), usd(1000), usd(1000)]);
  });

  it('F2 (selected): a kept add-on of unknown optionality leaves the minimum unknown, the as-selected values exact', () => {
    const o = offer({ options: [option('x', { dueNow: obs(usd(1000)) })], addOns: [addOn('svc', { amount: obs(usd(500)), optional: unk('optional?'), initiallySelected: true })] });
    const t = trueTotal({ offer: o, intent: intent({ maxTotal: usd(2000) }), now: NOW });
    expect(t.dueNow).toEqual(usd(1500));
    expect(t.projectedToHorizon).toEqual(usd(1500));
    expect(t.minimumCommitted).toBeNull();
    expect(t.unknowns).toContain('addon:svc.optional');
  });

  describe('F3: a fixed and a recurring occurrence on the same instant are an overlap ambiguity', () => {
    const o = offer({ options: [option('m', {
      dueNow: obs(usd(0), '$0 today'),
      fixedCharges: obs({ amount: usd(1000), count: 3, period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }, '3 intro months at $10'),
      recurring: obs({ amount: usd(3000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(3) } }, 'then $30/month'),
    })] });
    const i = (max: number) => intent({ recurrencePolicy: 'recurring_ok', horizonEnd: '2027-03-01T00:00:00Z', maxTotal: usd(max) });
    it('budget 5500: UNRESOLVED (never a definite double-count violation), overlap gap, uncertain renewal', () => {
      const d = evaluate({ offer: o, intent: i(5500), now: NOW });
      expect(d.state).toBe('UNRESOLVED');
      expect(d.witnesses.some((w) => w.definite)).toBe(false);
      expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'option:m.recurring.overlap' });
      const w = d.worlds[0];
      expect(w?.total).toBeNull();
      // One payment or two on 26 Feb: at least max(1000, 3000) is paid there; 1000 more is uncertain.
      expect(w?.lowerBound).toEqual(usd(5000));
      expect(w?.cashflows.filter((c) => c.at === '2027-02-26T00:00:00Z').map((c) => c.amount)).toEqual([usd(3000)]);
      expect(w?.uncertainCharges.find((c) => c.id === 'recurring#0')?.amount).toEqual(usd(1000));
      // A recurring-series payment occurs there under either reading.
      expect(w?.constraints.recurrence.verdict).toBe('SAT');
      const t = trueTotal({ offer: o, intent: i(5500), now: NOW });
      expect(t.projectedToHorizon).toBeNull();
      expect(t.minimumCommitted).toBeNull();
      expect(t.unknowns).toContain('option:m.recurring.overlap');
    });
    it('budget 4500: exceeded under either reading (≥ 5000) → VIOLATION_FOUND stays', () => {
      expect(evaluate({ offer: o, intent: i(4500), now: NOW }).state).toBe('VIOLATION_FOUND');
    });
    it('no_renewal_charge: the renewal occurs under either reading → VIOLATION_FOUND', () => {
      const d = evaluate({ offer: o, intent: intent({ recurrencePolicy: 'no_renewal_charge', horizonEnd: '2027-03-01T00:00:00Z' }), now: NOW });
      expect(d.state).toBe('VIOLATION_FOUND');
      expect(d.worlds[0]?.constraints.recurrence.verdict).toBe('VIOL');
    });
    it('both series at the purchase instant with a $0 due now: due now unknown', () => {
      const p = offer({ options: [option('m', {
        dueNow: obs(usd(0)),
        fixedCharges: obs({ amount: usd(1000), count: 1, period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }),
        recurring: obs({ amount: usd(3000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }),
      })] });
      // Horizon before the second renewal: 1000 (one charge) or 4000 (two); budget 3000.
      const j = intent({ recurrencePolicy: 'recurring_ok', horizonEnd: '2026-12-20T00:00:00Z', maxTotal: usd(3000) });
      const t = trueTotal({ offer: p, intent: j, now: NOW });
      expect(t.dueNow).toBeNull();
      expect(t.unknowns).toContain('option:m.recurring.overlap');
      expect(evaluate({ offer: p, intent: j, now: NOW }).state).toBe('UNRESOLVED');
    });
  });

  describe('F4: mandatory charges dated before purchase are never silently dropped', () => {
    const fixedOffer = (due: number) => offer({ options: [option('m', {
      dueNow: obs(usd(due)),
      fixedCharges: obs({ amount: usd(5000), count: 1, period: calendarMonths(1), first: { kind: 'absolute', at: '2026-11-25T00:00:00Z' } }, 'one payment of $50 on Nov 25'),
    })] });
    it('fixed charge dated yesterday: not SUPPORTED, unsupported gap, minimum null, uncertain charge', () => {
      const i = intent({ maxTotal: usd(1000) });
      const d = evaluate({ offer: fixedOffer(0), intent: i, now: NOW });
      expect(d.state).toBe('UNRESOLVED');
      expect(d.coverage.complete).toBe(false);
      expect(d.coverage.gaps).toContainEqual({ kind: 'unsupported', id: 'charge_before_purchase' });
      expect(d.worlds[0]?.total).toBeNull();
      expect(d.worlds[0]?.uncertainCharges.map((c) => c.id)).toContain('fixed#0');
      const t = trueTotal({ offer: fixedOffer(0), intent: i, now: NOW });
      expect(t.minimumCommitted).toBeNull();
      expect(t.dueNow).toBeNull();
      expect(t.unknowns).toContain('unsupported:charge_before_purchase');
    });
    it('a definite violation from charges that are certain still stands', () => {
      expect(evaluate({ offer: fixedOffer(2000), intent: intent({ maxTotal: usd(1000) }), now: NOW }).state).toBe('VIOLATION_FOUND');
    });
    it('yearly renewal dated yesterday: no_renewal_charge is not SUPPORTED', () => {
      const o = offer({ options: [option('y', {
        recurring: obs({ amount: usd(9900), period: { unit: 'calendar_year', n: 1 }, first: { kind: 'absolute', at: '2026-11-25T00:00:00Z' } }),
      })] });
      const d = evaluate({ offer: o, intent: intent({ recurrencePolicy: 'no_renewal_charge' }), now: NOW });
      expect(d.state).toBe('UNRESOLVED');
      expect(d.coverage.gaps).toContainEqual({ kind: 'unsupported', id: 'charge_before_purchase' });
      expect(d.worlds[0]?.constraints.recurrence.verdict).toBe('UNK');
    });
  });

  it('F5: a projection resting on the month-end constrain policy is not exact (verdict unchanged)', () => {
    const now = '2027-01-31T01:30:00Z';
    const o = offer({ scope: { merchantKey: 'f', observedAt: now, language: 'en', zone: obs('UTC') }, options: [option('m', {
      dueNow: obs(usd(1000)),
      recurring: obs({ amount: usd(1000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }),
    })] });
    const i = intent({ recurrencePolicy: 'recurring_ok', horizonEnd: '2027-03-01T00:00:00Z', confirmedAt: now, maxTotal: usd(5000) });
    const d = evaluate({ offer: o, intent: i, now });
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    expect(d.uncertainty?.overallRange).toBeNull();
    const t = trueTotal({ offer: o, intent: i, now });
    expect(t.projectedToHorizon).toBeNull();
    expect(t.projectedRange).toBeNull();
    expect(t.minimumCommitted).toBeNull();
    expect(t.unknowns).toContain('calendar.month_end');
  });
});
