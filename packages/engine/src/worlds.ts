/** Lazy world enumeration for one plan: interpretation × processing-delay atoms, with caps. */
import type { ConstraintId, CoverageGap } from '@sd/domain';
import { NeedAlt, NeedDelay, UNLISTED, simulate, type SimCtx, type ValueProbe } from './cashflow.js';
import type { EngineWorld } from './types.js';
import { cmpStr } from './util.js';

export type WorldNode =
  | { kind: 'leaf'; world: EngineWorld; probe?: ValueProbe }
  | { kind: 'interp'; field: string; exhaustive: boolean; children: { altId: string; source: 'wording' | 'hypothesis'; node: WorldNode }[] }
  | { kind: 'env'; atoms: { d: bigint; node: WorldNode }[]; boundaryOffsets: bigint[] }
  | { kind: 'truncated' };

export type Budget = { steps: number; readonly maxSteps: number };

export type Enumeration = { root: WorldNode; worlds: EngineWorld[]; gaps: CoverageGap[] };

export function enumerateWorlds(ctx: SimCtx, budget: Budget): Enumeration {
  const worlds: EngineWorld[] = [];
  const gaps: CoverageGap[] = [];
  let worldCap = false;
  let stepCap = false;
  const explore = (choices: Record<string, string>, sources: Record<string, 'wording' | 'hypothesis'>, delay: bigint | undefined): WorldNode => {
    if (worlds.length >= ctx.limits.maxWorldsPerPlan) { worldCap = true; return { kind: 'truncated' }; }
    if (budget.steps >= budget.maxSteps) { stepCap = true; return { kind: 'truncated' }; }
    budget.steps++;
    try {
      const res = simulate(ctx, choices, sources, delay);
      budget.steps += res.steps;
      if (budget.steps > budget.maxSteps) stepCap = true;
      worlds.push(res.world);
      gaps.push(...res.gaps);
      return { kind: 'leaf', world: res.world, probe: res.probe };
    } catch (x) {
      if (x instanceof NeedAlt) {
        const cands = [...x.candidates].sort((a, b) => cmpStr(a.altId, b.altId));
        if (!x.exhaustive) cands.push({ altId: UNLISTED, source: 'hypothesis' });
        return {
          kind: 'interp', field: x.field, exhaustive: x.exhaustive,
          children: cands.map((c) => ({ altId: c.altId, source: c.source, node: explore({ ...choices, [x.field]: c.altId }, { ...sources, [x.field]: c.source }, delay) })),
        };
      }
      if (x instanceof NeedDelay) {
        return { kind: 'env', boundaryOffsets: x.boundaryOffsets, atoms: x.atoms.map((d) => ({ d, node: explore(choices, sources, d) })) };
      }
      throw x;
    }
  };
  const root = explore({}, {}, undefined);
  if (worldCap) gaps.push({ kind: 'cap', factor: 'worlds_per_option', limit: ctx.limits.maxWorldsPerPlan, actual: ctx.limits.maxWorldsPerPlan + 1 });
  if (stepCap) gaps.push({ kind: 'cap', factor: 'steps', limit: budget.maxSteps, actual: budget.steps });
  return { root, worlds, gaps };
}

/**
 * Definite violation (REVIEW §3.7): the VIOL verdict rests on no mitigating unknown (guaranteed by
 * the constraint evaluator), and the violation survives every reading of every interpretation
 * branch on the way, including the unlisted remainder of a non-exhaustive branch. Merchant-
 * controlled delay needs one violating value.
 */
/**
 * `leaf` optionally narrows which leaf violations count (F03 re-reads the renewal verdict); it is
 * applied on top of the engine's own leaf rule, never instead of it.
 */
export function definiteViolation(n: WorldNode, c: ConstraintId, leaf?: (w: EngineWorld) => boolean): boolean {
  switch (n.kind) {
    // A VIOL that still names unknowns (e.g. an unevidenced calendar interpretation) is not definite.
    case 'leaf': { const r = n.world.constraints[c]; return r.verdict === 'VIOL' && r.dependsOnUnknown.length === 0 && (leaf === undefined || leaf(n.world)); }
    case 'env': return n.atoms.some((a) => definiteViolation(a.node, c, leaf));
    // Non-exhaustive branches (including every set with a model hypothesis, SEM-2) carry an extra
    // UNLISTED child (field treated as unknown), so every reading — listed or not — must violate:
    // a definite violation never rests on a hypothesis.
    case 'interp': return n.children.length > 0 && n.children.every((ch) => definiteViolation(ch.node, c, leaf));
    case 'truncated': return false;
  }
}

export function isTruncated(n: WorldNode): boolean {
  switch (n.kind) {
    case 'leaf': return false;
    case 'truncated': return true;
    case 'env': return n.atoms.some((a) => isTruncated(a.node));
    case 'interp': return n.children.some((c) => isTruncated(c.node));
  }
}
