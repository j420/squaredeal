/**
 * True Total (F31): due now, known minimum committed, projection to horizon and unknown components.
 * No yearly/lifetime projection beyond the stated horizon; no currency conversion.
 */
import {
  epochSec, formatInstantUTC, isDeterminate, minorOf, money, nthOccurrence,
  type Currency, type Fact, type Money,
} from '@sd/domain';
import { resolveTimeRef } from './cashflow.js';
import { coreVerify, prepare } from './core.js';
import { addOnField, optionField } from './fields.js';
import { baselinePlan } from './plan.js';
import type { EngineInput, TrueTotal, TrueTotalComponent } from './types.js';
import { at, cmpStr, normalizePlan, uniqSorted } from './util.js';

type Comp = TrueTotalComponent & { dueNowCount: number; minimumCount: number };

export function trueTotal(input: EngineInput): TrueTotal {
  const env = prepare(input);
  const { offer, intent, zone } = env;
  const given = input.plans?.[0];
  const plan = given ? normalizePlan({ ...given, cancelRequestAt: null }) : baselinePlan(offer, input.now);
  const option = offer.options.find((o) => o.id === plan.optionId);
  if (!option) throw new Error('internal: option missing');
  const P = epochSec(plan.purchaseAt);
  const comps: Comp[] = [];
  const unknowns = new Set<string>();
  const assumptions: string[] = [];

  const amountOf = <T>(field: string, f: Fact<T>, pick: (v: T) => Money): Money | null | 'absent' => {
    if (isDeterminate(f)) return pick(f.value);
    if (f.kind === 'not_applicable') return 'absent';
    unknowns.add(field);
    return null;
  };

  const dnField = optionField(option.id, 'dueNow');
  const dn = amountOf(dnField, option.dueNow, (v) => v);
  const dueNowExists = dn !== 'absent';
  if (dn !== 'absent') comps.push({ field: dnField, label: 'Due now', amount: dn, occurrences: 1, mandatory: true, inDueNow: true, inMinimum: true, dueNowCount: 1, minimumCount: 1 });

  const exField = optionField(option.id, 'extraFees');
  const ex = amountOf(exField, option.extraFees, (v) => v);
  if (ex !== 'absent') comps.push({ field: exField, label: 'Mandatory extra fees (shipping/tax)', amount: ex, occurrences: 1, mandatory: true, inDueNow: true, inMinimum: true, dueNowCount: 1, minimumCount: 1 });

  const fxField = optionField(option.id, 'fixedCharges');
  let fixedCount: number | null = 0;
  let fixedAtPurchase = 0;
  const fx = option.fixedCharges;
  if (isDeterminate(fx)) {
    fixedCount = fx.value.count;
    const first = at(resolveTimeRef(fx.value.first, P, zone));
    for (let k = 0; k < fx.value.count; k++) if (epochSec(nthOccurrence(first, fx.value.period, k, zone)) === P) fixedAtPurchase++;
    comps.push({ field: fxField, label: 'Mandatory follow-on charges', amount: fx.value.amount, occurrences: fx.value.count, mandatory: true, inDueNow: fixedAtPurchase > 0, inMinimum: true, dueNowCount: fixedAtPurchase, minimumCount: fx.value.count });
  } else if (fx.kind !== 'not_applicable') {
    fixedCount = null;
    unknowns.add(fxField);
    comps.push({ field: fxField, label: 'Mandatory follow-on charges', amount: null, occurrences: 0, mandatory: true, inDueNow: false, inMinimum: true, dueNowCount: 0, minimumCount: 1 });
  }

  const recField = optionField(option.id, 'recurring');
  const rec = option.recurring;
  let recAtPurchase = 0;
  if (isDeterminate(rec)) {
    recAtPurchase = resolveTimeRef(rec.value.first, P, zone) === P ? 1 : 0;
    comps.push({ field: recField, label: 'Recurring charge (avoidable only by timely cancellation)', amount: rec.value.amount, occurrences: recAtPurchase, mandatory: recAtPurchase > 0 ? true : false, inDueNow: recAtPurchase > 0, inMinimum: recAtPurchase > 0, dueNowCount: recAtPurchase, minimumCount: recAtPurchase });
    assumptions.push('A minimum term is not assumed to require prepayment; only charges already due are in the minimum.');
  } else if (rec.kind !== 'not_applicable') unknowns.add(recField);

  for (const a of offer.addOns.filter((x) => plan.addOnIds.includes(x.id)).sort((x, y) => cmpStr(x.id, y.id))) {
    const f = addOnField(a.id, 'amount');
    const am = amountOf(f, a.amount, (v) => v);
    if (am === 'absent') continue;
    const mandatory: boolean | 'unknown' = isDeterminate(a.optional) ? !a.optional.value : 'unknown';
    if (mandatory === 'unknown') assumptions.push(`Add-on ${a.id}: optionality unknown; counted in the minimum as possibly mandatory.`);
    let dueNowCount: number;
    let total: number;
    if (a.appliesTo === 'due_now') { dueNowCount = 1; total = 1; }
    else {
      dueNowCount = (dueNowExists ? 1 : 0) + fixedAtPurchase + recAtPurchase;
      if (fixedCount === null) { unknowns.add(fxField); total = dueNowCount; }
      else total = (dueNowExists ? 1 : 0) + fixedCount + recAtPurchase;
    }
    const inMin = mandatory !== false;
    comps.push({ field: f, label: `Selected add-on ${a.id}`, amount: am, occurrences: total, mandatory, inDueNow: dueNowCount > 0, inMinimum: inMin, dueNowCount, minimumCount: inMin ? total : 0 });
  }

  const currencies = new Set<Currency>(comps.flatMap((c) => (c.amount ? [c.amount.currency] : [])));
  const currency = currencies.size === 1 ? ([...currencies][0] ?? null) : null;
  const sum = (count: (c: Comp) => number, need: (c: Comp) => boolean): Money | null => {
    if (currency === null && currencies.size > 1) return null;
    let acc = 0n;
    for (const c of comps) {
      if (!need(c)) continue;
      if (c.amount === null) return null;
      acc += minorOf(c.amount) * BigInt(count(c));
    }
    return money(currency ?? intent.currency, acc);
  };
  const dueNow = sum((c) => c.dueNowCount, (c) => c.inDueNow);
  const fixedUnknown = fixedCount === null;
  const minimumCommitted = fixedUnknown ? null : sum((c) => c.minimumCount, (c) => c.inMinimum);

  const core = coreVerify(env, plan);
  const totals = core.worlds.map((w) => w.total);
  let projectedToHorizon: Money | null = null;
  let projectedRange: { min: Money; max: Money } | null = null;
  for (const w of core.worlds) for (const u of w.totalUnknowns) unknowns.add(u);
  if (totals.length > 0 && totals.every((t) => t !== null)) {
    const keys = new Set(totals.map((t) => `${t?.currency}:${t?.minor}`));
    if (keys.size === 1) projectedToHorizon = totals[0] ?? null;
    else projectedRange = core.uncertainty?.overallRange ?? null;
  }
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
