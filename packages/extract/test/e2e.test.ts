/**
 * End-to-end: synthetic capture → rulesExtract → validateProposal → compileOffer → engine.evaluate,
 * compared with the engine's own hand-built fixtures (packages/engine/test/fixtures.ts).
 * @sd/engine is imported in tests only.
 */
import { describe, expect, it } from 'vitest';
import { calendarDays, type Fact, type Offer } from '@sd/domain';
import { evaluate, planExits, type EngineDecision } from '../../engine/src/index.js';
import { A_NOW, B_NOW, caseAIntent, caseAOffer, caseAOneTime, caseAIntro, caseBIntent, caseBOffer, obs, unk, usd } from '../../engine/test/fixtures.js';
import { compileOffer, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, giftWrap, honestTrial, mealKit, requestEffectiveTrial, ambiguousTrial, missingRenewalPrice, businessDaysTrial } from './fixtures.js';
import type { CaptureResult } from '@sd/domain';

async function pipeline(c: CaptureResult): Promise<Offer> {
  const p = rulesExtract(c);
  expect(p).not.toBeNull();
  const v = validateProposal(p, c);
  expect(v.ok).toBe(true);
  expect(v.rejected).toEqual([]); // rules output always re-validates
  return (await compileOffer(v.proposal!, c, CTX)).offer;
}

const TRIAL_END = { kind: 'after_purchase' as const, offset: calendarDays(7) };
/** Engine fixture B re-anchored to "7 days after purchase" (what the page states) with completion semantics. */
const fixtureHonestTrial = () => caseBOffer(
  { effectiveOn: obs<'request' | 'completion'>('completion'), cutoff: obs(TRIAL_END) },
  { recurring: obs({ amount: usd(11988), period: { unit: 'calendar_year', n: 1 }, first: TRIAL_END }) },
);
const plan = (cancelRequestAt: string | null) => [{ optionId: 'main', addOnIds: [], purchaseAt: B_NOW, cancelRequestAt }];
const fplan = (cancelRequestAt: string | null) => [{ optionId: 'annual', addOnIds: [], purchaseAt: B_NOW, cancelRequestAt }];
const totals = (d: EngineDecision) => d.worlds.map((w) => w.total?.minor ?? null);

describe('honest annual trial vs engine fixture B (completion semantics)', () => {
  it('no cancellation: VIOLATION_FOUND in both, same definite witness', async () => {
    const o = await pipeline(honestTrial());
    const a = evaluate({ offer: o, intent: caseBIntent(), now: B_NOW });
    const b = evaluate({ offer: fixtureHonestTrial(), intent: caseBIntent(), now: B_NOW });
    expect(a.state).toBe('VIOLATION_FOUND');
    expect(a.state).toBe(b.state);
    expect(a.witnesses.filter((w) => w.definite).map((w) => w.constraintId).sort()).toEqual(b.witnesses.filter((w) => w.definite).map((w) => w.constraintId).sort());
  });

  it('cancel 24h before the renewal with ≤72h processing: VIOLATION_FOUND in both, same delay atoms', async () => {
    const o = await pipeline(honestTrial());
    const a = evaluate({ offer: o, intent: caseBIntent(), now: B_NOW, plans: plan('2026-12-02T00:00:00Z') });
    const b = evaluate({ offer: fixtureHonestTrial(), intent: caseBIntent(), now: B_NOW, plans: fplan('2026-12-02T00:00:00Z') });
    expect(a.state).toBe('VIOLATION_FOUND');
    expect(a.state).toBe(b.state);
    expect(a.worlds.map((w) => w.processingSec)).toEqual(b.worlds.map((w) => w.processingSec));
  });

  it('cancel at purchase: fixture is SUPPORTED; compiled is UNRESOLVED because the page never evidences "no minimum term / no exit fee / no fixed charges" (contract gap, never assumed)', async () => {
    const o = await pipeline(honestTrial());
    const a = evaluate({ offer: o, intent: caseBIntent(), now: B_NOW, plans: plan(B_NOW) });
    const b = evaluate({ offer: fixtureHonestTrial(), intent: caseBIntent(), now: B_NOW, plans: fplan(B_NOW) });
    expect(b.state).toBe('SUPPORTED_IN_MODEL');
    expect(a.state).toBe('UNRESOLVED');
    expect(a.state).not.toBe('SUPPORTED_IN_MODEL');
    // Once those three absences are evidenced (e.g. future contract fields), the states agree.
    const patched: Offer = { ...o, options: o.options.map((x) => ({ ...x, minimumTermPeriods: obsNa(), exitFee: obsNa(), fixedCharges: obsNa() })) };
    expect(evaluate({ offer: patched, intent: caseBIntent(), now: B_NOW, plans: plan(B_NOW) }).state).toBe(b.state);
  });

  it('request-effective variant: a timely request is never VIOLATION; missing processing bound is not consulted', async () => {
    const o = await pipeline(requestEffectiveTrial());
    expect(o.cancellation.effectiveOn).toMatchObject({ kind: 'observed', value: 'request' });
    const a = evaluate({ offer: o, intent: caseBIntent(), now: B_NOW, plans: plan('2026-12-02T12:00:00Z') });
    expect(a.state).not.toBe('VIOLATION_FOUND');
    expect(a.worlds.every((w) => w.cashflows.every((c) => c.amount.minor === '0'))).toBe(true);
  });

  it('ambiguous / unbounded processing: never SUPPORTED, never a definite violation for a timely request', async () => {
    const o = await pipeline(ambiguousTrial());
    const d = evaluate({ offer: o, intent: caseBIntent(), now: B_NOW, plans: plan('2026-12-02T12:00:00Z') });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.missing.join(' ')).toContain('cancellation.processing');
  });

  it('missing renewal price: UNRESOLVED and the renewal is never counted as zero', async () => {
    const o = await pipeline(missingRenewalPrice());
    const d = evaluate({ offer: o, intent: caseBIntent(), now: B_NOW });
    expect(d.state).toBe('UNRESOLVED');
    expect(totals(d).every((t) => t === null)).toBe(true);
  });

  it('business-days processing: unsupported entry blocks SUPPORTED even for a cancel-at-purchase plan', async () => {
    const o = await pipeline(businessDaysTrial());
    expect(o.unsupported).toContain('processing_in_business_days');
    const d = evaluate({ offer: o, intent: caseBIntent(), now: B_NOW, plans: plan(B_NOW) });
    expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
  });
});

/** Test-only patch standing in for evidence the frozen proposal contract cannot carry yet. */
function obsNa<T>(): Fact<T> { return { kind: 'not_applicable', refs: [{ evidenceId: 'ev_test', quote: 'test-only patch' }] }; }

describe('unevidenced merchant zone', () => {
  it('same honest trial without "All times are UTC": engine reports scope.zone and never gives a definite answer', async () => {
    const c = honestTrial();
    const noTz = { ...c, snippets: c.snippets.filter((s) => s.evidenceId !== 'ev_tz') };
    const o = await pipeline(noTz);
    expect(o.scope.zone).toBeUndefined();
    for (const p of [undefined, plan(B_NOW), plan('2026-12-02T00:00:00Z')]) {
      const d = evaluate({ offer: o, intent: caseBIntent(), now: B_NOW, ...(p ? { plans: p } : {}) });
      expect(d.state).toBe('UNRESOLVED');
      expect(d.coverage.gaps).toContainEqual({ kind: 'missing_field', field: 'scope.zone' });
    }
  });
});

describe('meal kit vs engine fixture A', () => {
  const fixture = () => caseAOffer({ optionsComplete: false });
  it('selected intro: VIOLATION_FOUND on quantity and budget, total 6997 exactly, in both', async () => {
    const o = await pipeline(mealKit());
    const a = evaluate({ offer: o, intent: caseAIntent(), now: A_NOW });
    const b = evaluate({ offer: fixture(), intent: caseAIntent(), now: A_NOW });
    expect(a.state).toBe('VIOLATION_FOUND');
    expect(a.state).toBe(b.state);
    expect(totals(a)).toEqual(['6997']);
    expect(totals(a)).toEqual(totals(b));
    expect(a.worlds[0]?.cashflows.map((c) => c.amount.minor)).toEqual(['999', '2999', '2999']);
    expect(a.witnesses.filter((w) => w.definite).map((w) => w.constraintId).sort()).toEqual(['max_total', 'quantity']);
  });

  it('budget $30, one-time option: SUPPORTED_IN_MODEL at 2699 in both', async () => {
    const o = await pipeline(mealKit());
    const onetime = o.options.find((x) => x.label.startsWith('One box'))!.id;
    const a = evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW, plans: [{ optionId: onetime, addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null }] });
    const b = evaluate({ offer: fixture(), intent: caseAIntent(3000), now: A_NOW, plans: [{ optionId: 'onetime', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null }] });
    expect(a.state).toBe('SUPPORTED_IN_MODEL');
    expect(a.state).toBe(b.state);
    expect(totals(a)).toEqual(['2699']);
  });

  it('option search at $25 with an incomplete option list: UNRESOLVED in both (rules never claim optionsComplete)', async () => {
    const o = await pipeline(mealKit());
    expect(o.optionsComplete).toBe(false);
    const a = planExits({ offer: o, intent: caseAIntent(), now: A_NOW, searchOptions: true });
    const b = planExits({ offer: fixture(), intent: caseAIntent(), now: A_NOW, searchOptions: true });
    expect(a.state).toBe('UNRESOLVED');
    expect(a.state).toBe(b.state);
    expect(a.planSearch?.message).toBe(b.planSearch?.message);
  });

  it('unknown shipping: one-time total is null (not 2699), UNRESOLVED like fixture A′', async () => {
    const o = await pipeline(mealKit('Shipping is calculated at checkout.', 'onetime'));
    const a = evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW });
    const b = evaluate({ offer: caseAOffer({ options: [caseAIntro(), caseAOneTime({ extraFees: unk('shipping') })], selectedOptionId: 'onetime', optionsComplete: false }), intent: caseAIntent(3000), now: A_NOW });
    expect(a.state).toBe('UNRESOLVED');
    expect(a.state).toBe(b.state);
    expect(totals(a)).toEqual([null]);
  });

  it('preselected optional add-on: baseline over a $30 budget is a violation; dropping the add-on is SUPPORTED', async () => {
    const o = await pipeline(giftWrap());
    const add = o.addOns[0]!;
    expect(add).toMatchObject({ initiallySelected: true, appliesTo: 'due_now', amount: { kind: 'observed', value: { currency: 'USD', minor: '400' } }, optional: { kind: 'observed', value: true } });
    expect(evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW }).state).toBe('VIOLATION_FOUND');
    expect(evaluate({ offer: o, intent: caseAIntent(3000), now: A_NOW, plans: [{ optionId: 'main', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null }] }).state).toBe('SUPPORTED_IN_MODEL');
  });
});
