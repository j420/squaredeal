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
import { CHARGE_BEFORE_PURCHASE, addOnZeroChargeField, boundedReadings, effectiveDelayUpper, recurringOverlapField } from './cashflow.js';
import { coreVerify, guarded, prepare } from './core.js';
import { applyDiscountDependency, discountDependencyField } from './discount.js';
import { addOnField, optionField } from './fields.js';
import { baselinePlan, cancelCandidates, worstTotal } from './plan.js';
import { summaryDependence } from './uncertainty.js';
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
  const stated = offer.options.find((o) => o.id === plan.optionId);
  if (!stated) throw new Error('internal: option missing');
  // F13: amounts resting on an unknown or unmet discount condition are unknown, never the discounted price.
  const dep = applyDiscountDependency(stated, plan.addOnIds);
  const option = dep.option;
  const P = epochSec(plan.purchaseAt);
  const H = epochSec(intent.horizonEnd);
  const comps: Comp[] = [];
  const unknowns = new Set<string>();
  const assumptions: string[] = [];
  let dueNowUnknown = false;
  if (dep.status === 'unknown' || dep.status === 'unmet') unknowns.add(discountDependencyField(option.id));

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
  // F4: a mandatory charge dated before purchase may be billed at purchase (not evidenced either way).
  const preField = `unsupported:${CHARGE_BEFORE_PURCHASE}`;

  const fxField = optionField(option.id, 'fixedCharges');
  let fixedCount: number | null = 0;
  let fixedAtPurchase = 0;
  const fx = option.fixedCharges;
  if (isDeterminate(fx)) {
    fixedCount = fx.value.count;
    const first = calRef(fx.value.first, P, zone).t;
    let fixedBefore = 0;
    for (let k = 0; k < fx.value.count; k++) {
      const t = calNth(first, fx.value.period, k, zone).t;
      if (t === P) fixedAtPurchase++;
      else if (t < P) fixedBefore++;
    }
    let dueCount: number | null = fixedAtPurchase;
    if (fixedAtPurchase > 0 && dueNowPositive) { dueCount = null; unknowns.add(overlapField('fixedCharges')); }
    if (fixedBefore > 0) { dueCount = null; unknowns.add(preField); }
    comps.push({ field: fxField, label: 'Mandatory follow-on charges', amount: fx.value.amount, occurrences: fx.value.count, mandatory: true, inDueNow: fixedAtPurchase > 0 || fixedBefore > 0, inMinimum: true, dueNowCount: dueCount });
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
    const recFirst = calRef(rec.value.first, P, zone).t;
    recAtPurchase = recFirst === P ? 1 : 0;
    let dueCount: number | null = recAtPurchase;
    if (recAtPurchase > 0 && dueNowPositive) { dueCount = null; unknowns.add(overlapField('recurring')); }
    // F3: a renewal on the instant of a mandatory fixed charge may be the same charge.
    else if (recAtPurchase > 0 && fixedAtPurchase > 0) { dueCount = null; unknowns.add(recurringOverlapField(option.id)); }
    // F4: the period in progress at purchase may be billed at purchase.
    if (recFirst < P) { dueCount = null; unknowns.add(preField); }
    comps.push({ field: recField, label: 'Recurring charge (avoidable only by timely cancellation)', amount: rec.value.amount, occurrences: recAtPurchase, mandatory: recAtPurchase > 0, inDueNow: recAtPurchase > 0 || recFirst < P, inMinimum: recAtPurchase > 0, dueNowCount: dueCount });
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
    if (mandatory === 'unknown') { assumptions.push(`Add-on ${a.id}: optionality unknown; it may be mandatory or removable, so the minimum committed is unknown.`); unknowns.add(addOnField(a.id, 'optional')); }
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

  // F2: an unselected add-on whose optionality is not determinate may be mandatory: whatever it would
  // add is unknown, never 0 (its due-now share, the projection and the minimum are not exact).
  for (const a of offer.addOns.filter((x) => !plan.addOnIds.includes(x.id) && !isDeterminate(x.optional)).sort((x, y) => cmpStr(x.id, y.id))) {
    if (a.amount.kind === 'not_applicable' || (isDeterminate(a.amount) && minorOf(a.amount.value) === 0n)) continue;
    unknowns.add(addOnField(a.id, 'optional'));
    const am = isDeterminate(a.amount) ? a.amount.value : null;
    if (am === null) unknowns.add(addOnField(a.id, 'amount'));
    // Billed due now: a due-now add-on always; a per-charge one unless no charge can fall at purchase.
    const noChargeAtPurchase = dn === 'absent' && fixedAtPurchase === 0 && fixedCount !== null && recAtPurchase === 0;
    const dueNowShare = a.appliesTo === 'due_now' || !noChargeAtPurchase;
    assumptions.push(`Add-on ${a.id}: not selected and its optionality is unknown; it may be mandatory, so totals that would include it are unknown.`);
    comps.push({ field: addOnField(a.id, 'amount'), label: `Unselected add-on ${a.id} (optionality unknown)`, amount: am, occurrences: 0, mandatory: 'unknown', inDueNow: dueNowShare, inMinimum: true, dueNowCount: dueNowShare ? null : 0 });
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
  // F1/F2/F5: totals resting on an unevidenced zone, DST or month-end reading, or on unknown add-on
  // optionality, are one reading among several: no point value and no range.
  const projDeps = summaryDependence(offer, core.worlds, core.coverageGaps);
  for (const d of projDeps) unknowns.add(d);
  if (projCaps.length === 0 && projDeps.length === 0 && totals.length > 0 && totals.every((t) => t !== null)) {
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
  // A kept add-on of unknown optionality may be removable: the minimum without it is not evidenced.
  const unknownOptional = offer.addOns.filter((a) => minAddOns.includes(a.id) && !isDeterminate(a.optional)
    && !(a.amount.kind === 'not_applicable' || (isDeterminate(a.amount) && minorOf(a.amount.value) === 0n)));
  for (const a of unknownOptional) unknowns.add(addOnField(a.id, 'optional'));
  if (rs.length + 1 > MIN_CANDIDATES) unknowns.add('cap:candidate_plans');
  else if (unknownOptional.length === 0) {
    let min: Money | null = null;
    let ok = true;
    for (const r of [null, ...rs]) {
      const pe = evalPlan(minEnv, { ...minBase, cancelRequestAt: r === null ? null : at(r) }, minBase);
      const capped = pe.truncated || pe.coverage.gaps.some((g) => g.kind === 'cap');
      const deps = summaryDependence(offer, pe.worlds, pe.coverage.gaps);
      const w = capped || deps.length > 0 ? null : worstTotal(pe);
      if (w === null) {
        ok = false;
        for (const x of pe.worlds) for (const u of x.totalUnknowns) unknowns.add(u);
        for (const d of deps) unknowns.add(d);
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
