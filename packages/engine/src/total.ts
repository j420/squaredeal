/**
 * True Total (F31): due now, minimum committed, projection to horizon and unknown components.
 * No yearly/lifetime projection beyond the stated horizon; no currency conversion. BigInt sums.
 */
import {
  epochSec, formatInstantUTC, isDeterminate, minorOf, money,
  type Currency, type Fact, type Money, type OfferOption, type Plan,
} from '@sd/domain';
import { effectivePlan, evalPlan, missingOf } from './aggregate.js';
import { calNth, calRef } from './caltime.js';
import { addOnZeroChargeField, boundedReadings, effectiveDelayUpper } from './cashflow.js';
import { coreVerify, guarded, prepare } from './core.js';
import { addOnField, optionField } from './fields.js';
import { baselinePlan, cancelCandidates, worstTotal } from './plan.js';
import { HARD_LIMITS, MAX_MINOR, type EngineInput, type TrueTotal, type TrueTotalComponent } from './types.js';
import { at, cmpStr, normalizePlan, uniqSorted } from './util.js';

/** dueNowCount null = whether/how often the component is due now is unknown. */
type Comp = TrueTotalComponent & { dueNowCount: number | null };

/** Candidate cap of the minimum search (its own, independent of the plan-search cap; ND-5). */
const MIN_CANDIDATES = HARD_LIMITS.maxCandidatePlans;

/**
 * Whether a later cancellation (more term charges incurred) can never lower the total through a
 * smaller exit fee: no minimum term / no fee, or a remaining-fraction fee with num ≤ den under every
 * reading (each extra charge `a` lowers the fee by at most `a` under any rounding). A fixed fee is not
 * monotone (it vanishes once the term completes).
 */
function feeMonotone(o: OfferOption): boolean {
  const mt = o.minimumTermPeriods;
  if (mt.kind === 'not_applicable' || (isDeterminate(mt) && mt.value === 0)) return true;
  if (o.exitFee.kind === 'not_applicable') return true;
  const fees = boundedReadings(o.exitFee);
  return fees !== null && fees.every((f) => f.kind === 'remaining_fraction' && f.num <= f.den);
}

export function trueTotal(input: EngineInput): TrueTotal {
  return guarded(() => trueTotalImpl(input));
}

function trueTotalImpl(input: EngineInput): TrueTotal {
  const env = prepare(input);
  const { offer, intent, zone } = env;
  const given = input.plans?.[0];
  const plan = given ? effectivePlan(offer, normalizePlan({ ...given, cancelRequestAt: null })) : baselinePlan(offer, input.now);
  const option = offer.options.find((o) => o.id === plan.optionId);
  if (!option) throw new Error('internal: option missing');
  const P = epochSec(plan.purchaseAt);
  const H = epochSec(intent.horizonEnd);
  const comps: Comp[] = [];
  const unknowns = new Set<string>();
  const assumptions: string[] = [];
  let dueNowUnknown = false;

  const amountOf = <T>(field: string, f: Fact<T>, pick: (v: T) => Money): Money | null | 'absent' => {
    if (isDeterminate(f)) return pick(f.value);
    if (f.kind === 'not_applicable') return 'absent';
    unknowns.add(field);
    return null;
  };

  const dnField = optionField(option.id, 'dueNow');
  const dn = amountOf(dnField, option.dueNow, (v) => v);
  const dueNowPositive = dn !== 'absent' && dn !== null && minorOf(dn) > 0n;
  const dueNowZero = dn !== 'absent' && dn !== null && minorOf(dn) === 0n;
  if (dn !== 'absent') comps.push({ field: dnField, label: 'Due now', amount: dn, occurrences: 1, mandatory: true, inDueNow: true, inMinimum: true, dueNowCount: 1 });

  const exField = optionField(option.id, 'extraFees');
  const ex = amountOf(exField, option.extraFees, (v) => v);
  if (ex !== 'absent') comps.push({ field: exField, label: 'Mandatory extra fees (shipping/tax)', amount: ex, occurrences: 1, mandatory: true, inDueNow: true, inMinimum: true, dueNowCount: 1 });

  // A series occurrence at the purchase instant next to a non-zero due-now may be the same charge (MT-7).
  const overlapField = (series: 'fixedCharges' | 'recurring'): string => `${optionField(option.id, series)}.first`;

  const fxField = optionField(option.id, 'fixedCharges');
  let fixedCount: number | null = 0;
  let fixedAtPurchase = 0;
  const fx = option.fixedCharges;
  if (isDeterminate(fx)) {
    fixedCount = fx.value.count;
    const first = calRef(fx.value.first, P, zone).t;
    for (let k = 0; k < fx.value.count; k++) if (calNth(first, fx.value.period, k, zone).t === P) fixedAtPurchase++;
    let dueCount: number | null = fixedAtPurchase;
    if (fixedAtPurchase > 0 && dueNowPositive) { dueCount = null; unknowns.add(overlapField('fixedCharges')); }
    comps.push({ field: fxField, label: 'Mandatory follow-on charges', amount: fx.value.amount, occurrences: fx.value.count, mandatory: true, inDueNow: fixedAtPurchase > 0, inMinimum: true, dueNowCount: dueCount });
  } else if (fx.kind !== 'not_applicable') {
    // MT-4: an unknown series may start at purchase: due now is unknown, never a definite 0.
    fixedCount = null;
    unknowns.add(fxField);
    comps.push({ field: fxField, label: 'Mandatory follow-on charges', amount: null, occurrences: 0, mandatory: true, inDueNow: true, inMinimum: true, dueNowCount: null });
  }

  const recField = optionField(option.id, 'recurring');
  const rec = option.recurring;
  let recAtPurchase: number | null = 0;
  if (isDeterminate(rec)) {
    recAtPurchase = calRef(rec.value.first, P, zone).t === P ? 1 : 0;
    let dueCount: number | null = recAtPurchase;
    if (recAtPurchase > 0 && dueNowPositive) { dueCount = null; unknowns.add(overlapField('recurring')); }
    comps.push({ field: recField, label: 'Recurring charge (avoidable only by timely cancellation)', amount: rec.value.amount, occurrences: recAtPurchase, mandatory: recAtPurchase > 0, inDueNow: recAtPurchase > 0, inMinimum: recAtPurchase > 0, dueNowCount: dueCount });
  } else if (rec.kind !== 'not_applicable') {
    // MT-4: unknown recurrence — its first charge could be due at purchase.
    unknowns.add(recField);
    recAtPurchase = null;
    comps.push({ field: recField, label: 'Recurring charge', amount: null, occurrences: 0, mandatory: 'unknown', inDueNow: true, inMinimum: true, dueNowCount: null });
  }

  for (const a of offer.addOns.filter((x) => plan.addOnIds.includes(x.id)).sort((x, y) => cmpStr(x.id, y.id))) {
    const f = addOnField(a.id, 'amount');
    const am = amountOf(f, a.amount, (v) => v);
    if (am === 'absent') continue;
    const mandatory: boolean | 'unknown' = isDeterminate(a.optional) ? !a.optional.value : 'unknown';
    if (mandatory === 'unknown') { assumptions.push(`Add-on ${a.id}: optionality unknown; counted in the minimum as possibly mandatory.`); unknowns.add(addOnField(a.id, 'optional')); }
    let dueNowCount: number | null;
    let occurrences: number;
    if (a.appliesTo === 'due_now') { dueNowCount = 1; occurrences = 1; }
    else {
      const fixedDue = comps.find((c) => c.field === fxField)?.dueNowCount ?? 0;
      const recDue = comps.find((c) => c.field === recField)?.dueNowCount ?? 0;
      // MT-6: whether a per-charge add-on is billed on a $0 due-now line is not evidenced.
      if (dueNowZero) unknowns.add(addOnZeroChargeField(a.id));
      dueNowCount = fixedDue === null || recDue === null || dueNowZero || dn === null ? null : (dueNowPositive ? 1 : 0) + fixedDue + recDue;
      occurrences = (dn !== 'absent' ? 1 : 0) + (fixedCount ?? 0) + (recAtPurchase ?? 0);
    }
    comps.push({ field: f, label: `Selected add-on ${a.id}`, amount: am, occurrences, mandatory, inDueNow: dueNowCount !== 0, inMinimum: mandatory !== false, dueNowCount });
  }

  const currencies = new Set<Currency>(comps.flatMap((c) => (c.amount ? [c.amount.currency] : [])));
  const currency = currencies.size === 1 ? ([...currencies][0] ?? null) : null;
  let dueNow: Money | null = null;
  if (!dueNowUnknown && currencies.size <= 1) {
    let acc = 0n;
    for (const c of comps) {
      if (!c.inDueNow) continue;
      if (c.amount === null || c.dueNowCount === null) { dueNowUnknown = true; break; }
      acc += minorOf(c.amount) * BigInt(c.dueNowCount);
    }
    if (!dueNowUnknown) {
      if (acc > MAX_MINOR) unknowns.add('cap:money');
      else dueNow = money(currency ?? intent.currency, acc);
    }
  }

  // Projection to the horizon first, on the call's step budget (ND-3): a truncated or capped
  // enumeration never yields a definite projection (null, with the cap named in `unknowns`).
  const core = coreVerify(env, plan);
  const totals = core.worlds.map((w) => w.total);
  let projectedToHorizon: Money | null = null;
  let projectedRange: { min: Money; max: Money } | null = null;
  for (const w of core.worlds) for (const u of w.totalUnknowns) unknowns.add(u);
  for (const m of missingOf(core.coverageGaps)) unknowns.add(m);
  for (const g of core.coverageGaps) if (g.kind === 'unsupported') unknowns.add(`unsupported:${g.id}`);
  const projCaps = core.coverageGaps.filter((g) => g.kind === 'cap');
  for (const g of projCaps) if (g.factor === 'steps' || g.factor === 'worlds_per_option') unknowns.add('cap:projection');
  if (projCaps.length === 0 && totals.length > 0 && totals.every((t) => t !== null)) {
    const keys = new Set(totals.map((t) => `${t?.currency}:${t?.minor}`));
    if (keys.size === 1) projectedToHorizon = totals[0] ?? null;
    else projectedRange = core.uncertainty?.overallRange ?? null;
  }

  // Minimum committed (MT-3): the least worst-case modelled total over the consumer's exit plans
  // in the horizon — never a sum of selected components that ignores exit costs. Plans keep
  // mandatory and possibly-mandatory add-ons and drop evidenced-optional ones; candidates are the
  // engine's cancel-time candidates (sufficient per README) plus never cancelling. Any unknown,
  // truncated or capped candidate makes the minimum null (named in `unknowns`).
  // ND-5: the search has its own step budget and candidate cap, and drops candidates that cannot be
  // the minimum: while every reading's effective instant e stays inside the horizon, cancelling
  // later only adds charges and (with a monotone fee) lowers the fee by at most what they add, so
  // such a candidate's worst total is ≥ cancelling at purchase. Candidates whose e may reach the
  // horizon end (the fee may then fall outside it) are always evaluated.
  const minEnv = { ...env, budget: { steps: 0, maxSteps: env.limits.maxSteps } };
  const minAddOns = offer.addOns.filter((a) => plan.addOnIds.includes(a.id) && !(isDeterminate(a.optional) && a.optional.value)).map((a) => a.id);
  const minBase: Plan = effectivePlan(offer, { ...plan, addOnIds: minAddOns, cancelRequestAt: null });
  const du = effectiveDelayUpper(offer.cancellation);
  const allRs = cancelCandidates(minEnv, option.id, P, H);
  const rs = du !== null && feeMonotone(option) ? allRs.filter((r) => r === P || r + du >= H) : allRs;
  let minimumCommitted: Money | null = null;
  if (rs.length + 1 > MIN_CANDIDATES) unknowns.add('cap:candidate_plans');
  else {
    let min: Money | null = null;
    let ok = true;
    for (const r of [null, ...rs]) {
      const pe = evalPlan(minEnv, { ...minBase, cancelRequestAt: r === null ? null : at(r) }, minBase);
      const capped = pe.truncated || pe.coverage.gaps.some((g) => g.kind === 'cap');
      const w = capped ? null : worstTotal(pe);
      if (w === null) {
        ok = false;
        for (const x of pe.worlds) for (const u of x.totalUnknowns) unknowns.add(u);
        if (capped) unknowns.add('cap:minimum');
        break;
      }
      if (min === null || (w.currency === min.currency && minorOf(w) < minorOf(min))) min = w;
      else if (w.currency !== min.currency) { ok = false; break; }
    }
    if (ok) minimumCommitted = min;
  }
  assumptions.push('The minimum committed is the least worst-case modelled total over cancellation plans within the horizon (exit fees included); a minimum term is not assumed to require prepayment.');

  return {
    optionId: option.id,
    currency,
    currencyMismatch: [...currencies].some((c) => c !== intent.currency),
    dueNow,
    minimumCommitted,
    projectedToHorizon,
    projectedRange,
    components: comps.map((c): TrueTotalComponent => ({ field: c.field, label: c.label, amount: c.amount, occurrences: c.occurrences, mandatory: c.mandatory, inDueNow: c.inDueNow, inMinimum: c.inMinimum })),
    unknowns: uniqSorted(unknowns),
    horizon: { from: plan.purchaseAt, to: intent.horizonEnd, label: `${formatInstantUTC(plan.purchaseAt)} to ${formatInstantUTC(intent.horizonEnd)} (end exclusive)` },
    assumptions: uniqSorted(assumptions),
  };
}
