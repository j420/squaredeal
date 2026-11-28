/**
 * Minimum Clarification Engine (F06, REVIEW §3.9). Fields are ranked lexicographically by
 * (gating, decisive answers, same-currency spread reduction, worlds resolved, field id). Questions
 * are fixed templates per field kind; no model, no probabilities.
 */
import { minorOf, type Clarification, type DecisionState, type Fact, type Offer } from '@sd/domain';
import { fieldDescriptors, fieldKind } from './fields.js';
import type { EngineWorld } from './types.js';
import { cmpBig, cmpStr } from './util.js';
import type { Budget } from './worlds.js';

export const QUESTION_TEMPLATES: Readonly<Record<string, string>> = {
  effectiveOn: 'Does cancellation take effect when you submit the request, or only when the merchant completes it?',
  processing: 'What is the longest time the merchant says a cancellation request can take to process?',
  cutoff: 'By what exact time must cancellation be effective to avoid the next charge?',
  inclusivity: 'Is cancelling at exactly the cutoff time early enough, or must it be strictly before?',
  accessEnd: 'After cancelling, does access end immediately, when cancellation completes, or at the end of the current paid or trial period?',
  quantity: 'How many units (for example boxes or deliveries) does this option include?',
  dueNow: 'What amount is charged today?',
  fixedCharges: 'Are there mandatory follow-on charges, and how much and when?',
  recurring: 'Does this option renew automatically, and if so at what price and how often?',
  extraFees: 'Are shipping, taxes or other mandatory fees included in the shown price, and if not how much are they?',
  minimumTermPeriods: 'Is there a minimum term, and how many billing periods does it last?',
  exitFee: 'Is there a fee for cancelling during the minimum term, and how is it calculated?',
  amount: 'What is the price of this add-on?',
  optional: 'Can this add-on be removed without affecting the rest of the order?',
};

const DECISIVE: ReadonlySet<DecisionState> = new Set(['SUPPORTED_IN_MODEL', 'VIOLATION_FOUND', 'NO_SUPPORTED_PLAN']);

/** Max over plans of the same-currency total spread within the plan; null if any total unknown. */
export function spreadOf(worlds: readonly EngineWorld[]): bigint | null {
  const byPlan = new Map<string, EngineWorld[]>();
  for (const w of worlds) byPlan.set(w.planId, [...(byPlan.get(w.planId) ?? []), w]);
  let spread = 0n;
  for (const ws of byPlan.values()) {
    const ts = ws.map((w) => w.total);
    if (ts.some((t) => t === null)) return null;
    const cur = new Set(ts.map((t) => t?.currency));
    if (cur.size > 1) return null;
    const ms = ts.map((t) => (t ? minorOf(t) : 0n)).sort(cmpBig);
    const d = (ms[ms.length - 1] ?? 0n) - (ms[0] ?? 0n);
    if (d > spread) spread = d;
  }
  return spread;
}

export type Rerun = (offer: Offer) => { state: DecisionState; worlds: EngineWorld[] };

/**
 * Rank candidate fields. Every what-if re-run draws on the decision's single step `budget` (SEM-5):
 * ranking stops before a re-run once the budget is spent, and a field whose re-runs exhausted it is
 * dropped (its answers were not fully evaluated); `truncated` then reports the partial ranking.
 */
export function rankClarifications(offer: Offer, worlds: readonly EngineWorld[], rerun: Rerun, budget: Budget): { clarifications: Clarification[]; truncated: boolean } {
  const consulted = new Map<string, number>();
  for (const w of worlds) for (const o of w.openFields) consulted.set(o.field, (consulted.get(o.field) ?? 0) + 1);
  if (consulted.size === 0) return { clarifications: [], truncated: false };
  let truncated = false;
  const gatingSet = new Set<string>();
  for (const w of worlds) {
    for (const u of w.totalUnknowns) gatingSet.add(u);
    for (const c of Object.values(w.constraints)) if (c.verdict === 'UNK') for (const d of c.dependsOnUnknown) gatingSet.add(d);
    if (Object.values(w.constraints).some((c) => c.verdict === 'VIOL')) for (const k of Object.keys(w.interpretation)) gatingSet.add(k);
  }
  // Headline relevance (judge walkthrough): how many of the user's checks an unknown field blocks. A
  // missing renewal price blocks the budget AND the renewal check; missing fees only the budget.
  // Internal sort key only (the Clarification contract is unchanged).
  const blocked = new Map<string, Set<string>>();
  const block = (f: string, c: string): void => { blocked.set(f, (blocked.get(f) ?? new Set()).add(c)); };
  for (const w of worlds) {
    for (const u of w.totalUnknowns) block(u, 'max_total');
    for (const [cid, c] of Object.entries(w.constraints)) if (c.verdict === 'UNK') for (const dep of c.dependsOnUnknown) block(dep, cid);
  }
  const current = spreadOf(worlds);
  const descs = new Map(fieldDescriptors(offer).map((d) => [d.id, d]));
  const out: (Clarification & { spread: bigint | null; blocks: number })[] = [];
  for (const field of [...consulted.keys()].sort(cmpStr)) {
    const d = descs.get(field);
    if (!d) continue;
    if (truncated) break;
    const answers: Fact<unknown>[] = d.fact.kind === 'alternatives'
      ? d.fact.candidates.map((c) => ({ kind: 'observed', value: c.value, refs: c.refs }))
      : (d.domain ?? []).map((v) => ({ kind: 'observed', value: v, refs: [] }));
    let decisive = 0;
    let residual: bigint | null = answers.length > 0 ? 0n : null;
    for (const a of answers) {
      if (budget.steps >= budget.maxSteps) { truncated = true; break; }
      const res = rerun(d.replace(offer, a));
      if (budget.steps >= budget.maxSteps) { truncated = true; break; }
      if (DECISIVE.has(res.state)) decisive++;
      const s = spreadOf(res.worlds);
      residual = residual === null || s === null ? null : s > residual ? s : residual;
    }
    if (truncated) break;
    const spread = current !== null && residual !== null ? current - residual : null;
    out.push({
      field,
      question: QUESTION_TEMPLATES[fieldKind(field)] ?? 'Please provide evidence for this term.',
      keys: { gating: gatingSet.has(field), decisiveAnswers: decisive, spreadMinor: spread === null ? null : spread.toString(), worldsResolved: consulted.get(field) ?? 0 },
      spread,
      blocks: blocked.get(field)?.size ?? 0,
    });
  }
  const mainKey = (a: (typeof out)[number], b: (typeof out)[number]): number =>
    Number(b.keys.gating) - Number(a.keys.gating)
    || b.keys.decisiveAnswers - a.keys.decisiveAnswers
    || (a.spread === null ? (b.spread === null ? 0 : 1) : b.spread === null ? -1 : cmpBig(b.spread, a.spread))
    || b.keys.worldsResolved - a.keys.worldsResolved;
  // Main's (F06) order, unchanged: rank keys, then field name.
  out.sort((a, b) => mainKey(a, b) || cmpStr(a.field, b.field));
  // WP3 tie-break, ONLY among option price fields tied on every rank key (e.g. renewal vs fees): within
  // such a tie group, the option fields keep the positions they hold and are reordered by how many of the
  // user's checks they block. Every non-option field keeps main's exact position.
  for (let g = 0; g < out.length;) {
    let e = g + 1;
    while (e < out.length && mainKey(out[g] as (typeof out)[number], out[e] as (typeof out)[number]) === 0) e++;
    const pos = [...Array(e - g).keys()].map((k) => g + k).filter((k) => (out[k] as (typeof out)[number]).field.startsWith('option:'));
    const opts = pos.map((k) => out[k] as (typeof out)[number]).sort((a, b) => b.blocks - a.blocks || cmpStr(a.field, b.field));
    pos.forEach((k, n) => { out[k] = opts[n] as (typeof out)[number]; });
    g = e;
  }
  return { clarifications: out.map((c): Clarification => ({ field: c.field, question: c.question, keys: c.keys })), truncated };
}
