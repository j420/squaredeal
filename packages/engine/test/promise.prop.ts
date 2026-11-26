/**
 * F03 property (review O2): replacing any option or cancellation fact with `unknown` never turns a
 * case that was not a hold into a hold, nor a case that was not a fail into a fail. Fixed seed;
 * synthetic generated single-option offers only.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { addDuration, calendarDays, calendarMonths, seconds, type Cancellation, type Fact, type Intent, type Offer, type OfferOption } from '@sd/domain';
import { EngineInputError, testPromise, type PromiseTest } from '../src/index.js';
import { unk, usd } from './fixtures.js';

const ref = (q: string) => [{ evidenceId: 'ev_gen', quote: q }];
const promise = { kind: 'cancel_anytime' as const, ref: { evidenceId: 'ev_gen', quote: 'cancel anytime' } };
const amount = fc.integer({ min: 0, max: 50000 }).map((n) => usd(n));
const int = (lo: number, hi: number) => fc.integer({ min: lo, max: hi });
const factOf = <T>(v: fc.Arbitrary<T>, opts: { na?: boolean; unk?: boolean } = {}): fc.Arbitrary<Fact<T>> => fc.oneof(
  { weight: 5, arbitrary: v.map((x): Fact<T> => ({ kind: 'observed', value: x, refs: ref('gen observed') })) },
  ...(opts.na === false ? [] : [{ weight: 2, arbitrary: fc.constant<Fact<T>>({ kind: 'not_applicable', refs: ref('gen na') }) }]),
  ...(opts.unk === false ? [] : [{ weight: 1, arbitrary: fc.constant<Fact<T>>(unk('gen')) }]),
);
const altsOf = <T>(a: T, b: T): fc.Arbitrary<Fact<T>> => fc.record({ src: fc.constantFrom<'wording' | 'hypothesis'>('wording', 'hypothesis'), ex: fc.boolean() })
  .map(({ src, ex }) => ({ kind: 'alternatives', exhaustive: ex, candidates: [{ altId: 'a', value: a, refs: ref('alt a'), source: 'wording' }, { altId: 'b', value: b, refs: src === 'wording' ? ref('alt b') : [], source: src }] }));

const recurringArb = fc.record({ amount, unit: fc.constantFrom('day', 'month'), n: int(1, 3), firstDays: fc.oneof(fc.constant(0), int(0, 40)), advance: fc.boolean() })
  .map(({ amount: a, unit, n, firstDays, advance }) => ({
    amount: a, period: unit === 'day' ? calendarDays(n * 7) : calendarMonths(n),
    first: { kind: 'after_purchase' as const, offset: advance ? seconds(0) : calendarDays(firstDays) },
  }));
const optionArb: fc.Arbitrary<OfferOption> = fc.record({
  quantity: factOf(int(0, 4), { na: false }),
  dueNow: factOf(amount),
  fixedCharges: fc.oneof({ weight: 4, arbitrary: fc.constant<Fact<never>>({ kind: 'not_applicable', refs: ref('na') }) },
    { weight: 1, arbitrary: factOf(fc.record({ amount, count: int(0, 3), n: int(1, 14), f: int(0, 14) })
      .map((x) => ({ amount: x.amount, count: x.count, period: calendarDays(x.n), first: { kind: 'after_purchase' as const, offset: calendarDays(x.f) } }))) }),
  recurring: factOf(recurringArb, { na: false, unk: false }),
  extraFees: factOf(amount),
  minimumTermPeriods: factOf(int(0, 4)),
  exitFee: factOf(fc.oneof(amount.map((a) => ({ kind: 'fixed' as const, amount: a })), fc.record({ num: int(0, 4), den: int(4, 8) }).map((x) => ({ kind: 'remaining_fraction' as const, ...x })))),
}).map((o) => ({ id: 'o1', label: 'o1', ...o }));
const cutArb = fc.oneof(int(0, 40).map((d) => ({ kind: 'after_purchase' as const, offset: calendarDays(d) })), fc.constant({ kind: 'after_purchase' as const, offset: seconds(0) }));
const cancellationArb: fc.Arbitrary<Cancellation> = fc.record({
  effectiveOn: fc.oneof(factOf(fc.constantFrom<'request' | 'completion'>('request', 'completion'), { na: false }), altsOf<'request' | 'completion'>('request', 'completion')),
  processing: factOf(fc.record({ maxSec: fc.oneof(fc.constant(0), fc.constant(60), int(0, 300000)).map(String), maxClosed: fc.boolean() }), { na: false }),
  cutoff: factOf(cutArb, { na: false }),
  inclusivity: fc.oneof(factOf(fc.constantFrom<'before' | 'at_or_before'>('before', 'at_or_before'), { na: false }), altsOf<'before' | 'at_or_before'>('before', 'at_or_before')),
  accessEnd: factOf(fc.constantFrom<'on_request' | 'on_completion' | 'at_period_end'>('on_request', 'on_completion', 'at_period_end'), { na: false }),
});
const nowArb = fc.constantFrom('2026-11-26T00:00:00Z', '2027-01-31T12:00:00Z', '2027-03-14T06:30:00Z');
const zoneArb = fc.constantFrom<'none' | 'UTC' | 'America/New_York'>('none', 'UTC', 'UTC', 'America/New_York');
const caseArb = nowArb.chain((now) => fc.record({
  now: fc.constant(now), o1: optionArb, c: cancellationArb, zone: zoneArb,
  maxExit: fc.option(int(0, 20000), { nil: undefined }), horizonDays: int(10, 500),
}).map(({ o1, c, zone, maxExit, horizonDays }) => {
  const offer: Offer = {
    id: 'gen', revision: 'g1',
    scope: zone === 'none' ? { merchantKey: 'gen-store', observedAt: now, language: 'en' } : { merchantKey: 'gen-store', observedAt: now, language: 'en', zone: { kind: 'observed', value: zone, refs: ref('gen zone') } },
    options: [o1], selectedOptionId: 'o1', optionsComplete: true, addOns: [], cancellation: c, unsupported: [], evidenceIds: ['ev_gen'],
  };
  const intent: Intent = { id: 'gi', revision: 'gi1', currency: 'USD', horizonEnd: addDuration(now, calendarDays(horizonDays), 'UTC'), recurrencePolicy: 'no_renewal_charge', explicitlyConfirmed: true, confirmedAt: now, ...(maxExit !== undefined ? { maxExitFee: usd(maxExit) } : {}) };
  return { now, offer, intent };
}));

const run = (offer: Offer, intent: Intent, now: string): PromiseTest | null => {
  try { return testPromise({ offer, intent, now, promise }); } catch (e) { if (e instanceof EngineInputError) return null; throw e; }
};
const OPTION_KEYS = ['dueNow', 'recurring', 'fixedCharges', 'extraFees', 'minimumTermPeriods', 'exitFee'] as const;
const CANCEL_KEYS = ['effectiveOn', 'processing', 'cutoff', 'inclusivity', 'accessEnd'] as const;

describe('F03 promise properties', () => {
  it('O2: an unknown fact never creates a hold or a fail', () => {
    fc.assert(fc.property(caseArb, fc.constantFrom<string>(...OPTION_KEYS, ...CANCEL_KEYS), ({ now, offer, intent }, k) => {
      const before = run(offer, intent, now);
      const o2: Offer = (CANCEL_KEYS as readonly string[]).includes(k)
        ? { ...offer, cancellation: { ...offer.cancellation, [k]: unk('gen') } }
        : { ...offer, options: offer.options.map((x) => ({ ...x, [k]: unk('gen') })) };
      const after = run(o2, intent, now);
      if (!before || !after) return;
      for (const c of after.cases) {
        const b = before.cases.find((x) => x.caseId === c.caseId);
        if (!b) continue;
        if (c.status === 'hold') expect(b.status, `${k} ${c.caseId}`).toBe('hold');
        if (c.status === 'fail') expect(b.status, `${k} ${c.caseId}`).toBe('fail');
      }
    }), { seed: 777, numRuns: 2000 });
  }, 600_000);
});
