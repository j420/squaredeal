/**
 * Breakpoints (F04): exact processing-delay thresholds where a constraint verdict flips, reported
 * only when the verdict sequence over the enumerated atoms is monotone. No global-minimum claim
 * outside the enumerated domain.
 */
import { CONSTRAINT_IDS, epochSec, type Verdict, type WorldChoices } from '@sd/domain';
import type { PlanEval } from './aggregate.js';
import type { Breakpoint, NonMonotone } from './types.js';
import { at, sortedChoices } from './util.js';
import type { WorldNode } from './worlds.js';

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
