/** Property invariants (REVIEW §3, task I1–I8). Fixed seeds; synthetic generated offers only. */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { addDuration, calendarDays, calendarMonths, epochSec, instantFromEpochSec, minorOf, type Cancellation, type Fact, type Intent, type Offer, type OfferAddOn, type Money, type OfferOption, type Plan } from '@sd/domain';
import { evaluate, planExits, trueTotal, type EngineDecision } from '../src/index.js';
import { obs, unk, usd } from './fixtures.js';

const NOW = '2026-11-26T00:00:00Z';
const P = epochSec(NOW);
const SEED = 20261126;
const ref = (q: string) => [{ evidenceId: 'ev_gen', quote: q }];

const amount = fc.integer({ min: 0, max: 50000 }).map((n) => usd(n));
const days = (lo: number, hi: number) => fc.integer({ min: lo, max: hi });
const factOf = <T>(v: fc.Arbitrary<T>, opts: { na?: boolean; unk?: boolean } = {}): fc.Arbitrary<Fact<T>> => fc.oneof(
  { weight: 4, arbitrary: v.map((x): Fact<T> => ({ kind: 'observed', value: x, refs: ref('gen observed') })) },
  ...(opts.na === false ? [] : [{ weight: 2, arbitrary: fc.constant<Fact<T>>({ kind: 'not_applicable', refs: ref('gen na') }) }]),
  ...(opts.unk === false ? [] : [{ weight: 1, arbitrary: fc.constant<Fact<T>>(unk('gen')) }]),
);
const altsOf = <T>(a: T, b: T): fc.Arbitrary<Fact<T>> => fc.record({ src: fc.constantFrom<'wording' | 'hypothesis'>('wording', 'hypothesis'), ex: fc.boolean() })
  .map(({ src, ex }) => ({ kind: 'alternatives', exhaustive: ex, candidates: [{ altId: 'a', value: a, refs: ref('alt a'), source: 'wording' }, { altId: 'b', value: b, refs: src === 'wording' ? ref('alt b') : [], source: src }] }));

const recurringArb = fc.record({
  amount, unit: fc.constantFrom('day', 'month'), n: days(1, 3), firstDays: days(0, 20),
}).map(({ amount: a, unit, n, firstDays }) => ({ amount: a, period: unit === 'day' ? calendarDays(n * 7) : calendarMonths(n), first: { kind: 'after_purchase' as const, offset: calendarDays(firstDays) } }));

const optionArb = (id: string): fc.Arbitrary<OfferOption> => fc.record({
  quantity: factOf(fc.integer({ min: 0, max: 4 }), { na: false }),
  dueNow: factOf(amount),
  fixedCharges: factOf(fc.record({ amount, count: fc.integer({ min: 0, max: 3 }), n: days(1, 14), f: days(0, 14) })
    .map((x) => ({ amount: x.amount, count: x.count, period: calendarDays(x.n), first: { kind: 'after_purchase' as const, offset: calendarDays(x.f) } }))),
  recurring: factOf(recurringArb),
  extraFees: factOf(amount),
  minimumTermPeriods: factOf(fc.integer({ min: 0, max: 4 })),
  exitFee: factOf(fc.oneof(amount.map((a) => ({ kind: 'fixed' as const, amount: a })), fc.record({ num: fc.integer({ min: 0, max: 4 }), den: fc.integer({ min: 4, max: 8 }) }).map((x) => ({ kind: 'remaining_fraction' as const, ...x })))),
}).map((o) => ({ id, label: id, ...o }));

const cancellationArb: fc.Arbitrary<Cancellation> = fc.record({
  effectiveOn: fc.oneof(factOf(fc.constantFrom<'request' | 'completion'>('request', 'completion'), { na: false }), altsOf<'request' | 'completion'>('request', 'completion')),
  processing: factOf(fc.record({ maxSec: fc.integer({ min: 0, max: 300000 }).map(String), maxClosed: fc.boolean() }), { na: false }),
  cutoff: factOf(days(0, 20).map((d) => ({ kind: 'after_purchase' as const, offset: calendarDays(d) })), { na: false }),
  inclusivity: fc.oneof(factOf(fc.constantFrom<'before' | 'at_or_before'>('before', 'at_or_before'), { na: false }), altsOf<'before' | 'at_or_before'>('before', 'at_or_before')),
  accessEnd: factOf(fc.constantFrom<'on_request' | 'on_completion' | 'at_period_end'>('on_request', 'on_completion', 'at_period_end'), { na: false }),
});

const addOnArb = (id: string): fc.Arbitrary<OfferAddOn> => fc.record({
  amount: factOf(amount), appliesTo: fc.constantFrom<'due_now' | 'each_charge'>('due_now', 'each_charge'),
  optional: factOf(fc.boolean(), { na: false }), initiallySelected: fc.boolean(),
}).map((a) => ({ id, label: id, ...a }));

/** Scope zone: absent (unevidenced), or an observed UTC / DST-observing zone (FR-2/MT-1). */
const zoneArb = fc.constantFrom<'none' | 'UTC' | 'America/New_York'>('none', 'UTC', 'UTC', 'America/New_York');
const scopeOf = (z: 'none' | 'UTC' | 'America/New_York'): Offer['scope'] => (z === 'none'
  ? { merchantKey: 'gen-store', observedAt: NOW, language: 'en' }
  : { merchantKey: 'gen-store', observedAt: NOW, language: 'en', zone: { kind: 'observed', value: z, refs: ref('gen zone') } });

const offerArb: fc.Arbitrary<Offer> = fc.record({
  o1: optionArb('o1'), o2: optionArb('o2'), two: fc.boolean(), sel2: fc.boolean(), c: cancellationArb,
  adds: fc.array(fc.constantFrom('g', 'w'), { maxLength: 2 }).map((xs) => [...new Set(xs)]), addArbs: fc.tuple(addOnArb('g'), addOnArb('w')),
  complete: fc.boolean(), zone: zoneArb,
}).map(({ o1, o2, two, sel2, c, adds, addArbs, complete, zone }) => ({
  id: 'gen', revision: 'g1', scope: scopeOf(zone),
  options: two ? [o1, o2] : [o1], selectedOptionId: two && sel2 ? 'o2' : 'o1', optionsComplete: complete,
  addOns: addArbs.filter((a) => (adds as string[]).includes(a.id)), cancellation: c, unsupported: [], evidenceIds: ['ev_gen'],
}));

const intentArb: fc.Arbitrary<Intent> = fc.record({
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

const cancelArb = fc.option(fc.integer({ min: 0, max: 40 * 86400 }), { nil: null });
const caseArb = fc.record({ offer: offerArb, intent: intentArb, cancel: cancelArb });
// A plan the consumer can carry out: the initial selection plus every mandatory add-on (FR-1/SEM-1).
const mandatory = (a: OfferAddOn): boolean => (a.optional.kind === 'observed' || a.optional.kind === 'derived') && !a.optional.value;
const planOf = (o: Offer, cancel: number | null): Plan => ({ optionId: o.selectedOptionId, addOnIds: o.addOns.filter((a) => a.initiallySelected || mandatory(a)).map((a) => a.id).sort(), purchaseAt: NOW, cancelRequestAt: cancel === null ? null : instantFromEpochSec(P + BigInt(cancel)) });
const verify = (o: Offer, i: Intent, cancel: number | null, limits = {}): EngineDecision => evaluate({ offer: o, intent: i, now: NOW, plans: [planOf(o, cancel)], limits });

type Key = 'quantity' | 'dueNow' | 'fixedCharges' | 'recurring' | 'extraFees' | 'minimumTermPeriods' | 'exitFee';
const withOptionFact = (o: Offer, k: Key, f: Fact<unknown>): Offer => ({ ...o, options: o.options.map((x) => (x.id === o.selectedOptionId ? { ...x, [k]: f } : x)) });
const withCancelFact = (o: Offer, k: keyof Cancellation, f: Fact<unknown>): Offer => ({ ...o, cancellation: { ...o.cancellation, [k]: f } });
const DECISIVE = new Set(['SUPPORTED_IN_MODEL', 'VIOLATION_FOUND', 'NO_SUPPORTED_PLAN']);
const runs = (n: number) => ({ seed: SEED, numRuns: n });

describe('engine properties', () => {
  it('I1: replacing a determinate amount with unknown never yields SUPPORTED nor a non-null total', () => {
    fc.assert(fc.property(caseArb, fc.constantFrom<Key>('dueNow', 'fixedCharges', 'recurring', 'extraFees'), ({ offer, intent, cancel }, k) => {
      const sel = offer.options.find((x) => x.id === offer.selectedOptionId);
      fc.pre(sel !== undefined && (sel[k].kind === 'observed'));
      const d = verify(withOptionFact(offer, k, unk('gen')), intent, cancel);
      expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
      for (const w of d.worlds) expect(w.total).toBeNull();
    }), runs(1000));
  }, 600_000);

  it('I2: replacing evidence with unknown never strengthens the decision (verify)', () => {
    const keys = ['quantity', 'dueNow', 'fixedCharges', 'recurring', 'extraFees', 'minimumTermPeriods', 'exitFee', 'effectiveOn', 'processing', 'cutoff', 'inclusivity', 'accessEnd'] as const;
    fc.assert(fc.property(caseArb, fc.constantFrom(...keys), ({ offer, intent, cancel }, k) => {
      const before = verify(offer, intent, cancel).state;
      const o2 = (['effectiveOn', 'processing', 'cutoff', 'inclusivity', 'accessEnd'] as string[]).includes(k)
        ? withCancelFact(offer, k as keyof Cancellation, unk('gen')) : withOptionFact(offer, k as Key, unk('gen'));
      const after = verify(o2, intent, cancel).state;
      if (DECISIVE.has(after)) expect(after).toBe(before);
    }), runs(1000));
  }, 600_000);

  it('I2b: replacing evidence with unknown never strengthens the decision (plan query)', () => {
    const keys = ['recurring', 'extraFees', 'effectiveOn', 'processing', 'cutoff', 'inclusivity', 'accessEnd'] as const;
    fc.assert(fc.property(caseArb, fc.constantFrom(...keys), ({ offer, intent }, k) => {
      const before = planExits({ offer, intent, now: NOW, searchOptions: true, clarify: false }).state;
      const o2 = k === 'recurring' || k === 'extraFees' ? withOptionFact(offer, k, unk('gen')) : withCancelFact(offer, k, unk('gen'));
      const after = planExits({ offer: o2, intent, now: NOW, searchOptions: true, clarify: false }).state;
      if (DECISIVE.has(after)) expect(after).toBe(before);
    }), runs(150));
  }, 600_000);

  it('I1b: an unknown or conflicting exit fee on a cancelling plan with no positive minimum term never yields SUPPORTED and leaves a coverage gap', () => {
    // Under a positive term the existing semantics read the fee only while the term is unfinished (F10).
    const arb = fc.record({ c: caseArb, fee: fc.constantFrom<'unknown' | 'conflict'>('unknown', 'conflict'), term: fc.constantFrom<'na' | 'zero'>('na', 'zero'), at: fc.integer({ min: 0, max: 40 * 86400 }) });
    fc.assert(fc.property(arb, ({ c, fee, term, at }) => {
      const ef: Fact<unknown> = fee === 'unknown' ? unk('gen fee') : { kind: 'conflict', refs: [...ref('fee A'), ...ref('fee B')], reason: 'gen conflict' };
      const mt: Fact<unknown> = term === 'na' ? { kind: 'not_applicable', refs: ref('no minimum term') } : obs(0);
      const o = withOptionFact(withOptionFact(c.offer, 'exitFee', ef), 'minimumTermPeriods', mt);
      const d = verify(o, c.intent, at);
      expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
      const sel = o.options.find((x) => x.id === o.selectedOptionId);
      if (!sel) throw new Error('no selected option');
      // The recurring gap is accepted only when recurrence itself is not determinate (then the fee is unknown via it).
      const recDeterminate = sel.recurring.kind === 'observed' || sel.recurring.kind === 'derived' || sel.recurring.kind === 'not_applicable';
      const fields = d.coverage.gaps.flatMap((g) => ('field' in g ? [g.field] : []));
      if (recDeterminate) expect(fields).toContain(`option:${sel.id}.exitFee`);
      else expect(fields.includes(`option:${sel.id}.exitFee`) || fields.includes(`option:${sel.id}.recurring`)).toBe(true);
    }), runs(1000));
  }, 600_000);

  it('I3: determinism — identical input gives byte-identical JSON', () => {
    fc.assert(fc.property(caseArb, ({ offer, intent, cancel }) => {
      expect(JSON.stringify(verify(offer, intent, cancel))).toBe(JSON.stringify(verify(offer, intent, cancel)));
    }), runs(1000));
  }, 600_000);

  it('I4: boundary ± tick consistency at the cutoff', () => {
    fc.assert(fc.property(days(1, 30), amount.filter((a) => a.minor !== '0'), fc.constantFrom('before', 'at_or_before', 'unknown'), fc.integer({ min: -1, max: 1 }), (cutDays, amt, incl, delta) => {
      const T = epochSec(addDuration(NOW, calendarDays(cutDays), 'UTC'));
      const o: Offer = {
        id: 'b', revision: 'b1', scope: { merchantKey: 'gen-store', observedAt: NOW, language: 'en' }, selectedOptionId: 'o', optionsComplete: true, addOns: [], unsupported: [], evidenceIds: [],
        options: [{ id: 'o', label: 'o', quantity: obs(1), dueNow: obs(usd(0)), fixedCharges: { kind: 'not_applicable', refs: ref('na') }, extraFees: { kind: 'not_applicable', refs: ref('na') }, minimumTermPeriods: { kind: 'not_applicable', refs: ref('na') }, exitFee: { kind: 'not_applicable', refs: ref('na') },
          recurring: obs({ amount: amt, period: calendarMonths(12), first: { kind: 'absolute', at: instantFromEpochSec(T) } }) }],
        cancellation: { effectiveOn: obs('request'), processing: unk(), cutoff: obs({ kind: 'absolute', at: instantFromEpochSec(T) }), inclusivity: incl === 'unknown' ? unk() : obs(incl as 'before' | 'at_or_before'), accessEnd: unk() },
      };
      const i: Intent = { id: 'i', revision: 'i', currency: 'USD', horizonEnd: addDuration(NOW, calendarDays(60), 'UTC'), recurrencePolicy: 'recurring_ok', explicitlyConfirmed: true, confirmedAt: NOW };
      const d = evaluate({ offer: o, intent: i, now: NOW, plans: [{ optionId: 'o', addOnIds: [], purchaseAt: NOW, cancelRequestAt: instantFromEpochSec(T + BigInt(delta)) }] });
      const total = d.worlds[0]?.total ?? null;
      if (delta < 0) expect(total?.minor).toBe('0');
      else if (delta > 0) expect(total?.minor).toBe(amt.minor);
      else if (incl === 'before') expect(total?.minor).toBe(amt.minor);
      else if (incl === 'at_or_before') expect(total?.minor).toBe('0');
      else expect(total).toBeNull();
    }), runs(1000));
  }, 600_000);

  it('I5: totals equal the exact sum of cashflows; no double count; cashflows inside the horizon', () => {
    fc.assert(fc.property(caseArb, ({ offer, intent, cancel }) => {
      const d = verify(offer, intent, cancel);
      const H = epochSec(intent.horizonEnd);
      for (const w of d.worlds) {
        const ids = w.cashflows.map((c) => c.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids.filter((x) => x.endsWith('/due_now')).length).toBeLessThanOrEqual(1);
        expect(ids.filter((x) => x.endsWith('/recurring#0')).length).toBeLessThanOrEqual(1);
        for (const c of w.cashflows) { expect(epochSec(c.at) >= P && epochSec(c.at) < H).toBe(true); expect(c.kind).not.toBe('refund'); }
        if (w.total !== null) {
          expect(minorOf(w.total)).toBe(w.cashflows.reduce((a, c) => a + minorOf(c.amount), 0n));
          expect(w.totalUnknowns).toEqual([]);
        } else expect(w.totalUnknowns.length).toBeGreaterThan(0);
      }
    }), runs(1000));
  }, 600_000);

  it('I6: decision invariant under permutation of options, add-ons and evidence order', () => {
    const rev = <T>(f: Fact<T>): Fact<T> => (f.kind === 'observed' || f.kind === 'derived' || f.kind === 'not_applicable' || f.kind === 'conflict' ? { ...f, refs: [...f.refs, { evidenceId: 'ev_extra', quote: 'extra' }].reverse() } : f);
    const permute = (o: Offer): Offer => ({
      ...o, options: [...o.options].reverse().map((x) => ({ ...x, dueNow: rev(x.dueNow), recurring: rev(x.recurring) })), addOns: [...o.addOns].reverse(), evidenceIds: [...o.evidenceIds].reverse(),
    });
    const addRef = (o: Offer): Offer => ({ ...o, options: o.options.map((x) => ({ ...x, dueNow: x.dueNow.kind === 'observed' || x.dueNow.kind === 'derived' || x.dueNow.kind === 'not_applicable' || x.dueNow.kind === 'conflict' ? { ...x.dueNow, refs: [...x.dueNow.refs, { evidenceId: 'ev_extra', quote: 'extra' }] } as Fact<typeof x.dueNow extends Fact<infer T> ? T : never> : x.dueNow,
      recurring: x.recurring.kind === 'observed' || x.recurring.kind === 'derived' || x.recurring.kind === 'not_applicable' || x.recurring.kind === 'conflict' ? { ...x.recurring, refs: [...x.recurring.refs, { evidenceId: 'ev_extra', quote: 'extra' }] } : x.recurring })) });
    fc.assert(fc.property(caseArb, ({ offer, intent, cancel }) => {
      const a = addRef(offer);
      expect(JSON.stringify(verify(permute(offer), intent, cancel))).toBe(JSON.stringify(verify(a, intent, cancel)));
    }), runs(500));
    fc.assert(fc.property(caseArb, ({ offer, intent }) => {
      const a = addRef(offer);
      expect(JSON.stringify(planExits({ offer: permute(offer), intent, now: NOW, searchOptions: true, clarify: false }))).toBe(JSON.stringify(planExits({ offer: a, intent, now: NOW, searchOptions: true, clarify: false })));
    }), runs(100));
  }, 600_000);

  it('I7: a cap trip never yields SUPPORTED; SUPPORTED implies complete coverage', () => {
    const limitsArb = fc.record({ maxWorldsPerPlan: fc.integer({ min: 1, max: 6 }), maxEventsPerWorld: fc.integer({ min: 1, max: 12 }), maxSteps: fc.integer({ min: 1, max: 400 }) });
    fc.assert(fc.property(caseArb, limitsArb, ({ offer, intent, cancel }, limits) => {
      const d = verify(offer, intent, cancel, limits);
      if (d.coverage.gaps.some((g) => g.kind === 'cap')) expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
      if (d.state === 'SUPPORTED_IN_MODEL') expect(d.coverage).toEqual({ complete: true, gaps: [] });
      const p = planExits({ offer, intent, now: NOW, searchOptions: true, limits, clarify: false });
      if (p.state === 'SUPPORTED_IN_MODEL') expect(p.coverage.complete).toBe(true);
      if (p.state === 'NO_SUPPORTED_PLAN') expect(p.coverage.gaps).toEqual([]);
    }), runs(500));
  }, 600_000);

  it('I8: plan search never relaxes the budget or any intent field', () => {
    const deepFreeze = <T>(x: T): T => { if (x && typeof x === 'object') { Object.values(x).forEach(deepFreeze); Object.freeze(x); } return x; };
    fc.assert(fc.property(caseArb, ({ offer, intent }) => {
      const i = deepFreeze(structuredClone(intent));
      const snapshot = JSON.stringify(i);
      const d = planExits({ offer, intent: i, now: NOW, searchOptions: true, clarify: false });
      expect(JSON.stringify(i)).toBe(snapshot);
      const rec = d.planSearch?.recommended;
      if (d.state === 'SUPPORTED_IN_MODEL' && rec) {
        const ws = d.worlds.filter((w) => JSON.stringify(w.plan) === JSON.stringify(rec));
        expect(ws.length).toBeGreaterThan(0);
        for (const w of ws) {
          for (const c of Object.values(w.constraints)) expect(c.verdict).toBe('SAT');
          if (i.maxTotal) { expect(w.total).not.toBeNull(); expect(minorOf(w.total ?? usd(0)) <= minorOf(i.maxTotal)).toBe(true); }
        }
      }
    }), runs(300));
  }, 600_000);

  it('S1 (final hunt): a numeric minimum, projection or overall range never rests on a calendar, zone, optionality or overlap reading', () => {
    const determinate = (f: Fact<unknown>): boolean => f.kind === 'observed' || f.kind === 'derived';
    // Fields whose reading a world total can rest on while the total stays a number.
    const dependence = (o: Offer, field: string): boolean => {
      if (field === 'scope.zone' || field.startsWith('calendar.')) return true;
      if (/^option:[^.]+\.(fixedCharges|recurring)\.(first|overlap)$/.test(field) || /^addon:[^.]+\.appliesTo$/.test(field)) return true;
      const m = /^addon:([^.]+)\.optional$/.exec(field);
      if (!m) return false;
      const a = o.addOns.find((x) => x.id === m[1]);
      return a === undefined || !determinate(a.optional);
    };
    fc.assert(fc.property(caseArb, ({ offer, intent }) => {
      const t = trueTotal({ offer, intent, now: NOW });
      const d = evaluate({ offer, intent, now: NOW, clarify: false });
      const fields = [...d.worlds.flatMap((w) => w.openFields.map((x) => x.field)), ...d.coverage.gaps.flatMap((g) => ('field' in g ? [g.field] : []))];
      const deps = [...new Set(fields.filter((f) => dependence(offer, f)))];
      if (t.minimumCommitted !== null) {
        expect(deps).toEqual([]);
        // Every add-on the minimum keeps (selected, not evidenced optional) has evidenced optionality.
        for (const a of offer.addOns) {
          const optionalTrue = (a.optional.kind === 'observed' || a.optional.kind === 'derived') && a.optional.value;
          const kept = a.initiallySelected && !optionalTrue;
          const charged = !(a.amount.kind === 'not_applicable' || ((a.amount.kind === 'observed' || a.amount.kind === 'derived') && minorOf(a.amount.value) === 0n));
          if (kept && charged) expect(determinate(a.optional)).toBe(true);
        }
      }
      if (t.projectedToHorizon !== null || t.projectedRange !== null) expect(deps).toEqual([]);
      if (d.uncertainty?.overallRange) expect(deps).toEqual([]);
    }), runs(600));
  }, 600_000);

  it('U1 (F05): group ranges are the min/max of their own world totals; the overall range is a max over groups, never a sum', () => {
    const key = (c: Readonly<Record<string, string>>) => JSON.stringify(Object.keys(c).sort().map((k) => [k, c[k]]));
    const minMax = (ts: (Money | null)[]): { min: Money; max: Money } | null => {
      if (ts.length === 0 || ts.some((t) => t === null)) return null;
      const ms = ts as Money[];
      if (new Set(ms.map((t) => t.currency)).size !== 1) return null;
      const sorted = [...ms].sort((a, b) => (minorOf(a) < minorOf(b) ? -1 : minorOf(a) > minorOf(b) ? 1 : 0));
      return { min: sorted[0] as Money, max: sorted[sorted.length - 1] as Money };
    };
    let ranged = 0;
    let overall = 0;
    let multiGroup = 0;
    let hypWithRefs = 0;
    let current: Offer | null = null;
    // Some hypothesis candidates carry a merchant quote (review of b7a9ba1): it must never be shown as the source.
    const quoteHyp = (o: Offer, on: boolean): Offer => {
      if (!on) return o;
      const q = <T>(f: Fact<T>): Fact<T> => (f.kind === 'alternatives'
        ? { ...f, candidates: f.candidates.map((c) => (c.source === 'hypothesis' ? { ...c, refs: ref(`hyp quote ${c.altId}`) } : c)) } : f);
      return { ...o, cancellation: { ...o.cancellation, effectiveOn: q(o.cancellation.effectiveOn), inclusivity: q(o.cancellation.inclusivity) } };
    };
    const check = (d: EngineDecision): void => {
      const u = d.uncertainty;
      if (!u) return;
      for (const g of u.groups) {
        const ws = d.worlds.filter((w) => w.planId === g.planId && key(w.interpretation) === key(g.cause));
        expect(g.outcomes.flatMap((o) => o.worldIds).sort()).toEqual(ws.map((w) => w.worldId).sort());
        // Refs are exactly the wording-sourced refs of the chosen readings; a hypothesis reading
        // contributes none even when it carries a quote (computed independently of src/).
        const want = new Set<string>();
        for (const [field, altId] of Object.entries(g.cause)) {
          const k = /^cancellation\.(effectiveOn|inclusivity)$/.exec(field)?.[1] as 'effectiveOn' | 'inclusivity' | undefined;
          const f = k && current ? current.cancellation[k] : undefined;
          if (!f || f.kind !== 'alternatives') continue;
          const c = f.candidates.find((x) => x.altId === altId);
          if (c?.source === 'hypothesis' && c.refs.length > 0) hypWithRefs++;
          if (c?.source === 'wording') for (const r of c.refs) want.add(r.quote);
        }
        expect((g.refs ?? []).map((r) => r.quote).sort()).toEqual([...want].sort());
        if (g.range === null) continue;
        ranged++;
        // A range is shown only for a complete bounded group: no null total, and min/max are its own.
        expect(minMax(ws.map((w) => w.total))).toEqual(g.range);
      }
      if (u.groups.some((g) => g.range === null)) expect(u.overallRange).toBeNull();
      if (u.overallRange !== null) {
        overall++;
        const rs = u.groups.map((g) => g.range as { min: Money; max: Money });
        const maxOf = rs.reduce((a, r) => (minorOf(r.max) > a ? minorOf(r.max) : a), -1n);
        const minOf = rs.reduce((a, r) => (a === null || minorOf(r.min) < a ? minorOf(r.min) : a), null as bigint | null);
        expect(minorOf(u.overallRange.max)).toBe(maxOf);
        expect(minorOf(u.overallRange.min)).toBe(minOf);
        if (rs.length >= 2) multiGroup++;
      }
    };
    // Evidenced UTC zone so calendar readings do not block every range (FR-2): otherwise the property is vacuous.
    const utcCase = fc.tuple(caseArb, fc.boolean()).map(([c, h]) => ({ ...c, offer: quoteHyp({ ...c.offer, scope: scopeOf('UTC') }, h) }));
    fc.assert(fc.property(utcCase, ({ offer, intent, cancel }) => { current = offer; check(verify(offer, intent, cancel)); }), runs(800));
    const anyCase = fc.tuple(caseArb, fc.boolean()).map(([c, h]) => ({ ...c, offer: quoteHyp(c.offer, h) }));
    fc.assert(fc.property(anyCase, ({ offer, intent }) => { current = offer; check(planExits({ offer, intent, now: NOW, searchOptions: true, clarify: false })); }), runs(150));
    expect(ranged).toBeGreaterThan(0);
    expect(overall).toBeGreaterThan(0);
    // Non-vacuous: the max-not-sum check ran on multi-group ranges, and quoted hypotheses were exercised.
    expect(multiGroup).toBeGreaterThan(0);
    expect(hypWithRefs).toBeGreaterThan(0);
  }, 600_000);

  it('Z1: an offer using calendar durations without an evidenced zone is never SUPPORTED (verify and plan query)', () => {
    // Every generated calendar offset/period is calendar_day/month; force at least one in-horizon
    // calendar use: a dueNow-free recurring charge after 1–20 calendar days.
    const calOffer = fc.record({ offer: offerArb, intent: intentArb, cancel: cancelArb, first: days(1, 9), amt: amount })
      .map(({ offer, intent, cancel, first, amt }) => ({
        intent, cancel,
        offer: { ...withOptionFact(offer, 'recurring', obs({ amount: amt, period: calendarMonths(1), first: { kind: 'after_purchase' as const, offset: calendarDays(first) } })), scope: scopeOf('none') },
      }));
    fc.assert(fc.property(calOffer, ({ offer, intent, cancel }) => {
      const d = verify(offer, intent, cancel);
      expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
      // The selected option (which uses calendar arithmetic) is the only one searched.
      const p = planExits({ offer, intent, now: NOW, searchOptions: false, clarify: false });
      expect(p.state).not.toBe('SUPPORTED_IN_MODEL');
      // Evidencing the same zone (UTC) removes exactly the zone gap.
      const z = verify({ ...offer, scope: scopeOf('UTC') }, intent, cancel);
      expect(z.coverage.gaps.some((g) => 'field' in g && g.field === 'scope.zone')).toBe(false);
    }), runs(1000));
  }, 600_000);

  it('Z1 (late cancel, ND-1): plans with cancelRequestAt after the horizon are never SUPPORTED without an evidenced zone', () => {
    const late = fc.record({ offer: offerArb, intent: intentArb, lateSec: fc.integer({ min: 0, max: 400 * 86400 }), first: days(1, 9), amt: amount })
      .map(({ offer, intent, lateSec, first, amt }) => ({
        intent, cancel: Number(epochSec(intent.horizonEnd) - P) + lateSec,
        offer: { ...withOptionFact(offer, 'recurring', obs({ amount: amt, period: calendarMonths(1), first: { kind: 'after_purchase' as const, offset: calendarDays(first) } })), scope: scopeOf('none') },
      }));
    fc.assert(fc.property(late, ({ offer, intent, cancel }) => {
      const d = verify(offer, intent, cancel);
      expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
      const z = verify({ ...offer, scope: scopeOf('UTC') }, intent, cancel);
      expect(z.coverage.gaps.some((g) => 'field' in g && g.field === 'scope.zone')).toBe(false);
    }), runs(500));
  }, 600_000);

  it('Z1b (ND-1/ND-2): a decisive verdict without an evidenced zone never contradicts the verdict under an evidenced zone', () => {
    // Exit-fee offers with a short horizon and cancellation requests within ±2 h of a later
    // renewal (mostly after the horizon), so the term charges that decide the fee lie far past the
    // horizon end and a zone shift can move a renewal across the effective instant.
    const ZONES = ['UTC', 'America/New_York', 'Australia/Sydney', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];
    const base = epochSec('2027-01-28T00:00:00Z');
    const arb = fc.record({
      pOff: fc.integer({ min: 0, max: 5 * 86400 }), unit: fc.constantFrom('m', 'd'), firstN: fc.integer({ min: 0, max: 3 }),
      hDays: fc.integer({ min: 1, max: 20 }), rOff: fc.option(fc.record({ k: fc.integer({ min: 0, max: 8 }), delta: fc.integer({ min: -2 * 3600, max: 2 * 3600 }) }), { nil: null }),
      eff: fc.constantFrom<'request' | 'completion'>('request', 'completion'), incl: fc.constantFrom<'before' | 'at_or_before'>('before', 'at_or_before'),
      N: fc.integer({ min: 0, max: 8 }), budget: fc.integer({ min: 0, max: 8 }), mode: fc.constantFrom('fee', 'renew', 'total'),
    });
    fc.assert(fc.property(arb, ({ pOff, unit, firstN, hDays, rOff, eff, incl, N, budget, mode }) => {
      const p0 = base + BigInt(pOff);
      const now = instantFromEpochSec(p0);
      const period = unit === 'm' ? calendarMonths(1) : calendarDays(7);
      const first = firstN === 0 ? { unit: 'seconds' as const, n: '0' } : unit === 'm' ? calendarMonths(firstN) : calendarDays(firstN);
      const sc = { merchantKey: 'gen-store', observedAt: '2027-01-01T00:00:00Z', language: 'en' };
      const mk = (scope: Offer['scope']): Offer => ({
        id: 'z', revision: 'z1', scope, selectedOptionId: 'm', optionsComplete: true, addOns: [], unsupported: [], evidenceIds: ['ev_gen'],
        options: [{
          id: 'm', label: 'm', quantity: obs(1), dueNow: { kind: 'not_applicable', refs: ref('na') }, fixedCharges: { kind: 'not_applicable', refs: ref('na') }, extraFees: { kind: 'not_applicable', refs: ref('na') },
          recurring: obs({ amount: usd(1000), period, first: { kind: 'after_purchase' as const, offset: first } }),
          minimumTermPeriods: N === 0 ? { kind: 'not_applicable', refs: ref('na') } : obs(N),
          exitFee: N === 0 ? { kind: 'not_applicable', refs: ref('na') } : obs({ kind: 'remaining_fraction' as const, num: 1, den: 1 }),
        }],
        cancellation: {
          effectiveOn: obs(eff), processing: obs({ maxSec: '7200', maxClosed: true }),
          cutoff: obs({ kind: 'after_purchase' as const, offset: first }), inclusivity: obs(incl), accessEnd: unk(),
        },
      });
      const i: Intent = {
        id: 'gi', revision: 'gi1', currency: 'USD', horizonEnd: instantFromEpochSec(p0 + BigInt(hDays * 86400)), explicitlyConfirmed: true, confirmedAt: now,
        recurrencePolicy: mode === 'renew' ? 'no_renewal_charge' : 'recurring_ok',
        ...(mode === 'fee' ? { maxExitFee: usd(budget * 1000 + 500) } : mode === 'total' ? { maxTotal: usd(budget * 1000 + 500) } : {}),
      };
      let cancelAt: string | null = null;
      if (rOff !== null) {
        const firstAt = addDuration(now, first, 'UTC');
        const kth = epochSec(addDuration(firstAt, unit === 'm' ? calendarMonths(rOff.k) : calendarDays(7 * rOff.k), 'UTC')) + BigInt(rOff.delta);
        cancelAt = instantFromEpochSec(kth > p0 ? kth : p0);
      }
      const plans: Plan[] = [{ optionId: 'm', addOnIds: [], purchaseAt: now, cancelRequestAt: cancelAt }];
      const s0 = evaluate({ offer: mk(sc), intent: i, now, plans, clarify: false }).state;
      if (s0 !== 'SUPPORTED_IN_MODEL' && s0 !== 'VIOLATION_FOUND') return;
      for (const z of ZONES) {
        const sz = evaluate({ offer: mk({ ...sc, zone: obs(z) }), intent: i, now, plans, clarify: false }).state;
        if (s0 === 'SUPPORTED_IN_MODEL') expect(sz).toBe('SUPPORTED_IN_MODEL');
        else expect(sz).not.toBe('SUPPORTED_IN_MODEL');
      }
    }), runs(600));
  }, 600_000);
  it('W1 (F01/F04): each witness is the minimum of its plan\'s enumerated violating worlds under (edits, deltaSec, worldId), also when capped', () => {
    // Independent restatement of the metric (spec §F04): option/add-on/purchase/cancel edits vs the
    // metric base, plus one edit per assumed (non-zero) processing delay; time distance in seconds.
    const abs = (x: bigint) => (x < 0n ? -x : x);
    const metric = (w: EngineDecision['worlds'][number], base: Plan): [number, bigint, string] => {
      const p = w.plan;
      let e = (p.optionId === base.optionId ? 0 : 1) + (p.purchaseAt === base.purchaseAt ? 0 : 1) + (p.cancelRequestAt === base.cancelRequestAt ? 0 : 1);
      e += p.addOnIds.filter((x) => !base.addOnIds.includes(x)).length + base.addOnIds.filter((x) => !p.addOnIds.includes(x)).length;
      let dt = abs(epochSec(p.purchaseAt) - epochSec(base.purchaseAt));
      if (p.cancelRequestAt !== base.cancelRequestAt) dt += abs(epochSec(p.cancelRequestAt ?? p.purchaseAt) - epochSec(base.cancelRequestAt ?? base.purchaseAt));
      if (w.processingSec !== null && w.processingSec !== '0') { e++; dt += BigInt(w.processingSec); }
      return [e, dt, w.worldId];
    };
    const le = (a: [number, bigint, string], b: [number, bigint, string]) => a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] <= b[2])));
    const check = (d: EngineDecision, baseOf: (planId: string) => Plan) => {
      const byId = new Map(d.worlds.map((w) => [w.worldId, w]));
      const seen = new Set<string>();
      for (const x of d.witnesses) {
        const w = byId.get(x.worldId);
        expect(w).toBeDefined(); // only an enumerated world can be a witness
        if (!w) return;
        expect(w.constraints[x.constraintId].verdict).toBe('VIOL');
        const key = `${w.planId}#${x.constraintId}`;
        expect(seen.has(key)).toBe(false); // one witness per (plan, constraint)
        seen.add(key);
        const base = baseOf(w.planId);
        const m = metric(w, base);
        expect({ edits: x.metric.edits, deltaSec: x.metric.deltaSec, worldId: x.metric.worldId }).toEqual({ edits: m[0], deltaSec: m[1].toString(), worldId: m[2] });
        for (const v of d.worlds) if (v.planId === w.planId && v.constraints[x.constraintId].verdict === 'VIOL') expect(le(m, metric(v, base))).toBe(true);
      }
      // Every (plan, constraint) with an enumerated violation has a witness.
      for (const v of d.worlds) for (const c of Object.keys(v.constraints) as (keyof typeof v.constraints)[]) {
        if (v.constraints[c].verdict === 'VIOL') expect(seen.has(`${v.planId}#${c}`)).toBe(true);
      }
    };
    const limitsArb = fc.option(fc.record({ maxWorldsPerPlan: fc.integer({ min: 1, max: 6 }), maxSteps: fc.integer({ min: 1, max: 400 }) }), { nil: undefined });
    fc.assert(fc.property(caseArb, limitsArb, ({ offer, intent, cancel }, limits) => {
      const plan = planOf(offer, cancel);
      check(verify(offer, intent, cancel, limits ?? {}), () => plan);
    }), runs(800));
    fc.assert(fc.property(caseArb, limitsArb, ({ offer, intent }, limits) => {
      const d = planExits({ offer, intent, now: NOW, searchOptions: true, clarify: false, ...(limits ? { limits } : {}) });
      const base = d.planSearch?.baseline;
      if (!base) { expect(d.witnesses).toEqual([]); return; }
      check(d, () => base);
    }), runs(200));
  }, 600_000);
});
