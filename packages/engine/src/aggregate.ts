/** Per-plan evaluation, coverage, witnesses and decision aggregation (REVIEW §3.7–3.8). */
import {
  CONSTRAINT_IDS, addDuration, calendarMonths, epochSec,
  type ConstraintId, type Coverage, type CoverageGap, type DecisionState, type Intent, type Offer, type Plan, type Witness,
} from '@sd/domain';
import type { SimCtx } from './cashflow.js';
import type { EngineWorld, Limits } from './types.js';
import { bigAbs, cmpBig, cmpStr, planId, sortGaps } from './util.js';
import { definiteViolation, enumerateWorlds, isTruncated, type Budget, type WorldNode } from './worlds.js';

export type Env = { offer: Offer; intent: Intent; zone: string; limits: Limits; budget: Budget };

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

export function evalPlan(env: Env, plan: Plan, metricBase: Plan): PlanEval {
  const { offer, intent, zone, limits } = env;
  const option = offer.options.find((o) => o.id === plan.optionId);
  if (!option) throw new Error(`internal: option ${plan.optionId} missing`);
  const addOns = offer.addOns.filter((a) => plan.addOnIds.includes(a.id)).sort((a, b) => cmpStr(a.id, b.id));
  const P = epochSec(plan.purchaseAt);
  const Hreq = epochSec(intent.horizonEnd);
  const capEnd = epochSec(addDuration(plan.purchaseAt, calendarMonths(limits.maxHorizonMonths), zone));
  const clipped = Hreq > capEnd;
  const gaps: CoverageGap[] = offer.unsupported.map((id) => ({ kind: 'unsupported', id }));
  if (clipped) gaps.push({ kind: 'cap', factor: 'horizon_months', limit: limits.maxHorizonMonths, actual: limits.maxHorizonMonths + 1 });
  const id = planId(plan);
  const ctx: SimCtx = { offer, intent, zone, limits, plan, planId: id, option, addOns, purchase: P, horizonEnd: clipped ? capEnd : Hreq, horizonClipped: clipped };
  const en = enumerateWorlds(ctx, env.budget);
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
