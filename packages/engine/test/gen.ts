/** Shared synthetic generators for WP3 property tests (copied from engine.prop.ts so that file stays untouched). */
import fc from 'fast-check';
import { addDuration, calendarDays, calendarMonths, epochSec, instantFromEpochSec, type Cancellation, type Fact, type Intent, type Offer, type OfferAddOn, type OfferOption, type Plan } from '@sd/domain';
import { unk, usd } from './fixtures.js';
import { evaluate, type EngineDecision } from '../src/index.js';

export const NOW = '2026-11-26T00:00:00Z';
export const P = epochSec(NOW);
export const ref = (q: string) => [{ evidenceId: 'ev_gen', quote: q }];

export const amount = fc.integer({ min: 0, max: 50000 }).map((n) => usd(n));
export const days = (lo: number, hi: number) => fc.integer({ min: lo, max: hi });
export const factOf = <T>(v: fc.Arbitrary<T>, opts: { na?: boolean; unk?: boolean } = {}): fc.Arbitrary<Fact<T>> => fc.oneof(
  { weight: 4, arbitrary: v.map((x): Fact<T> => ({ kind: 'observed', value: x, refs: ref('gen observed') })) },
  ...(opts.na === false ? [] : [{ weight: 2, arbitrary: fc.constant<Fact<T>>({ kind: 'not_applicable', refs: ref('gen na') }) }]),
  ...(opts.unk === false ? [] : [{ weight: 1, arbitrary: fc.constant<Fact<T>>(unk('gen')) }]),
);
export const altsOf = <T>(a: T, b: T): fc.Arbitrary<Fact<T>> => fc.record({ src: fc.constantFrom<'wording' | 'hypothesis'>('wording', 'hypothesis'), ex: fc.boolean() })
  .map(({ src, ex }) => ({ kind: 'alternatives', exhaustive: ex, candidates: [{ altId: 'a', value: a, refs: ref('alt a'), source: 'wording' }, { altId: 'b', value: b, refs: src === 'wording' ? ref('alt b') : [], source: src }] }));

export const recurringArb = fc.record({
  amount, unit: fc.constantFrom('day', 'month'), n: days(1, 3), firstDays: days(0, 20),
}).map(({ amount: a, unit, n, firstDays }) => ({ amount: a, period: unit === 'day' ? calendarDays(n * 7) : calendarMonths(n), first: { kind: 'after_purchase' as const, offset: calendarDays(firstDays) } }));

export const optionArb = (id: string): fc.Arbitrary<OfferOption> => fc.record({
  quantity: factOf(fc.integer({ min: 0, max: 4 }), { na: false }),
  dueNow: factOf(amount),
  fixedCharges: factOf(fc.record({ amount, count: fc.integer({ min: 0, max: 3 }), n: days(1, 14), f: days(0, 14) })
    .map((x) => ({ amount: x.amount, count: x.count, period: calendarDays(x.n), first: { kind: 'after_purchase' as const, offset: calendarDays(x.f) } }))),
  recurring: factOf(recurringArb),
  extraFees: factOf(amount),
  minimumTermPeriods: factOf(fc.integer({ min: 0, max: 4 })),
  exitFee: factOf(fc.oneof(amount.map((a) => ({ kind: 'fixed' as const, amount: a })), fc.record({ num: fc.integer({ min: 0, max: 4 }), den: fc.integer({ min: 4, max: 8 }) }).map((x) => ({ kind: 'remaining_fraction' as const, ...x })))),
}).map((o) => ({ id, label: id, ...o }));

export const cancellationArb: fc.Arbitrary<Cancellation> = fc.record({
  effectiveOn: fc.oneof(factOf(fc.constantFrom<'request' | 'completion'>('request', 'completion'), { na: false }), altsOf<'request' | 'completion'>('request', 'completion')),
  processing: factOf(fc.record({ maxSec: fc.integer({ min: 0, max: 300000 }).map(String), maxClosed: fc.boolean() }), { na: false }),
  cutoff: factOf(days(0, 20).map((d) => ({ kind: 'after_purchase' as const, offset: calendarDays(d) })), { na: false }),
  inclusivity: fc.oneof(factOf(fc.constantFrom<'before' | 'at_or_before'>('before', 'at_or_before'), { na: false }), altsOf<'before' | 'at_or_before'>('before', 'at_or_before')),
  accessEnd: factOf(fc.constantFrom<'on_request' | 'on_completion' | 'at_period_end'>('on_request', 'on_completion', 'at_period_end'), { na: false }),
});

export const addOnArb = (id: string): fc.Arbitrary<OfferAddOn> => fc.record({
  amount: factOf(amount), appliesTo: fc.constantFrom<'due_now' | 'each_charge'>('due_now', 'each_charge'),
  optional: factOf(fc.boolean(), { na: false }), initiallySelected: fc.boolean(),
}).map((a) => ({ id, label: id, ...a }));

/** Scope zone: absent (unevidenced), or an observed UTC / DST-observing zone (FR-2/MT-1). */
export const zoneArb = fc.constantFrom<'none' | 'UTC' | 'America/New_York'>('none', 'UTC', 'UTC', 'America/New_York');
export const scopeOf = (z: 'none' | 'UTC' | 'America/New_York'): Offer['scope'] => (z === 'none'
  ? { merchantKey: 'gen-store', observedAt: NOW, language: 'en' }
  : { merchantKey: 'gen-store', observedAt: NOW, language: 'en', zone: { kind: 'observed', value: z, refs: ref('gen zone') } });

export const offerArb: fc.Arbitrary<Offer> = fc.record({
  o1: optionArb('o1'), o2: optionArb('o2'), two: fc.boolean(), sel2: fc.boolean(), c: cancellationArb,
  adds: fc.array(fc.constantFrom('g', 'w'), { maxLength: 2 }).map((xs) => [...new Set(xs)]), addArbs: fc.tuple(addOnArb('g'), addOnArb('w')),
  complete: fc.boolean(), zone: zoneArb,
}).map(({ o1, o2, two, sel2, c, adds, addArbs, complete, zone }) => ({
  id: 'gen', revision: 'g1', scope: scopeOf(zone),
  options: two ? [o1, o2] : [o1], selectedOptionId: two && sel2 ? 'o2' : 'o1', optionsComplete: complete,
  addOns: addArbs.filter((a) => (adds as string[]).includes(a.id)), cancellation: c, unsupported: [], evidenceIds: ['ev_gen'],
}));

export const intentArb: fc.Arbitrary<Intent> = fc.record({
  max: fc.option(fc.integer({ min: 0, max: 60000 }), { nil: undefined }),
  maxExit: fc.option(fc.integer({ min: 0, max: 20000 }), { nil: undefined }),
  policy: fc.constantFrom<Intent['recurrencePolicy']>('recurring_ok', 'no_renewal_charge', 'no_auto_enrolment'),
  q: fc.option(fc.record({ op: fc.constantFrom<'eq' | 'le' | 'ge'>('eq', 'le', 'ge'), n: fc.integer({ min: 0, max: 4 }) }), { nil: undefined }),
  access: fc.option(days(0, 40), { nil: undefined }),
  horizonDays: days(10, 400),
}).map(({ max, maxExit, policy, q, access, horizonDays }) => {
  const i: Intent = { id: 'gi', revision: 'gi1', currency: 'USD', horizonEnd: addDuration(NOW, calendarDays(horizonDays), 'UTC'), recurrencePolicy: policy, explicitlyConfirmed: true, confirmedAt: NOW };
  if (max !== undefined) i.maxTotal = usd(max);
  if (maxExit !== undefined) i.maxExitFee = usd(maxExit);
  if (q !== undefined) i.quantity = q;
  if (access !== undefined) i.accessUntil = addDuration(NOW, calendarDays(access), 'UTC');
  return i;
});

export const cancelArb = fc.option(fc.integer({ min: 0, max: 40 * 86400 }), { nil: null });
export const caseArb = fc.record({ offer: offerArb, intent: intentArb, cancel: cancelArb });
// A plan the consumer can carry out: the initial selection plus every mandatory add-on (FR-1/SEM-1).
export const mandatory = (a: OfferAddOn): boolean => (a.optional.kind === 'observed' || a.optional.kind === 'derived') && !a.optional.value;
export const planOf = (o: Offer, cancel: number | null): Plan => ({ optionId: o.selectedOptionId, addOnIds: o.addOns.filter((a) => a.initiallySelected || mandatory(a)).map((a) => a.id).sort(), purchaseAt: NOW, cancelRequestAt: cancel === null ? null : instantFromEpochSec(P + BigInt(cancel)) });
export const verify = (o: Offer, i: Intent, cancel: number | null, limits = {}): EngineDecision => evaluate({ offer: o, intent: i, now: NOW, plans: [planOf(o, cancel)], limits });

