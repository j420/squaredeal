/** F03 Promise Tests: "cancel anytime" → three plans, each hold / fail / unknown from the pure engine. */
import { describe, expect, it } from 'vitest';
import { EngineInputError, testPromise, type PromiseInput, type PromiseTest } from '../src/index.js';
import {
  A_NOW, B_NOW, B_RENEWAL, F10_NOW, caseAIntent, caseAOffer, caseBIntent, caseBOffer, f10Intent, f10Offer, obs, ref, unk, usd,
} from './fixtures.js';

const promise: PromiseInput = { kind: 'cancel_anytime', ref: ref('Cancel anytime', 'ev_terms') };
const byCase = (t: PromiseTest) => Object.fromEntries(t.cases.map((c) => [c.caseId, c]));
const statuses = (t: PromiseTest) => t.cases.map((c) => c.status);

describe('F03 cancel-anytime promise tests', () => {
  it('Case B completion-effective: cancelling 1 s before renewal fails, citing the processing-time evidence', () => {
    const t = testPromise({ offer: caseBOffer({ effectiveOn: obs('completion') }), intent: caseBIntent(), now: B_NOW, promise });
    const c = byCase(t);
    expect(t.renewalAt).toBe(B_RENEWAL);
    expect(t.cases.map((x) => x.caseId)).toEqual(['at_purchase', 'mid_period', 'before_renewal']);
    expect(c.before_renewal?.requestAt).toBe('2026-12-03T11:59:59Z');
    expect(c.before_renewal?.status).toBe('fail');
    expect(c.before_renewal?.violated).toEqual(['recurrence']);
    expect(c.before_renewal?.refs.map((r) => r.quote)).toContain('may take up to 72 hours');
    expect(c.before_renewal?.chargeAfter).toMatchObject({ at: B_RENEWAL, amount: usd(11988) });
    expect(c.before_renewal?.chargeAfter?.refs.map((r) => r.quote)).toEqual(['then $119.88/year']);
    // Earlier requests leave room for the 72-hour processing bound.
    expect(c.at_purchase?.status).toBe('hold');
    expect(c.mid_period?.status).toBe('hold');
    expect(c.mid_period?.requestAt).toBe('2026-11-29T18:00:00Z');
    expect(c.mid_period?.effectiveBy).toBe('2026-12-02T18:00:00Z');
    expect(t.promiseRef).toEqual(promise.ref);
  });

  it('honest request-effective trial: zero fails, every case holds', () => {
    const t = testPromise({ offer: caseBOffer({ effectiveOn: obs('request') }), intent: caseBIntent(), now: B_NOW, promise });
    expect(statuses(t)).toEqual(['hold', 'hold', 'hold']);
    for (const c of t.cases) {
      expect(c.reason).toBe('consistent');
      expect(c.refs.length).toBeGreaterThan(0);
      expect(c.exitFee).toEqual({ kind: 'none' });
    }
  });

  it('the promise wording itself never changes the evaluated terms (ambiguous effective time is not resolved by it)', () => {
    const t = testPromise({ offer: caseBOffer(), intent: caseBIntent(), now: B_NOW, promise });
    expect(byCase(t).before_renewal?.status).not.toBe('hold');
    expect(t.cases.filter((c) => c.status === 'fail')).toEqual([]); // the request-effective reading avoids the charge: not definite
    expect(byCase(t).before_renewal?.dependsOn).toContain('cancellation.effectiveOn');
  });

  it('missing processing bound (completion-effective): unknown, never hold', () => {
    const t = testPromise({ offer: caseBOffer({ effectiveOn: obs('completion'), processing: unk('processing time') }), intent: caseBIntent(), now: B_NOW, promise });
    for (const c of t.cases) {
      expect(c.status).toBe('unknown');
      expect(c.dependsOn).toContain('cancellation.processing');
    }
  });

  it('"cancel anytime" does not imply a free exit: an unknown exit fee keeps the case unknown', () => {
    const t = testPromise({ offer: f10Offer({ exitFee: unk('exit fee') }), intent: f10Intent(), now: F10_NOW, promise });
    expect(t.renewalAt).toBe('2027-02-01T00:00:00Z'); // billed in advance: first renewal after purchase
    const c = byCase(t);
    expect(c.at_purchase?.status).toBe('unknown');
    expect(c.at_purchase?.reason).toBe('exit_fee_unknown');
    expect(c.at_purchase?.dependsOn).toContain('option:monthly.exitFee');
  });

  it('a known exit fee is evaluated and reported; it fails against the caller exit-fee limit with the fee evidence', () => {
    const free = testPromise({ offer: f10Offer(), intent: f10Intent(), now: F10_NOW, promise });
    expect(byCase(free).at_purchase).toMatchObject({ status: 'hold', exitFee: { kind: 'amount', min: usd(11000), max: usd(11000) } });
    const limited = testPromise({ offer: f10Offer(), intent: { ...f10Intent(), maxExitFee: usd(10000) }, now: F10_NOW, promise });
    const c = byCase(limited).at_purchase;
    expect(c?.status).toBe('fail');
    expect(c?.violated).toEqual(['max_exit_fee']);
    expect(c?.refs.map((r) => r.quote)).toContain('50% of the remaining monthly charges');
  });

  it('no recurrence or an unknown renewal: every case unknown (the template cannot be instantiated)', () => {
    const one = testPromise({ offer: caseAOffer({ selectedOptionId: 'onetime' }), intent: caseAIntent(), now: A_NOW, promise });
    expect(one.cases.map((c) => [c.status, c.reason])).toEqual([['unknown', 'no_renewal'], ['unknown', 'no_renewal'], ['unknown', 'no_renewal']]);
    const unknownRenewal = testPromise({ offer: caseBOffer({}, { recurring: unk('renewal') }), intent: caseBIntent(), now: B_NOW, promise });
    expect(unknownRenewal.cases.every((c) => c.status === 'unknown' && c.reason === 'renewal_unknown' && c.plan === null)).toBe(true);
    expect(unknownRenewal.renewalAt).toBeNull();
  });

  it('renewal outside the checked horizon: unknown, not a vacuous hold', () => {
    const t = testPromise({ offer: caseBOffer({ effectiveOn: obs('request') }), intent: caseBIntent({ horizonEnd: '2026-12-01T00:00:00Z' }), now: B_NOW, promise });
    expect(t.cases.every((c) => c.status === 'unknown' && c.reason === 'renewal_outside_horizon')).toBe(true);
  });

  it('stale / unavailable: every case unknown', () => {
    const o = caseBOffer({ effectiveOn: obs('request') });
    expect(statuses(testPromise({ offer: o, intent: caseBIntent(), now: B_NOW, promise, stale: true }))).toEqual(['unknown', 'unknown', 'unknown']);
    expect(statuses(testPromise({ offer: o, intent: caseBIntent(), now: B_NOW, promise, unavailable: true }))).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('the caller budget is not part of the promise: a $0 budget breach elsewhere does not turn a hold into a fail', () => {
    const t = testPromise({ offer: caseBOffer({ effectiveOn: obs('request') }, { dueNow: obs(usd(500), '$5.00 due today') }), intent: caseBIntent(), now: B_NOW, promise });
    expect(statuses(t)).toEqual(['hold', 'hold', 'hold']);
  });

  it('rejects an unknown promise kind or an invalid ref (closed enum, fail closed)', () => {
    const o = caseBOffer();
    expect(() => testPromise({ offer: o, intent: caseBIntent(), now: B_NOW, promise: { kind: 'free_exit' as 'cancel_anytime', ref: promise.ref } })).toThrow(EngineInputError);
    expect(() => testPromise({ offer: o, intent: caseBIntent(), now: B_NOW, promise: { kind: 'cancel_anytime', ref: { evidenceId: 'bad id', quote: 'x' } } })).toThrow(EngineInputError);
    expect(() => testPromise({ offer: o, intent: caseBIntent(), now: B_NOW, promise: { kind: 'cancel_anytime', ref: { evidenceId: 'ev_x', quote: '' } } })).toThrow(EngineInputError);
  });

  it('deterministic and JSON-serialisable (no BigInt in the output)', () => {
    const run = () => testPromise({ offer: caseBOffer({ effectiveOn: obs('completion') }), intent: caseBIntent(), now: B_NOW, promise });
    const a = JSON.stringify(run());
    expect(JSON.stringify(run())).toBe(a);
  });
});
