/**
 * F03 Promise Tests: a page's "cancel anytime" wording is mapped to a finite scenario template of
 * three cancellation plans (request at purchase, half-way to the first renewal, one second before the
 * first renewal charge strictly after purchase) and each plan is verified on its own with the same
 * pure core as `evaluate` (shared step budget). The engine decides every outcome; the promise only
 * selects which plans are tested. Pure: no network, DOM, AI, storage, clock or randomness.
 *
 * The expectation tested is derived from the caller's confirmed intent: no renewal charge after the
 * request inside the caller's horizon, plus the caller's exit-fee limit if one is set. The budget,
 * quantity and access requirements are not part of the promise and are not checked here.
 *
 * Semantics (per plan, over every modelled world of that plan):
 *  - hold    : the decision is current, coverage is complete, every constraint is SAT in every
 *              world, the exit fee is determinate in every world and no mandatory follow-on charge
 *              series exists;
 *  - fail    : some world has a *definite* violation of the renewal expectation (or of the caller's
 *              exit-fee limit), cited with that world's evidence;
 *  - unknown : anything else (never silently a hold).
 * "Cancel anytime" never implies a free exit: processing time, cutoff and exit fees are evaluated
 * exactly as for any other plan, and an unknown exit fee keeps the case unknown.
 */
import {
  ENGINE_VERSION, EvidenceRefSchema, epochSec, instantFromEpochSec, isDeterminate, minorOf,
  type CashFlow, type ConstraintId, type EvidenceRef, type Instant, type Intent, type Money, type Plan,
} from '@sd/domain';
import { BEYOND_RANGE, calNth, calRef } from './caltime.js';
import { coreVerify, guarded, makeEnv, newBudget, prepare, type Core } from './core.js';
import { baselinePlan } from './plan.js';
import { EngineInputError, type EngineInput, type EngineWorld } from './types.js';
import { canonicalRefs, gapKey, sortGaps, uniqSorted } from './util.js';

/** Closed set of promise kinds the engine can test (H: one). */
export const PROMISE_KINDS = ['cancel_anytime'] as const;
export type PromiseKind = (typeof PROMISE_KINDS)[number];

/** A promise as extracted from exact page wording (see @sd/extract `extractPromises`). */
export type PromiseInput = { kind: PromiseKind; ref: EvidenceRef };

export type PromiseTestInput = Omit<EngineInput, 'plans' | 'clarify'> & { promise: PromiseInput };

export const PROMISE_CASE_IDS = ['at_purchase', 'mid_period', 'before_renewal'] as const;
export type PromiseCaseId = (typeof PROMISE_CASE_IDS)[number];
export type PromiseStatus = 'hold' | 'fail' | 'unknown';

/** Why a case has its status (codes only; the UI owns every word shown). */
export type PromiseReason =
  | 'consistent'
  | 'violated'
  | 'stale'
  | 'unavailable'
  | 'no_renewal'
  | 'renewal_unknown'
  | 'renewal_not_after_purchase'
  | 'renewal_outside_horizon'
  | 'depends_on_terms'
  | 'exit_fee_unknown'
  | 'mandatory_charges'
  | 'outside_promise';

export type PromiseExitFee = { kind: 'none' } | { kind: 'amount'; min: Money; max: Money } | { kind: 'unknown' };

export type PromiseCase = {
  caseId: PromiseCaseId;
  status: PromiseStatus;
  reason: PromiseReason;
  /** The tested plan, or null when the template could not be instantiated (renewal unknown…). */
  plan: Plan | null;
  requestAt: Instant | null;
  /** Latest modelled effective instant across worlds; 'unknown' when any world cannot place it. */
  effectiveBy: Instant | 'unknown' | null;
  /** Constraints definitely violated (fail) — 'recurrence' and/or 'max_exit_fee'. */
  violated: ConstraintId[];
  /** Engine field ids that could change the outcome (unknown). */
  dependsOn: string[];
  /** Evidence for this case: the violated constraint's evidence (fail), else what the worlds consulted. */
  refs: EvidenceRef[];
  /** First renewal charge that still occurs after the request in a violating world (fail only). */
  chargeAfter: { at: Instant; amount: Money; refs: EvidenceRef[] } | null;
  exitFee: PromiseExitFee;
};

export type PromiseTest = {
  kind: PromiseKind;
  promiseRef: EvidenceRef;
  /** First renewal instant used for the template, or null when it is not determinate. */
  renewalAt: Instant | null;
  cases: PromiseCase[];
  engineVersion: string;
  offerRevision: string;
  intentRevision: string;
  computedAt: Instant;
};

/** Constraints that express the promise's expectation; anything else not SAT is outside the test. */
const PROMISE_CONSTRAINTS: readonly ConstraintId[] = ['recurrence', 'max_exit_fee'];
/** Trace steps whose evidence explains a cancellation outcome. */
const CANCEL_STEPS = new Set(['effective', 'processing', 'cutoff', 'inclusivity', 'interpretation']);
const FEE_STEPS = new Set(['exit_fee', 'effective', 'processing']);

/**
 * The promise's expectation, from the caller's confirmed intent: cancelling at the tested time
 * avoids every renewal charge inside the caller's horizon, and the caller's exit-fee limit (if any)
 * still applies. Budget, quantity and access requirements are not part of the promise.
 */
function promiseIntent(i: Intent): Intent {
  return {
    id: i.id, revision: i.revision, currency: i.currency, horizonEnd: i.horizonEnd,
    recurrencePolicy: 'no_renewal_charge', explicitlyConfirmed: true, confirmedAt: i.confirmedAt,
    ...(i.maxExitFee !== undefined ? { maxExitFee: i.maxExitFee } : {}),
  };
}

function checkPromise(p: unknown): string[] {
  if (p === null || typeof p !== 'object') return ['promise: missing'];
  const q = p as Partial<PromiseInput>;
  const issues: string[] = [];
  if (!(PROMISE_KINDS as readonly unknown[]).includes(q.kind)) issues.push('promise.kind: value outside its enum');
  const r = EvidenceRefSchema.safeParse(q.ref);
  if (!r.success) issues.push('promise.ref: invalid evidence ref');
  else if (r.data.start !== undefined && r.data.end !== undefined && r.data.end < r.data.start) issues.push('promise.ref: end before start');
  return issues;
}

const unknownCase = (caseId: PromiseCaseId, reason: PromiseReason, dependsOn: string[] = []): PromiseCase => ({
  caseId, status: 'unknown', reason, plan: null, requestAt: null, effectiveBy: null, violated: [], dependsOn, refs: [], chargeAfter: null, exitFee: { kind: 'unknown' },
});

function refsFrom(worlds: readonly EngineWorld[], steps: ReadonlySet<string>): EvidenceRef[] {
  const out: EvidenceRef[] = [];
  for (const w of worlds) for (const t of w.trace) if (steps.has(t.step) && t.refs) out.push(...t.refs);
  return canonicalRefs(out);
}

function exitFeeOf(worlds: readonly EngineWorld[]): PromiseExitFee {
  let min: Money | null = null, max: Money | null = null;
  for (const w of worlds) {
    const f = w.exitFee;
    if (f.kind === 'none') continue;
    if (f.kind === 'unknown') return { kind: 'unknown' };
    const lo = f.kind === 'known' ? f.amount : f.lo;
    const hi = f.kind === 'known' ? f.amount : f.hi;
    if ((min && min.currency !== lo.currency) || (max && max.currency !== hi.currency)) return { kind: 'unknown' };
    if (min === null || minorOf(lo) < minorOf(min)) min = lo;
    if (max === null || minorOf(hi) > minorOf(max)) max = hi;
  }
  if (min === null || max === null) return { kind: 'none' };
  // A world without a fee next to worlds with one: the minimum is zero in that currency.
  if (worlds.some((w) => w.exitFee.kind === 'none')) min = { currency: min.currency, minor: '0' };
  return { kind: 'amount', min, max };
}

function effectiveBy(worlds: readonly EngineWorld[]): Instant | 'unknown' | null {
  let best: bigint | null = null;
  for (const w of worlds) {
    const e = w.cancellationEffectiveAt;
    if (e === null) continue;
    if (e === 'unknown') return 'unknown';
    const s = epochSec(e);
    if (best === null || s > best) best = s;
  }
  return best === null ? null : instantFromEpochSec(best);
}

const isRenewal = (c: CashFlow): boolean => c.kind === 'charge' && c.id.includes('/recurring#');

/**
 * The renewal expectation of the promise in one world. The engine's recurrence verdict counts every
 * renewal-series charge in the horizon, including a series billed in advance at purchase. A charge
 * at or before the request cannot be avoided by any cancellation, so it is not evidence against the
 * promise: a VIOL resting only on such charges is re-read as SAT, or as UNK when a later renewal
 * charge is uncertain. Every other verdict is the engine's own.
 */
function renewalVerdict(w: EngineWorld, req: bigint): 'SAT' | 'VIOL' | 'UNK' {
  const v = w.constraints.recurrence.verdict;
  if (v !== 'VIOL') return v;
  if (w.cashflows.some((c) => isRenewal(c) && epochSec(c.at) > req)) return 'VIOL';
  if (w.uncertainCharges.some((c) => c.id.startsWith('recurring#') && epochSec(c.at) > req)) return 'UNK';
  return 'SAT';
}

/** Classify one plan from its own verify run (its worlds, witnesses and coverage gaps). */
function classify(caseId: PromiseCaseId, plan: Plan, core: Core, hasFixedSeries: boolean): PromiseCase {
  const worlds = core.worlds;
  const gaps = sortGaps(core.coverageGaps);
  const req = epochSec(plan.cancelRequestAt ?? plan.purchaseAt);
  const base = { caseId, plan, requestAt: plan.cancelRequestAt, effectiveBy: effectiveBy(worlds), exitFee: exitFeeOf(worlds) };
  const byId = new Map(worlds.map((w) => [w.worldId, w]));
  // Definite engine witnesses on the promise's constraints; a renewal witness counts only when a
  // renewal charge after the request occurs in that world.
  const definite = core.witnesses.filter((x) => {
    const w = byId.get(x.worldId);
    if (!x.definite || !w) return false;
    if (x.constraintId === 'recurrence') return renewalVerdict(w, req) === 'VIOL';
    return x.constraintId === 'max_exit_fee';
  });
  if (definite.length > 0) {
    const violated = uniqSorted(definite.map((x) => x.constraintId)) as ConstraintId[];
    const refs: EvidenceRef[] = [];
    let chargeAfter: PromiseCase['chargeAfter'] = null;
    for (const w of worlds) {
      const cs = new Set(definite.filter((x) => x.worldId === w.worldId).map((x) => x.constraintId));
      if (cs.has('recurrence')) {
        refs.push(...refsFrom([w], CANCEL_STEPS));
        for (const c of w.cashflows) {
          if (!isRenewal(c) || epochSec(c.at) <= req) continue;
          refs.push(...c.refs);
          if (chargeAfter === null || epochSec(c.at) < epochSec(chargeAfter.at)) chargeAfter = { at: c.at, amount: c.amount, refs: canonicalRefs(c.refs) };
        }
      }
      if (cs.has('max_exit_fee')) refs.push(...refsFrom([w], FEE_STEPS));
    }
    return { ...base, status: 'fail', reason: 'violated', violated, dependsOn: [], refs: canonicalRefs(refs), chargeAfter };
  }
  const consulted = refsFrom(worlds, new Set([...CANCEL_STEPS, ...FEE_STEPS]));
  const notSat: { c: ConstraintId; w: EngineWorld }[] = [];
  for (const w of worlds) {
    for (const c of Object.keys(w.constraints) as ConstraintId[]) {
      const v = c === 'recurrence' ? renewalVerdict(w, req) : w.constraints[c].verdict;
      if (v !== 'SAT') notSat.push({ c, w });
    }
  }
  const deps = uniqSorted([
    ...notSat.flatMap((x) => [...x.w.constraints[x.c].dependsOnUnknown, ...x.w.openFields.map((f) => f.field)]),
    ...gaps.map((g) => (g.kind === 'missing_field' || g.kind === 'conflict' || g.kind === 'non_exhaustive' ? g.field : gapKey(g))),
  ]);
  const unk = (reason: PromiseReason, extra: string[] = []): PromiseCase => ({ ...base, status: 'unknown', reason, violated: [], dependsOn: uniqSorted([...deps, ...extra]), refs: consulted, chargeAfter: null });
  if (worlds.length === 0) return unk('depends_on_terms');
  if (notSat.some((x) => !PROMISE_CONSTRAINTS.includes(x.c))) return unk('outside_promise');
  // An unknown exit fee is named as such (never read as a free exit), even if other terms are open too.
  if (worlds.some((w) => w.exitFee.kind === 'unknown')) {
    return unk('exit_fee_unknown', worlds.flatMap((w) => (w.exitFee.kind === 'unknown' ? w.exitFee.dependsOn : [])));
  }
  if (notSat.length > 0 || gaps.length > 0) return unk('depends_on_terms');
  if (hasFixedSeries) return unk('mandatory_charges');
  return { ...base, status: 'hold', reason: 'consistent', violated: [], dependsOn: [], refs: consulted, chargeAfter: null };
}

/**
 * Test a "cancel anytime" promise with three cancellation plans on the as-selected option: cancel at
 * purchase, cancel mid-way to the first renewal, and cancel one second before the first renewal.
 * Throws EngineInputError on invalid input (offer, intent or promise).
 */
export function testPromise(input: PromiseTestInput): PromiseTest {
  return guarded(() => {
    const issues = checkPromise((input as { promise?: unknown }).promise);
    const intent = promiseIntent(input.intent);
    const engineInput: EngineInput = { ...input, intent, plans: [], clarify: false };
    delete (engineInput as EngineInput & { promise?: unknown }).promise;
    if (issues.length > 0) throw new EngineInputError(issues);
    const budget = newBudget(engineInput);
    prepare(engineInput, budget); // validates offer, intent, limits; throws EngineInputError

    const { offer, now } = input;
    const head = {
      kind: input.promise.kind, promiseRef: input.promise.ref,
      engineVersion: ENGINE_VERSION, offerRevision: offer.revision, intentRevision: input.intent.revision, computedAt: now,
    };
    const allUnknown = (reason: PromiseReason, renewalAt: Instant | null, deps: string[] = []): PromiseTest =>
      ({ ...head, renewalAt, cases: PROMISE_CASE_IDS.map((c) => unknownCase(c, reason, deps)) });
    if (input.stale) return allUnknown('stale', null);
    if (input.unavailable) return allUnknown('unavailable', null);
    const { validTo, validFrom } = offer.scope;
    const t = epochSec(now);
    if ((validTo !== undefined && epochSec(validTo) < t) || (validFrom !== undefined && epochSec(validFrom) > t)) return allUnknown('stale', null);

    const option = offer.options.find((o) => o.id === offer.selectedOptionId);
    const recurringField = `option:${offer.selectedOptionId}.recurring`;
    if (!option) return allUnknown('renewal_unknown', null, [recurringField]);
    if (option.recurring.kind === 'not_applicable') return allUnknown('no_renewal', null);
    if (!isDeterminate(option.recurring)) return allUnknown('renewal_unknown', null, [recurringField]);

    const env = makeEnv(engineInput, offer, budget);
    const P = epochSec(now);
    // First renewal charge strictly after purchase (a series billed in advance starts at purchase).
    const rec = option.recurring.value;
    const first = calRef(rec.first, P, env.zone).t;
    let R = BEYOND_RANGE;
    for (let k = 0; k < env.limits.maxEventsPerWorld; k++) {
      const c = calNth(first, rec.period, k, env.zone).t;
      if (c > P) { R = c; break; }
      if (c >= BEYOND_RANGE) break;
    }
    const H = epochSec(intent.horizonEnd);
    const renewalAt = R < BEYOND_RANGE ? instantFromEpochSec(R) : null;
    if (renewalAt === null || R >= H) return allUnknown('renewal_outside_horizon', renewalAt);
    if (R - 1n < P) return allUnknown('renewal_not_after_purchase', renewalAt);

    const base = baselinePlan(offer, now);
    const at = (s: bigint): Plan => ({ ...base, cancelRequestAt: instantFromEpochSec(s) });
    const plans: Record<PromiseCaseId, Plan> = {
      at_purchase: at(P),
      mid_period: at(P + (R - P) / 2n),
      before_renewal: at(R - 1n),
    };
    const hasFixedSeries = option.fixedCharges.kind !== 'not_applicable';
    // Each plan is verified on its own (shared step budget), so a gap in one plan's worlds
    // does not leak into another plan's verdict.
    return {
      ...head, renewalAt,
      cases: PROMISE_CASE_IDS.map((c) => classify(c, plans[c], coreVerify(env, plans[c]), hasFixedSeries)),
    };
  });
}
