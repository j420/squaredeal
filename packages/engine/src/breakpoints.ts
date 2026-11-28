/**
 * Breakpoints (F04): exact processing-delay thresholds where a constraint verdict flips, reported
 * only when the verdict sequence over the enumerated atoms is monotone. No global-minimum claim
 * outside the enumerated domain.
 */
import { CONSTRAINT_IDS, epochSec, type Intent, type Verdict, type WorldChoices } from '@sd/domain';
import type { PlanEval } from './aggregate.js';
import type { ValueProbe } from './cashflow.js';
import { MAX_MINOR, type Breakpoint, type EngineWorld, type NonMonotone, type ValueBreakpoint, type ValueNonMonotone } from './types.js';
import { at, choicesKey, cmpBig, cmpStr, sortedChoices } from './util.js';
import type { WorldNode } from './worlds.js';

/** Upper end of the intent quantity domain (IntentSchema: n ≤ 10000). */
const MAX_QUANTITY = 10000;

const RANK: Record<Verdict, number> = { SAT: 0, UNK: 1, VIOL: 2 };

export function delayBreakpoints(pe: PlanEval): { breakpoints: Breakpoint[]; nonMonotone: NonMonotone[] } {
  const breakpoints: Breakpoint[] = [];
  const nonMonotone: NonMonotone[] = [];
  const r = pe.plan.cancelRequestAt === null ? null : epochSec(pe.plan.cancelRequestAt);
  if (r === null) return { breakpoints, nonMonotone };
  const walk = (n: WorldNode, path: Record<string, string>): void => {
    if (n.kind === 'interp') { for (const c of n.children) walk(c.node, { ...path, [n.field]: c.altId }); return; }
    if (n.kind !== 'env') return;
    const leaves: { d: bigint; v: Record<string, Verdict> }[] = [];
    for (const a of n.atoms) {
      if (a.node.kind !== 'leaf') return; // further branching under an atom: no single verdict per atom
      const w = a.node.world;
      leaves.push({ d: a.d, v: Object.fromEntries(CONSTRAINT_IDS.map((c) => [c, w.constraints[c].verdict])) });
    }
    const interpretation: WorldChoices = sortedChoices(path);
    const boundary = new Set(n.boundaryOffsets.map(String));
    for (const c of CONSTRAINT_IDS) {
      const seq = leaves.map((l) => ({ d: l.d, verdict: l.v[c] as Verdict }));
      const ranks = seq.map((x) => RANK[x.verdict]);
      const first = seq[0], last = seq[seq.length - 1];
      if (!first || !last || first.verdict === last.verdict && ranks.every((x) => x === ranks[0])) continue;
      const up = ranks.every((x, i) => i === 0 || x >= (ranks[i - 1] ?? x));
      const down = ranks.every((x, i) => i === 0 || x <= (ranks[i - 1] ?? x));
      if (!up && !down) {
        nonMonotone.push({ planId: pe.planId, interpretation, param: 'processingSec', constraintId: c, sequence: seq.map((x) => ({ value: x.d.toString(), verdict: x.verdict })) });
        continue;
      }
      // Every adjacent pair of differing verdicts is a threshold, labelled with the verdicts of its
      // own neighbouring atoms (SEM-6). A one-tick UNK exactly at a boundary between two definite
      // verdicts is one record with side 'unknown'.
      for (let k = 1; k < seq.length; k++) {
        const u = seq[k - 1], v = seq[k];
        if (!u || !v || u.verdict === v.verdict || v.d - u.d !== 1n) continue; // not adjacent: not exact within the atoms
        const w = seq[k + 1];
        const vb = boundary.has(v.d.toString()), ub = boundary.has(u.d.toString());
        if (v.verdict === 'UNK' && vb && w && w.d - v.d === 1n && w.verdict !== 'UNK' && w.verdict !== u.verdict) {
          breakpoints.push({ planId: pe.planId, interpretation, param: 'processingSec', constraintId: c, threshold: v.d.toString(), at: at(r + v.d), side: 'unknown', below: u.verdict, above: w.verdict });
          k++;
          continue;
        }
        let side: Breakpoint['side'];
        let threshold: bigint;
        if (vb) { side = 'closed'; threshold = v.d; }
        else if (ub) { side = 'open'; threshold = u.d; }
        else { side = 'closed'; threshold = v.d; }
        breakpoints.push({ planId: pe.planId, interpretation, param: 'processingSec', constraintId: c, threshold: threshold.toString(), at: at(r + threshold), side, below: u.verdict, above: v.verdict });
      }
    }
  };
  walk(pe.root, {});
  return { breakpoints, nonMonotone };
}

type Leaf = { world: EngineWorld; probe: ValueProbe };

function leavesOf(n: WorldNode, out: Leaf[]): boolean {
  switch (n.kind) {
    case 'leaf': if (!n.probe) return false; out.push({ world: n.world, probe: n.probe }); return true;
    case 'truncated': return false;
    case 'env': return n.atoms.every((a) => leavesOf(a.node, out));
    case 'interp': return n.children.every((c) => leavesOf(c.node, out));
  }
}

const worst = (vs: Verdict[]): Verdict => vs.reduce<Verdict>((a, v) => (RANK[v] > RANK[a] ? v : a), 'SAT');

/**
 * Budget and quantity breakpoints (F04). The verdict at a value comes from the engine's own
 * constraint evaluator (each world's probe), never a re-implementation. Sampled values are the
 * domain ends and ±1 around every value where a world's verdict can change; between samples the
 * verdict is constant (property-tested against `evaluate`). Same rule as delays: monotone only,
 * exact adjacent flips only, otherwise a nonMonotone record and no breakpoint. A truncated world
 * tree gives no record at all (no claim about worlds that were not enumerated).
 */
export function valueBreakpoints(pe: PlanEval, intent: Intent): { breakpoints: ValueBreakpoint[]; nonMonotone: ValueNonMonotone[] } {
  const breakpoints: ValueBreakpoint[] = [];
  const nonMonotone: ValueNonMonotone[] = [];
  const leaves: Leaf[] = [];
  if (!leavesOf(pe.root, leaves) || leaves.length === 0) return { breakpoints, nonMonotone };
  const groups = new Map<string, Leaf[]>();
  for (const l of leaves) { const k = choicesKey(l.world.interpretation); groups.set(k, [...(groups.get(k) ?? []), l]); }
  const params: { param: ValueBreakpoint['param']; constraintId: ValueBreakpoint['constraintId']; lo: bigint; hi: bigint; cands: (l: Leaf) => bigint[]; at: (l: Leaf, v: bigint) => Verdict; currency: ValueBreakpoint['currency'] }[] = [];
  if (intent.maxTotal !== undefined) {
    params.push({ param: 'maxTotal', constraintId: 'max_total', lo: 0n, hi: MAX_MINOR, currency: intent.currency, cands: (l) => l.probe.maxTotalCandidates, at: (l, v) => l.probe.maxTotal(v) });
  }
  if (intent.quantity !== undefined) {
    params.push({ param: 'quantity', constraintId: 'quantity', lo: 0n, hi: BigInt(MAX_QUANTITY), currency: null, cands: (l) => l.probe.quantityCandidates.map(BigInt), at: (l, v) => l.probe.quantity(Number(v)) });
  }
  for (const k of [...groups.keys()].sort(cmpStr)) {
    const g = groups.get(k) ?? [];
    const interpretation = sortedChoices(g[0]?.world.interpretation ?? {});
    for (const p of params) {
      const pts = new Set<bigint>([p.lo, p.hi]);
      for (const l of g) for (const c of p.cands(l)) for (const x of [c - 1n, c, c + 1n]) if (x >= p.lo && x <= p.hi) pts.add(x);
      const seq = [...pts].sort(cmpBig).map((v) => ({ v, verdict: worst(g.map((l) => p.at(l, v))) }));
      const ranks = seq.map((x) => RANK[x.verdict]);
      if (ranks.every((r) => r === ranks[0])) continue;
      const up = ranks.every((x, i) => i === 0 || x >= (ranks[i - 1] ?? x));
      const down = ranks.every((x, i) => i === 0 || x <= (ranks[i - 1] ?? x));
      if (!up && !down) {
        nonMonotone.push({ planId: pe.planId, interpretation, param: p.param, constraintId: p.constraintId, sequence: seq.map((x) => ({ value: x.v.toString(), verdict: x.verdict })) });
        continue;
      }
      for (let i = 1; i < seq.length; i++) {
        const u = seq[i - 1], w = seq[i];
        if (!u || !w || u.verdict === w.verdict || w.v - u.v !== 1n) continue;
        breakpoints.push({ planId: pe.planId, interpretation, param: p.param, constraintId: p.constraintId, threshold: w.v.toString(), currency: p.currency, below: u.verdict, above: w.verdict });
      }
    }
  }
  return { breakpoints, nonMonotone };
}
