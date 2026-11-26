/**
 * Financial uncertainty mapping (F05): group world totals by cause (interpretation choices). A range
 * is reported only for complete bounded groups; never a sum of maxima, never an unbounded maximum.
 */
import { isDeterminate, minorOf, type CoverageGap, type EvidenceRef, type Money, type Offer, type WorldChoices } from '@sd/domain';
import type { PlanEval } from './aggregate.js';
import { DST_FIELD, MONTH_END_FIELD, ZONE_FIELD } from './cashflow.js';
import { fieldDescriptors } from './fields.js';
import type { EngineWorld, Uncertainty, UncertaintyGroup, UncertaintyOutcome } from './types.js';
import { choicesKey, cmpBig, cmpMoneyNullable, cmpStr, uniqSorted } from './util.js';

/**
 * Whether a field is a reading a world total can rest on without the total being null: an
 * unevidenced calendar interpretation (zone, DST, month-end `constrain`), an add-on whose
 * optionality is not determinate (a determinately mandatory add-on shown unselected is a page
 * conflict, but it is charged in every world, so totals do not rest on it), or an
 * overlapping-charge / $0-line billing ambiguity.
 */
export function isSummaryDependence(field: string, offer: Offer): boolean {
  if (field === ZONE_FIELD || field === DST_FIELD || field === MONTH_END_FIELD) return true;
  if (/^option:[^.]+\.(fixedCharges|recurring)\.(first|overlap)$/.test(field) || /^addon:[^.]+\.appliesTo$/.test(field)) return true;
  const m = /^addon:([^.]+)\.optional$/.exec(field);
  if (!m) return false;
  const a = offer.addOns.find((x) => x.id === m[1]);
  return a === undefined || !isDeterminate(a.optional);
}

/**
 * Fields a money summary over these worlds would silently rest on (F1/F2/F5 final hunt). A summary
 * (projection, minimum, F05 range) may only be a number when this is empty: each world total is
 * computed under one reading of these fields, so the enumerated worlds are not every possible world.
 */
export function summaryDependence(offer: Offer, worlds: readonly EngineWorld[], gaps: readonly CoverageGap[]): string[] {
  const out: string[] = [];
  for (const w of worlds) for (const o of w.openFields) if (isSummaryDependence(o.field, offer)) out.push(o.field);
  for (const g of gaps) if ((g.kind === 'missing_field' || g.kind === 'conflict') && isSummaryDependence(g.field, offer)) out.push(g.field);
  return uniqSorted(out);
}

function rangeOf(totals: (Money | null)[]): { min: Money; max: Money } | null {
  if (totals.length === 0 || totals.some((t) => t === null)) return null;
  const ts = totals as Money[];
  const cur = new Set(ts.map((t) => t.currency));
  if (cur.size !== 1) return null;
  const sorted = [...ts].sort((a, b) => cmpBig(minorOf(a), minorOf(b)));
  const min = sorted[0], max = sorted[sorted.length - 1];
  return min && max ? { min, max } : null;
}

/**
 * Evidence refs of the wording-sourced alternatives a cause selects (F05 "with source"). Only
 * wording alternatives count: a hypothesis reading is not merchant evidence even if it carries a
 * quote, and engine readings (zone, DST, month-end, overlap) and the unlisted remainder have none.
 * Deduplicated and sorted by JSON key [evidenceId, quote, start, end], so output is independent of
 * evidence order.
 */
export function causeRefs(cause: WorldChoices, offer: Offer): EvidenceRef[] {
  const facts = new Map(fieldDescriptors(offer).map((d) => [d.id, d.fact]));
  const seen = new Map<string, EvidenceRef>();
  for (const [field, altId] of Object.entries(cause)) {
    const f = facts.get(field);
    if (!f || f.kind !== 'alternatives') continue;
    const c = f.candidates.find((x) => x.altId === altId);
    if (c?.source !== 'wording') continue;
    for (const r of c?.refs ?? []) seen.set(JSON.stringify([r.evidenceId, r.quote, r.start ?? null, r.end ?? null]), r);
  }
  return [...seen.entries()].sort((a, b) => cmpStr(a[0], b[0])).map(([, r]) => r);
}

export function uncertaintyOf(pe: PlanEval, offer: Offer): Uncertainty {
  const nonExhaustive = new Set(pe.coverage.gaps.flatMap((g) => (g.kind === 'non_exhaustive' ? [g.field] : [])));
  // Caps and unsupported constructs mean the declared space is not exhausted: no ranges (SEM-3).
  const capped = pe.coverage.gaps.some((g) => g.kind === 'cap' || g.kind === 'unsupported');
  // Totals resting on an unevidenced calendar reading or unknown add-on optionality are one reading
  // of many, not the whole space: no range (F1/F2/F5 final hunt).
  const dependent = summaryDependence(offer, pe.worlds, pe.coverage.gaps);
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
    const exhaustiveGroup = !Object.keys(w0.interpretation).some((f) => nonExhaustive.has(f)) && !capped && !pe.truncated && dependent.length === 0;
    const range = exhaustiveGroup ? rangeOf(ws.map((w) => w.total)) : null;
    groups.push({
      planId: pe.planId,
      cause: w0.interpretation,
      interpretationEvidenced: w0.interpretationEvidenced,
      outcomes,
      range,
      refs: causeRefs(w0.interpretation, offer),
      note: range ? 'range over all enumerated worlds for this reading (bounded, complete)'
        : outcomes.some((o) => o.total === null) ? 'some outcomes are unknown; no numeric maximum is shown'
          : dependent.length > 0 ? `totals rest on unevidenced readings (${dependent.join(', ')}); no range is shown`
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
