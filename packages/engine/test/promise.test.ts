/** F03 Promise Tests: "cancel anytime" → three plans, each hold / fail / unknown from the pure engine. */
import { describe, expect, it } from 'vitest';
import { calendarDays, calendarMonths, seconds, type Fact, type Money } from '@sd/domain';
import { EngineInputError, testPromise, type PromiseInput, type PromiseTest } from '../src/index.js';
import {
  A_NOW, B_NOW, B_RENEWAL, F10_NOW, alts, caseAIntent, caseAOffer, caseBIntent, caseBOffer, f10Intent, f10Offer, intent, na, obs, offer, option, ref, scope, unk, usd,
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

  // ── review fixes (B2, a, b, d) ──────────────────────────────────────────────────────────
  const noTermOffer = (over: Parameters<typeof f10Offer>[0] = {}) => f10Offer({ minimumTermPeriods: na<number>('No minimum term.'), ...over });

  it('B2: no minimum term and the page silent on fees → never "hold", fee unknown, names the fee term', () => {
    const t = testPromise({ offer: noTermOffer({ exitFee: unk('exit fee') }), intent: { ...f10Intent(), maxExitFee: usd(0) }, now: F10_NOW, promise });
    for (const c of t.cases) {
      expect(c.status).toBe('unknown');
      expect(c.reason).toBe('exit_fee_unknown');
      expect(c.exitFee).toEqual({ kind: 'unknown' });
      expect(c.dependsOn).toContain('option:monthly.exitFee');
    }
  });

  it('B2: a stated fee with no minimum term has no evidenced trigger, so no case holds or fails on it', () => {
    // Aligned with the engine (FEATURES F10: missing fee trigger is unknown). Previously this test
    // expected a definite fail; that rested on an assumed trigger and was a false definite result.
    const o = noTermOffer({ exitFee: obs({ kind: 'fixed' as const, amount: usd(5000) }, '$50 cancellation fee') });
    for (const intent of [{ ...f10Intent(), maxExitFee: usd(1000) }, f10Intent()]) {
      const t = testPromise({ offer: o, intent, now: F10_NOW, promise });
      for (const c of t.cases) {
        expect(c.status).toBe('unknown');
        expect(c.reason).toBe('exit_fee_unknown');
        expect(c.violated).toEqual([]);
        expect(c.dependsOn).toContain(`option:${o.options[0]!.id}.exitFee`);
        expect(c.exitFee.kind).not.toBe('none');
      }
    }
  });

  it('B2: "none" only when the fee is evidenced not applicable; a stated term fee not falling due is "not_charged"', () => {
    const none = testPromise({ offer: noTermOffer({ exitFee: na('no cancellation fee') }), intent: f10Intent(), now: F10_NOW, promise });
    expect(none.cases.every((c) => c.status === 'hold' && c.exitFee.kind === 'none')).toBe(true);
    const short = f10Offer({ minimumTermPeriods: obs(1, '1-month minimum term') });
    const t = testPromise({ offer: short, intent: f10Intent(), now: F10_NOW, promise });
    expect(t.cases.map((c) => c.exitFee.kind)).toEqual(['not_charged', 'not_charged', 'not_charged']);
  });

  it('(a) billed in advance, completion-effective with 72 h processing: cancelling 1 s before renewal fails with evidence', () => {
    const o = noTermOffer({ exitFee: na('no cancellation fee') });
    o.cancellation = { ...o.cancellation, effectiveOn: obs<'request' | 'completion'>('completion', 'effective once processed'), processing: obs({ maxSec: '259200', maxClosed: true }, 'up to 72 hours') };
    const c = byCase(testPromise({ offer: o, intent: f10Intent(), now: F10_NOW, promise }));
    expect(c.at_purchase?.status).toBe('hold');
    expect(c.before_renewal?.status).toBe('fail');
    expect(c.before_renewal?.violated).toEqual(['recurrence']);
    expect(c.before_renewal?.refs.map((r) => r.quote)).toContain('up to 72 hours');
    expect(c.before_renewal?.chargeAfter?.at).toBe('2027-02-01T00:00:00Z');
  });

  it('(b) access needed until a date and access ends on request → flagged; at period end → not flagged', () => {
    const o = caseBOffer({ effectiveOn: obs('request'), accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('on_request', 'access ends when you cancel') });
    expect(testPromise({ offer: o, intent: caseBIntent({ accessUntil: '2026-12-01T00:00:00Z' }), now: B_NOW, promise }).accessMayEndOnCancel).toBe(true);
    expect(testPromise({ offer: o, intent: caseBIntent(), now: B_NOW, promise }).accessMayEndOnCancel).toBe(false);
    expect(testPromise({ offer: caseBOffer(), intent: caseBIntent({ accessUntil: '2026-12-01T00:00:00Z' }), now: B_NOW, promise }).accessMayEndOnCancel).toBe(false);
  });

  it('(d) identical request instants are reported once', () => {
    const o = caseBOffer({ effectiveOn: obs('request') }, { recurring: obs({ amount: usd(1), period: seconds(1), first: { kind: 'after_purchase', offset: seconds(1) } }, '1 cent per second') });
    const t = testPromise({ offer: o, intent: caseBIntent({ horizonEnd: '2026-11-26T00:01:00Z' }), now: B_NOW, promise });
    expect(t.cases.map((c) => c.caseId)).toEqual(['at_purchase']);
    expect(new Set(t.cases.map((c) => c.requestAt)).size).toBe(t.cases.length);
  });

  it('(A) a renewal violation that rests on an unevidenced time zone is never a definite fail; with an evidenced UTC zone it is', () => {
    const NOW = '2027-01-01T00:00:00Z';
    const mk = (zone: boolean) => offer({
      scope: zone ? { ...scope, observedAt: NOW } : { merchantKey: 'fictional-store', observedAt: NOW, language: 'en' },
      options: [option('monthly', {
        dueNow: na('first month billed as the first monthly charge'),
        recurring: obs({ amount: usd(2000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }, '$20/month billed in advance'),
      })],
      cancellation: {
        effectiveOn: obs<'request' | 'completion'>('completion', 'effective once processed'),
        processing: obs({ maxSec: '60', maxClosed: true }, 'processed within a minute'),
        cutoff: obs({ kind: 'after_purchase', offset: seconds(0) }, 'before the next billing date'),
        inclusivity: obs<'before' | 'at_or_before'>('before', 'before the next billing date'),
        accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end', 'until the end of the paid month'),
      },
    });
    const i = intent({ horizonEnd: '2027-06-01T00:00:00Z', confirmedAt: NOW });
    const noZone = byCase(testPromise({ offer: mk(false), intent: i, now: NOW, promise })).before_renewal;
    expect(noZone?.status).toBe('unknown');
    expect(noZone?.dependsOn).toContain('scope.zone');
    const utc = byCase(testPromise({ offer: mk(true), intent: i, now: NOW, promise })).before_renewal;
    expect(utc?.status).toBe('fail');
    expect(utc?.refs.map((r) => r.quote)).toContain('processed within a minute');
  });

  it('renewals are recognised structurally: a renewal merged into a same-instant follow-on charge still fails; an unmatched follow-on charge never holds', () => {
    const day2 = { kind: 'after_purchase' as const, offset: calendarDays(2) };
    const merged = caseBOffer(
      { effectiveOn: obs('request'), cutoff: obs({ kind: 'after_purchase' as const, offset: seconds(0) }, 'before the next billing date') },
      {
        fixedCharges: obs({ amount: usd(500), count: 1, period: calendarDays(1), first: day2 }, 'one $5.00 setup charge'),
        recurring: obs({ amount: usd(900), period: calendarDays(7), first: day2 }, '$9.00 weekly'),
      },
    );
    const m = byCase(testPromise({ offer: merged, intent: caseBIntent(), now: B_NOW, promise }));
    expect(m.at_purchase?.status).toBe('fail');
    expect(m.at_purchase?.chargeAfter?.at).toBe('2026-11-28T00:00:00Z');
    const unmatched = caseBOffer({ effectiveOn: obs('request') }, { fixedCharges: obs({ amount: usd(500), count: 1, period: calendarDays(1), first: { kind: 'after_purchase' as const, offset: calendarDays(3) } }, 'one $5.00 setup charge') });
    const u = testPromise({ offer: unmatched, intent: caseBIntent(), now: B_NOW, promise });
    expect(u.cases.some((c) => c.status === 'hold')).toBe(false);
    expect(u.cases.some((c) => c.status === 'fail')).toBe(false);
  });

  // ── final review, blocker 1: structural renewal match needs the F3 overlap marker ───────────
  const F3_NOW = '2027-01-01T00:00:00Z';
  const f3Offer = (o: { fixedAmt?: number; incl?: 'unk' | 'before' | 'at_or_before' }) => offer({
    scope: { ...scope, observedAt: F3_NOW },
    options: [option('monthly', {
      dueNow: na('first month billed as the first monthly charge'),
      recurring: obs({ amount: usd(2000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }, '$20/month billed in advance'),
      fixedCharges: o.fixedAmt === undefined ? na('no other charges')
        : obs({ amount: usd(o.fixedAmt), count: 1, period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }, 'one-off setup fee billed on 1 Feb'),
      minimumTermPeriods: na('no minimum term'), exitFee: na('no cancellation fee'),
    })],
    cancellation: {
      effectiveOn: obs<'request' | 'completion'>('completion', 'effective once processed'),
      processing: obs({ maxSec: '1', maxClosed: true }, 'processed within a second'),
      cutoff: obs({ kind: 'after_purchase', offset: seconds(0) }, 'before the next billing date'),
      inclusivity: o.incl === undefined || o.incl === 'unk' ? unk('inclusivity') : obs(o.incl, 'strictly before the billing date'),
      accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end', 'until the end of the paid month'),
    },
  });
  const f3Intent = () => intent({ horizonEnd: '2027-06-01T00:00:00Z', confirmedAt: F3_NOW });

  it('a one-off fixed charge at the renewal instant (completion, ≤ 1 s, inclusivity unknown) is not a renewal: unknown, never fail', () => {
    const t = testPromise({ offer: f3Offer({ fixedAmt: 500 }), intent: f3Intent(), now: F3_NOW, promise });
    expect(t.cases.map((c) => c.status)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(t.cases.some((c) => c.status === 'fail' || c.status === 'hold')).toBe(false);
  });

  it('a real F3 overlap (inclusivity "before") still fails: one payment of at least the larger amount, marked merged', () => {
    for (const [fixedAmt, minor] of [[500, 2000], [9900, 9900]] as const) {
      const c = byCase(testPromise({ offer: f3Offer({ fixedAmt, incl: 'before' }), intent: f3Intent(), now: F3_NOW, promise })).before_renewal;
      expect(c?.status, String(fixedAmt)).toBe('fail');
      expect(c?.violated).toEqual(['recurrence']);
      expect(c?.chargeAfter).toMatchObject({ at: '2027-02-01T00:00:00Z', amount: usd(minor), merged: true });
    }
    // Control: without the follow-on charge the renewal is a plain recurring flow (not merged).
    const plain = byCase(testPromise({ offer: f3Offer({ incl: 'before' }), intent: f3Intent(), now: F3_NOW, promise })).before_renewal;
    expect(plain?.status).toBe('fail');
    expect(plain?.chargeAfter).toMatchObject({ amount: usd(2000), merged: false });
  });

  it('O2 example (Kolkata zone, $0 fixed charge at the renewal instant): making the cutoff unknown creates no fail and no hold', () => {
    const NOW = '2027-01-31T12:00:00Z';
    const base = offer({
      scope: { merchantKey: 'fictional-store', observedAt: NOW, language: 'en', zone: { kind: 'observed', value: 'Asia/Kolkata', refs: [ref('times are IST', 'ev_policy')] } },
      options: [option('weekly', {
        dueNow: obs(usd(0), '$0.00 today'),
        fixedCharges: obs({ amount: usd(0), count: 1, period: calendarDays(1), first: { kind: 'after_purchase', offset: calendarDays(7) } }, 'a $0.00 activation charge'),
        recurring: obs({ amount: usd(1500), period: calendarDays(7), first: { kind: 'after_purchase', offset: calendarDays(7) } }, '$15.00 weekly'),
      })],
      cancellation: {
        effectiveOn: obs<'request' | 'completion'>('request', 'effective on request'),
        processing: obs({ maxSec: '0', maxClosed: true }, 'immediately'),
        cutoff: obs({ kind: 'after_purchase', offset: calendarDays(7) }, 'before the first charge'),
        inclusivity: obs<'before' | 'at_or_before'>('before', 'before the first charge'),
        accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end', 'until the end of the week'),
      },
    });
    const i = intent({ horizonEnd: '2027-04-01T00:00:00Z', confirmedAt: NOW });
    const before = testPromise({ offer: base, intent: i, now: NOW, promise });
    const after = testPromise({ offer: { ...base, cancellation: { ...base.cancellation, cutoff: unk('cutoff') } }, intent: i, now: NOW, promise });
    for (const c of after.cases) {
      const b = before.cases.find((x) => x.caseId === c.caseId);
      if (c.status === 'fail') expect(b?.status, c.caseId).toBe('fail');
      if (c.status === 'hold') expect(b?.status, c.caseId).toBe('hold');
    }
    expect(after.cases.some((c) => c.status === 'fail' || c.status === 'hold')).toBe(false);
  });


  it('O2 reviewer counterexample (exact values): every case is unknown / depends_on_terms, with due-now $0.01 and with due-now unknown', () => {
    const NOW = '2027-10-31T05:30:00Z';
    const mk = (dueNow: Fact<Money>) => offer({
      scope: { merchantKey: 'fictional-store', observedAt: NOW, language: 'en', zone: { kind: 'observed', value: 'Asia/Kolkata', refs: [ref('times are IST', 'ev_policy')] } },
      options: [option('o1', {
        quantity: obs(0, 'no units'),
        dueNow,
        fixedCharges: obs({ amount: usd(0), count: 1, period: calendarDays(1), first: { kind: 'after_purchase', offset: calendarDays(1) } }, 'one $0.00 charge after a day'),
        recurring: obs({ amount: usd(0), period: seconds(86400), first: { kind: 'after_purchase', offset: seconds(0) } }, '$0.00 every 86400 seconds'),
        extraFees: obs(usd(0), 'no extra fees'),
        minimumTermPeriods: obs(0, 'no minimum periods'),
        exitFee: obs({ kind: 'fixed' as const, amount: usd(0) }, '$0.00 exit fee'),
      })],
      cancellation: {
        effectiveOn: obs<'request' | 'completion'>('request', 'effective on request'),
        processing: unk('processing'),
        cutoff: unk('cutoff'),
        inclusivity: alts<'before' | 'at_or_before'>([['a', 'before', 'wording'], ['b', 'at_or_before', 'wording']], false),
        accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('on_request', 'access ends on request'),
      },
    });
    const i = intent({ horizonEnd: '2027-11-10T05:30:00Z', confirmedAt: NOW, recurrencePolicy: 'no_renewal_charge' });
    const variants: [string, Fact<Money>][] = [['due now $0.01', obs(usd(1), '$0.01 today')], ['due now unknown', unk<Money>('due now')]];
    for (const [name, dueNow] of variants) {
      const t = testPromise({ offer: mk(dueNow), intent: i, now: NOW, promise });
      expect(t.cases.map((c) => [c.caseId, c.status, c.reason]), name).toEqual([
        ['at_purchase', 'unknown', 'depends_on_terms'],
        ['mid_period', 'unknown', 'depends_on_terms'],
        ['before_renewal', 'unknown', 'depends_on_terms'],
      ]);
    }
  });


  it('deterministic and JSON-serialisable (no BigInt in the output)', () => {
    const run = () => testPromise({ offer: caseBOffer({ effectiveOn: obs('completion') }), intent: caseBIntent(), now: B_NOW, promise });
    const a = JSON.stringify(run());
    expect(JSON.stringify(run())).toBe(a);
  });
});
