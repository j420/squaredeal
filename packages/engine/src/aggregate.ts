/** Per-plan evaluation, coverage, witnesses and decision aggregation (REVIEW §3.7–3.8). */
import {
  CONSTRAINT_IDS, addDuration, calendarMonths, epochSec, isDeterminate,
  type ConstraintId, type Coverage, type CoverageGap, type DecisionState, type Intent, type Offer, type OfferAddOn, type Plan, type Witness,
} from '@sd/domain';
import { applyDiscountDependency } from './discount.js';
import { addOnField } from './fields.js';
import type { SimCtx } from './cashflow.js';
import type { EngineWorld, Limits } from './types.js';
import { bigAbs, cmpBig, cmpStr, normalizePlan, planId, sortGaps } from './util.js';
import { definiteViolation, enumerateWorlds, isTruncated, type Budget, type WorldNode } from './worlds.js';

export type Env = {
  offer: Offer; intent: Intent; zone: string; limits: Limits; budget: Budget;
  /** Zone taken from a determinate `offer.scope.zone` fact (else the computing zone is not evidence). */
  zoneEvidenced: boolean;
  zoneGapKind: 'missing_field' | 'conflict';
};

/** Mandatory = `optional` determinately false: charged whatever the cart shows (G1 review SEM-1/FR-1/FR-4). */
export const isMandatory = (a: OfferAddOn): boolean => isDeterminate(a.optional) && !a.optional.value;

/** The plan the consumer can actually carry out: its add-ons plus every mandatory add-on. */
export function effectivePlan(offer: Offer, plan: Plan): Plan {
  const mandatory = offer.addOns.filter(isMandatory).map((a) => a.id);
  return normalizePlan({ ...plan, addOnIds: [...plan.addOnIds, ...mandatory] });
}

/**
 * Add-on coverage gaps for an (effective) plan: a plan may leave out an add-on only if its
 * optionality is determinately true; a mandatory add-on the page shows unselected is a conflict.
 */
export function addOnGaps(offer: Offer, plan: Plan): { gaps: CoverageGap[]; open: { field: string; kind: 'unknown' | 'conflict' }[] } {
  const gaps: CoverageGap[] = [];
  const open: { field: string; kind: 'unknown' | 'conflict' }[] = [];
  for (const a of offer.addOns) {
    const field = addOnField(a.id, 'optional');
    if (isMandatory(a) && !a.initiallySelected) { gaps.push({ kind: 'conflict', field }); open.push({ field, kind: 'conflict' }); }
    else if (!isDeterminate(a.optional) && !plan.addOnIds.includes(a.id)) {
      const conflict = a.optional.kind === 'conflict';
      gaps.push(conflict ? { kind: 'conflict', field } : { kind: 'missing_field', field });
      open.push({ field, kind: conflict ? 'conflict' : 'unknown' });
    }
  }
  return { gaps, open };
}

export type PlanEval = {
  plan: Plan;
  planId: string;
  root: WorldNode;
  worlds: EngineWorld[];
  coverage: Coverage;
  witnesses: Witness[];
  allSat: boolean;
  truncated: boolean;
};

export function planEdits(p: Plan, base: Plan): number {
  let n = p.optionId === base.optionId ? 0 : 1;
  const a = new Set(p.addOnIds), b = new Set(base.addOnIds);
  for (const x of a) if (!b.has(x)) n++;
  for (const x of b) if (!a.has(x)) n++;
  if (p.purchaseAt !== base.purchaseAt) n++;
  if (p.cancelRequestAt !== base.cancelRequestAt) n++;
  return n;
}

export function worldMetric(w: EngineWorld, base: Plan): { edits: number; deltaSec: bigint } {
  const p = w.plan;
  let edits = planEdits(p, base);
  let delta = bigAbs(epochSec(p.purchaseAt) - epochSec(base.purchaseAt));
  if (p.cancelRequestAt !== base.cancelRequestAt) {
    const pr = p.cancelRequestAt === null ? epochSec(p.purchaseAt) : epochSec(p.cancelRequestAt);
    const br = base.cancelRequestAt === null ? epochSec(base.purchaseAt) : epochSec(base.cancelRequestAt);
    delta += bigAbs(pr - br);
  }
  if (w.processingSec !== null && w.processingSec !== '0') { edits++; delta += BigInt(w.processingSec); }
  return { edits, deltaSec: delta };
}

export function evalPlan(env: Env, requested: Plan, metricBase: Plan): PlanEval {
  const { offer, intent, zone, limits } = env;
  const plan = effectivePlan(offer, requested);
  const addOnCov = addOnGaps(offer, plan);
  const stated = offer.options.find((o) => o.id === plan.optionId);
  if (!stated) throw new Error(`internal: option ${plan.optionId} missing`);
  // F13: a conditional discount whose condition is unknown or unmet makes the option's amounts unknown.
  const dep = applyDiscountDependency(stated, plan.addOnIds);
  const option = dep.option;
  const addOns = offer.addOns.filter((a) => plan.addOnIds.includes(a.id)).sort((a, b) => cmpStr(a.id, b.id));
  const P = epochSec(plan.purchaseAt);
  const Hreq = epochSec(intent.horizonEnd);
  // The horizon cap is engine policy, not evidence: computed in UTC.
  const capEnd = epochSec(addDuration(plan.purchaseAt, calendarMonths(limits.maxHorizonMonths), 'UTC'));
  const clipped = Hreq > capEnd;
  const gaps: CoverageGap[] = [...offer.unsupported.map((id): CoverageGap => ({ kind: 'unsupported', id })), ...addOnCov.gaps, ...dep.gaps];
  if (clipped) gaps.push({ kind: 'cap', factor: 'horizon_months', limit: limits.maxHorizonMonths, actual: limits.maxHorizonMonths + 1 });
  const id = planId(plan);
  const ctx: SimCtx = {
    offer, intent, zone, limits, plan, planId: id, option, addOns, purchase: P, horizonEnd: clipped ? capEnd : Hreq, horizonClipped: clipped,
    zoneEvidenced: env.zoneEvidenced, zoneGapKind: env.zoneGapKind,
  };
  const en = enumerateWorlds(ctx, env.budget);
  if (addOnCov.open.length > 0) {
    for (const w of en.worlds) {
      const m = new Map(w.openFields.map((o) => [o.field, o.kind]));
      for (const o of addOnCov.open) if (!m.has(o.field)) m.set(o.field, o.kind);
      w.openFields = [...m.entries()].sort((a, b) => cmpStr(a[0], b[0])).map(([field, kind]) => ({ field, kind }));
    }
  }
  gaps.push(...en.gaps);
  const coverageGaps = sortGaps(gaps);
  const allSat = en.worlds.length > 0 && en.worlds.every((w) => CONSTRAINT_IDS.every((c) => w.constraints[c].verdict === 'SAT'));
  return {
    plan, planId: id, root: en.root, worlds: en.worlds,
    coverage: { complete: coverageGaps.length === 0, gaps: coverageGaps },
    witnesses: witnessesFor(en.root, en.worlds, metricBase),
    allSat,
    truncated: isTruncated(en.root),
  };
}

function witnessesFor(root: WorldNode, worlds: EngineWorld[], base: Plan): Witness[] {
  const out: Witness[] = [];
  for (const c of CONSTRAINT_IDS) {
    const viol = worlds.filter((w) => w.constraints[c].verdict === 'VIOL');
    if (viol.length === 0) continue;
    const ranked = viol.map((w) => ({ w, m: worldMetric(w, base) }))
      .sort((a, b) => a.m.edits - b.m.edits || cmpBig(a.m.deltaSec, b.m.deltaSec) || cmpStr(a.w.worldId, b.w.worldId));
    const best = ranked[0];
    if (!best) continue;
    out.push({
      worldId: best.w.worldId,
      constraintId: c,
      definite: definiteViolation(root, c),
      conditions: conditionsOf(best.w, c),
      metric: { edits: best.m.edits, deltaSec: best.m.deltaSec.toString(), worldId: best.w.worldId },
    });
  }
  return out;
}

function conditionsOf(w: EngineWorld, c: ConstraintId): string[] {
  const out: string[] = [`option ${w.plan.optionId}`];
  out.push(w.plan.cancelRequestAt === null ? 'no cancellation requested' : `cancellation requested at ${w.plan.cancelRequestAt}`);
  for (const [k, v] of Object.entries(w.interpretation)) out.push(`${k} read as "${v}"`);
  if (w.processingSec !== null) out.push(`merchant processing delay ${w.processingSec}s`);
  out.push(`${c}: ${w.constraints[c].reason}`);
  return out;
}

/** Verify-query state (STALE/UNAVAILABLE handled by the caller). */
export function verifyState(pe: PlanEval): DecisionState {
  if (pe.witnesses.some((w) => w.definite)) return 'VIOLATION_FOUND';
  if (pe.coverage.complete && pe.allSat) return 'SUPPORTED_IN_MODEL';
  return 'UNRESOLVED';
}

export function missingOf(gaps: readonly CoverageGap[]): string[] {
  const out = new Set<string>();
  for (const g of gaps) {
    if (g.kind === 'missing_field' || g.kind === 'conflict' || g.kind === 'non_exhaustive') out.add(g.field);
    else if (g.kind === 'options_incomplete') out.add('no matching option among inspected choices');
  }
  return [...out].sort(cmpStr);
}
