/**
 * Plan query (F07 Exit Before Entry, F09 Decision Rescue, F12/F13 option matching): candidate
 * generation, robust-plan selection and ranking. The intent (budget etc.) is never modified.
 */
import {
  CONSTRAINT_IDS, epochSec, isDeterminate, minorOf,
  type ConstraintId, type CoverageGap, type DecisionState, type Fact, type Money, type Offer, type Plan, type Witness,
} from '@sd/domain';
import { effectivePlan, evalPlan, isMandatory, missingOf, planEdits, type Env, type PlanEval } from './aggregate.js';
import { calNth, calRef } from './caltime.js';
import { addOnField } from './fields.js';
import type { Breakpoint, PlanCandidate, PlanSearch } from './types.js';
import { at, cmpBig, cmpMoneyNullable, cmpStr, planId, sortGaps, uniqSorted } from './util.js';

/** As-selected baseline: selected option, initially selected add-ons plus every mandatory add-on. */
export function baselinePlan(offer: Offer, purchaseAt: string): Plan {
  return effectivePlan(offer, { optionId: offer.selectedOptionId, addOnIds: offer.addOns.filter((a) => a.initiallySelected || isMandatory(a)).map((a) => a.id), purchaseAt, cancelRequestAt: null });
}

/** Values a fact may take across its readings; unknown/conflict/not_applicable → []. */
function readings<T>(f: Fact<T>): T[] {
  if (isDeterminate(f)) return [f.value];
  if (f.kind === 'alternatives') return f.candidates.map((c) => c.value);
  return [];
}

/**
 * Boundary-derived cancel-request candidates (README "Candidate cancel times"), plus the last
 * second before the horizon end and the access requirement instant (EXIT-2).
 */
export function cancelCandidates(env: Env, optionId: string, P: bigint, H: bigint): bigint[] {
  const { offer, zone, limits, intent } = env;
  const option = offer.options.find((o) => o.id === optionId);
  if (!option || option.recurring.kind === 'not_applicable') return [];
  const out = new Set<bigint>([P]);
  if (H - 1n >= P) out.add(H - 1n);
  if (intent.accessUntil !== undefined) { const a = epochSec(intent.accessUntil); if (a >= P && a < H) out.add(a); }
  const c = offer.cancellation;
  const eff = readings(c.effectiveOn);
  const effs: ('request' | 'completion')[] = eff.length > 0 ? eff : ['request', 'completion'];
  const incls = readings(c.inclusivity);
  // Unknown inclusivity: both readings, so the strict (UNK at equality) and the inclusive (definite
  // failure one tick later) boundaries are both candidates (F04 cancelRequestAt 'unknown' side).
  const incl: ('before' | 'at_or_before')[] = incls.length > 0 ? incls : ['before', 'at_or_before'];
  // An open bound's top delay also stands for sub-second delays just below the bound (MT-9): the
  // latest safe request then needs one more tick, as for a strict cutoff.
  const dmaxes = readings(c.processing).map((p) => ({ d: p.maxClosed ? BigInt(p.maxSec) : BigInt(p.maxSec) - 1n, open: !p.maxClosed })).filter((x) => x.d >= 0n);
  const cuts = readings(c.cutoff).map((t) => calRef(t, P, zone).t);
  for (const rec of readings(option.recurring)) {
    const first = calRef(rec.first, P, zone).t;
    for (let k = 0; k < limits.maxEventsPerWorld; k++) {
      const ck = calNth(first, rec.period, k, zone).t;
      const cutoffs = new Set<bigint>([ck]);
      if (k === 0) { for (const x of cuts) if (x <= ck) cutoffs.add(x); }
      for (const cut of cutoffs) for (const e of effs) for (const i of incl) {
        const ds = e === 'completion' ? (dmaxes.length > 0 ? dmaxes : [{ d: 0n, open: false }]) : [{ d: 0n, open: false }];
        for (const d of ds) {
          const latest = cut - d.d - (i === 'before' || d.open ? 1n : 0n);
          for (const x of [latest, latest + 1n]) if (x >= P && x < H) out.add(x);
        }
      }
      if (ck >= H) break;
    }
  }
  return [...out].sort(cmpBig);
}

export type Candidates = { plans: Plan[]; gaps: CoverageGap[]; blockedToggleGaps: CoverageGap[] };

export function generateCandidates(env: Env, now: string, searchOptions: boolean): Candidates {
  const { offer, intent, limits } = env;
  const base = baselinePlan(offer, now);
  const gaps: CoverageGap[] = [];
  const blockedToggleGaps: CoverageGap[] = [];
  const toggleable: string[] = [];
  for (const a of [...offer.addOns].sort((x, y) => cmpStr(x.id, y.id))) {
    if (isDeterminate(a.optional)) { if (a.optional.value) toggleable.push(a.id); }
    else if (a.initiallySelected) blockedToggleGaps.push({ kind: 'missing_field', field: addOnField(a.id, 'optional') });
  }
  if (toggleable.length > limits.maxToggleableAddOns) {
    gaps.push({ kind: 'cap', factor: 'toggleable_add_ons', limit: limits.maxToggleableAddOns, actual: toggleable.length });
    toggleable.length = limits.maxToggleableAddOns;
  }
  const fixed = base.addOnIds.filter((id) => !toggleable.includes(id));
  const addOnSets: string[][] = [];
  for (let mask = 0; mask < 1 << toggleable.length; mask++) addOnSets.push(uniqSorted([...fixed, ...toggleable.filter((_, i) => (mask >> i) & 1)]));
  const options = searchOptions ? [...offer.options].map((o) => o.id).sort(cmpStr) : [offer.selectedOptionId];
  const P = epochSec(now);
  const H = epochSec(intent.horizonEnd);
  // Per option: deduplicated (mandatory add-ons are always included), fewest edits first, then plan id.
  const perOption: Plan[][] = [];
  let total = 0;
  for (const o of options) {
    const rs = cancelCandidates(env, o, P, H);
    const seen = new Map<string, Plan>();
    for (const adds of addOnSets) {
      for (const r of [null, ...rs]) {
        const p = effectivePlan(offer, { optionId: o, addOnIds: adds, purchaseAt: now, cancelRequestAt: r === null ? null : at(r) });
        seen.set(planId(p), p);
      }
    }
    const list = [...seen.values()].sort((a, b) => planEdits(a, base) - planEdits(b, base) || cmpStr(planId(a), planId(b)));
    perOption.push(list);
    total += list.length;
  }
  // Truncation (cap reported, never silent): round-robin across options so every option keeps
  // candidates (SEM-5); within an option the order above.
  const ordered: Plan[] = [];
  for (let i = 0; ordered.length < Math.min(total, limits.maxCandidatePlans); i++) {
    for (const list of perOption) { const p = list[i]; if (p && ordered.length < limits.maxCandidatePlans) ordered.push(p); }
  }
  if (total > limits.maxCandidatePlans) gaps.push({ kind: 'cap', factor: 'candidate_plans', limit: limits.maxCandidatePlans, actual: total });
  ordered.sort((a, b) => planEdits(a, base) - planEdits(b, base) || cmpStr(planId(a), planId(b)));
  return { plans: ordered, gaps, blockedToggleGaps };
}

export function worstTotal(pe: PlanEval): Money | null {
  let worst: Money | null = null;
  for (const w of pe.worlds) {
    if (w.total === null) return null;
    if (worst !== null && worst.currency !== w.total.currency) return null;
    if (worst === null || minorOf(w.total) > minorOf(worst)) worst = w.total;
  }
  return worst;
}

const cancelKey = (p: Plan): bigint => (p.cancelRequestAt === null ? 1n << 62n : epochSec(p.cancelRequestAt));

export type PlanRun = {
  state: DecisionState;
  evals: PlanEval[];
  coverageGaps: CoverageGap[];
  witnesses: Witness[];
  search: PlanSearch;
  recommended: PlanEval | null;
  requestBreakpoints: Breakpoint[];
};

export function runPlans(env: Env, plans: Plan[], base: Plan, extraGaps: CoverageGap[], blockedToggleGaps: CoverageGap[]): PlanRun {
  const { offer } = env;
  const evals = plans.map((p) => evalPlan(env, p, base));
  const multiOption = new Set(plans.map((p) => p.optionId)).size > 1 || plans.some((p) => p.optionId !== base.optionId);
  const cands: (PlanCandidate & { pe: PlanEval })[] = evals.map((pe) => {
    const changesOption = pe.plan.optionId !== base.optionId;
    const robust = pe.allSat && pe.coverage.complete && (!changesOption || offer.optionsComplete);
    const verdicts = (v: 'VIOL' | 'UNK'): ConstraintId[] => CONSTRAINT_IDS.filter((c) => pe.worlds.some((w) => w.constraints[c].verdict === v));
    return {
      pe, planId: pe.planId, plan: pe.plan, edits: planEdits(pe.plan, base), robust, worstTotal: worstTotal(pe),
      violated: verdicts('VIOL'), unresolved: verdicts('UNK'), coverageComplete: pe.coverage.complete, worldIds: pe.worlds.map((w) => w.worldId),
    };
  });
  const robust = cands.filter((c) => c.robust).sort((a, b) =>
    a.edits - b.edits || cmpMoneyNullable(a.worstTotal, b.worstTotal) || cmpBig(cancelKey(a.plan), cancelKey(b.plan)) || cmpStr(a.planId, b.planId));
  const best = robust[0] ?? null;
  const ties = best ? robust.slice(1).filter((c) => c.edits === best.edits && cmpMoneyNullable(c.worstTotal, best.worstTotal) === 0).map((c) => c.plan) : [];

  const optionsGap: CoverageGap[] = multiOption && !offer.optionsComplete ? [{ kind: 'options_incomplete' }] : [];
  // A cap on the candidate search (candidate plans, toggleable add-ons) is never hidden (EXIT-1/FR-7):
  // the recommendation stays robust for its own worlds, but the search is not complete, so the
  // decision is UNRESOLVED rather than SUPPORTED.
  const searchCaps = extraGaps.filter((g) => g.kind === 'cap');
  const searchComplete = searchCaps.length === 0;
  let state: DecisionState;
  let coverageGaps: CoverageGap[];
  let allDefinite = false;
  if (best) {
    coverageGaps = sortGaps([...best.pe.coverage.gaps, ...searchCaps]);
    state = searchComplete ? 'SUPPORTED_IN_MODEL' : 'UNRESOLVED';
  } else {
    coverageGaps = sortGaps([...evals.flatMap((e) => e.coverage.gaps), ...extraGaps, ...blockedToggleGaps, ...optionsGap]);
    // ND-2: decisive only when coverage is complete AND every candidate has a definite violation
    // (a candidate whose violation depends on the reading of evidenced alternatives, or on an
    // engine interpretation, gives no decisive reason): plan and verify queries then agree.
    allDefinite = evals.length > 0 && evals.every((e) => e.witnesses.some((w) => w.definite));
    state = coverageGaps.length === 0 && allDefinite ? 'NO_SUPPORTED_PLAN' : 'UNRESOLVED';
  }

  // Latest robust request time per (option, add-ons), and the first failing candidate after it.
  const groups = new Map<string, typeof cands>();
  for (const c of cands) { const k = `${c.plan.optionId}+[${c.plan.addOnIds.join(',')}]`; groups.set(k, [...(groups.get(k) ?? []), c]); }
  const latestRobustRequestAt: PlanSearch['latestRobustRequestAt'] = [];
  const requestBreakpoints: Breakpoint[] = [];
  for (const k of [...groups.keys()].sort(cmpStr)) {
    const g = (groups.get(k) ?? []).filter((c) => c.plan.cancelRequestAt !== null).sort((a, b) => cmpBig(cancelKey(a.plan), cancelKey(b.plan)));
    const g0 = groups.get(k)?.[0];
    if (!g0 || g.length === 0) continue;
    const rob = g.filter((c) => c.robust);
    const latest = rob[rob.length - 1] ?? null;
    const latestR = latest ? cancelKey(latest.plan) : null;
    const fail = latestR === null ? null : g.find((c) => !c.robust && cancelKey(c.plan) > latestR) ?? null;
    latestRobustRequestAt.push({
      optionId: g0.plan.optionId, addOnIds: g0.plan.addOnIds,
      at: latest?.plan.cancelRequestAt ?? null, firstFailingAfter: fail?.plan.cancelRequestAt ?? null, searchComplete,
    });
    if (latest && fail && latestR !== null && cancelKey(fail.plan) === latestR + 1n && fail.plan.cancelRequestAt !== null) {
      // As for processing delays (SEM-6): a one-tick UNK-only candidate exactly at the boundary,
      // followed one tick later by a candidate with a violation, is one 'unknown' record.
      const next = g.find((c) => cancelKey(c.plan) === latestR + 2n) ?? null;
      const unknownSide = fail.violated.length === 0 && next !== null && !next.robust && next.violated.length > 0;
      requestBreakpoints.push({ planId: fail.planId, interpretation: {}, param: 'cancelRequestAt', constraintId: 'robust', threshold: fail.plan.cancelRequestAt, at: fail.plan.cancelRequestAt, side: unknownSide ? 'unknown' : 'closed', below: 'SAT', above: fail.violated.length > 0 || unknownSide ? 'VIOL' : 'UNK' });
    }
  }

  let message: string | null = null;
  if (best && !searchComplete) message = 'candidate search truncated by caps; the recommended plan is robust in the model, but better or later plans may exist';
  else if (!best && optionsGap.length > 0) message = 'no matching option among inspected choices';
  else if (state === 'NO_SUPPORTED_PLAN') message = 'no candidate plan satisfies the confirmed intent in the covered model';
  else if (!best && coverageGaps.length === 0 && !allDefinite) message = 'no robust plan; some candidate violates the confirmed intent only under some readings of the evidence (no definite violation)';
  else if (!best) message = `no robust plan; unresolved: ${missingOf(coverageGaps).join(', ') || 'see coverage'}`;

  return {
    state, evals, coverageGaps,
    witnesses: evals.flatMap((e) => e.witnesses),
    recommended: best?.pe ?? null,
    requestBreakpoints,
    search: {
      baseline: base,
      candidates: cands.map((c): PlanCandidate => ({
        planId: c.planId, plan: c.plan, edits: c.edits, robust: c.robust, worstTotal: c.worstTotal,
        violated: c.violated, unresolved: c.unresolved, coverageComplete: c.coverageComplete, worldIds: c.worldIds,
      })),
      recommended: best?.plan ?? null,
      ties,
      latestRobustRequestAt,
      message,
    },
  };
}
