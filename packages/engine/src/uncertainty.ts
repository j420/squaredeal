/**
 * Financial uncertainty mapping (F05): group world totals by cause (interpretation choices). A range
 * is reported only for complete bounded groups; never a sum of maxima, never an unbounded maximum.
 */
import { minorOf, type Money } from '@sd/domain';
import type { PlanEval } from './aggregate.js';
import type { Uncertainty, UncertaintyGroup, UncertaintyOutcome } from './types.js';
import { choicesKey, cmpBig, cmpMoneyNullable, cmpStr } from './util.js';

function rangeOf(totals: (Money | null)[]): { min: Money; max: Money } | null {
  if (totals.length === 0 || totals.some((t) => t === null)) return null;
  const ts = totals as Money[];
  const cur = new Set(ts.map((t) => t.currency));
  if (cur.size !== 1) return null;
  const sorted = [...ts].sort((a, b) => cmpBig(minorOf(a), minorOf(b)));
  const min = sorted[0], max = sorted[sorted.length - 1];
  return min && max ? { min, max } : null;
}

export function uncertaintyOf(pe: PlanEval): Uncertainty {
  const nonExhaustive = new Set(pe.coverage.gaps.flatMap((g) => (g.kind === 'non_exhaustive' ? [g.field] : [])));
  // Caps and unsupported constructs mean the declared space is not exhausted: no ranges (SEM-3).
  const capped = pe.coverage.gaps.some((g) => g.kind === 'cap' || g.kind === 'unsupported');
  const byCause = new Map<string, typeof pe.worlds>();
  for (const w of pe.worlds) {
    const k = choicesKey(w.interpretation);
    byCause.set(k, [...(byCause.get(k) ?? []), w]);
  }
  const groups: UncertaintyGroup[] = [];
  for (const k of [...byCause.keys()].sort(cmpStr)) {
    const ws = byCause.get(k) ?? [];
    const w0 = ws[0];
    if (!w0) continue;
    const byTotal = new Map<string, UncertaintyOutcome>();
    for (const w of ws) {
      const tk = w.total === null ? 'null' : `${w.total.currency}:${w.total.minor}`;
      const o = byTotal.get(tk) ?? { total: w.total, worldIds: [], processingSec: [] };
      o.worldIds.push(w.worldId);
      if (w.processingSec !== null) o.processingSec.push(w.processingSec);
      byTotal.set(tk, o);
    }
    const outcomes = [...byTotal.values()].sort((a, b) => cmpMoneyNullable(a.total, b.total));
    for (const o of outcomes) { o.worldIds.sort(cmpStr); o.processingSec.sort((a, b) => cmpBig(BigInt(a), BigInt(b))); }
    const exhaustiveGroup = !Object.keys(w0.interpretation).some((f) => nonExhaustive.has(f)) && !capped && !pe.truncated;
    const range = exhaustiveGroup ? rangeOf(ws.map((w) => w.total)) : null;
    groups.push({
      planId: pe.planId,
      cause: w0.interpretation,
      interpretationEvidenced: w0.interpretationEvidenced,
      outcomes,
      range,
      note: range ? 'range over all enumerated worlds for this reading (bounded, complete)'
        : outcomes.some((o) => o.total === null) ? 'some outcomes are unknown; no numeric maximum is shown'
          : 'conditional examples only; the space is not exhaustively covered',
    });
  }
  const all = groups.every((g) => g.range !== null);
  const overallRange = all && groups.length > 0 ? rangeOf(pe.worlds.map((w) => w.total)) : null;
  return {
    groups,
    overallRange,
    note: overallRange ? 'min/max over all enumerated worlds (not a sum of maxima)' : 'no overall range: at least one group is unknown, incomplete or unbounded',
  };
}
