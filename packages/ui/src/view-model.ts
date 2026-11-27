/**
 * Pure mapping from engine outputs to display models. No AI, no IO, no clock: every sentence is a
 * fixed template filled from typed engine/offer/intent data. Unknown amounts render as "unknown"
 * (never $0); raw enum names, field ids and engine reason strings are never surfaced.
 */
import {
  epochSec, instantFromEpochSec, isDeterminate, isHiddenNextToCited, isUnreadContent, refsOf,
  type ConstraintId, type DecisionState, type Evidence, type EvidenceRef, type Fact, type Instant, type Intent, type Money, type Offer,
  type OfferOption, type Plan, type TimeRef,
} from '@sd/domain';
import {
  fieldDescriptors,
  type Breakpoint, type EngineDecision, type EngineWorld, type ExpectationCheck, type PlanCandidate, type TrueTotal, type UncertaintyGroup,
} from '@sd/engine';
import {
  CONSTRAINT_LABELS, DISCLAIMER, STATE_COPY, fieldLabel as copyFieldLabel, readingPhrase,
  type StateCopy,
} from './copy.js';
import { fmtInstantUTC, fmtMoney, fmtOffset, fmtPeriod, fmtSeconds } from './format.js';

// ── small helpers ─────────────────────────────────────────────────────────────────────────────

/** Engine pseudo-fields with a specific plain label (F31 currency mix, F13 discount dependency). */
export const CURRENCY_MIX_LABEL = 'prices in more than one currency (nothing is converted, so they are not added up)';
const DISCOUNT_DEPENDENCY_LABEL = 'whether the price depends on a discount or another choice';

/** copy.ts `fieldLabel`, with the engine pseudo-fields that would otherwise read "a term on the page". */
function fieldLabel(field: string, offer?: Offer): string {
  if (field === 'currency_mix') return CURRENCY_MIX_LABEL;
  if (field.endsWith('.discountDependency')) {
    const base = DISCOUNT_DEPENDENCY_LABEL;
    const id = /^option:([^.]+)\./.exec(field)?.[1];
    const o = offer && offer.options.length > 1 ? offer.options.find((x) => x.id === id) : undefined;
    return o ? `${base} (${o.label})` : base;
  }
  return copyFieldLabel(field, offer);
}

export type Pill = StateCopy & { state: DecisionState };
export const pillFor = (state: DecisionState): Pill => ({ state, ...STATE_COPY[state] });

const fieldKindOf = (field: string): string => {
  const i = field.lastIndexOf('.');
  return i < 0 ? field : field.slice(i + 1);
};
const choicesKey = (c: Readonly<Record<string, string>>): string =>
  Object.keys(c).sort().map((k) => `${k}=${c[k] ?? ''}`).join(';');
const uniq = <T>(xs: Iterable<T>): T[] => [...new Set(xs)];
const capitalise = (s: string): string => (s.length === 0 ? s : s[0]?.toUpperCase() + s.slice(1));
const joinAnd = (xs: string[]): string =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1] ?? ''}`;
const cmpMinor = (a: Money | null, b: Money | null): number => {
  // unknown sorts as "worst" (first in descending order)
  if (a === null) return b === null ? 0 : -1;
  if (b === null) return 1;
  const d = BigInt(b.minor) - BigInt(a.minor);
  return d > 0n ? 1 : d < 0n ? -1 : 0;
};

export function fmtTimeRef(t: TimeRef): string {
  return t.kind === 'absolute' ? fmtInstantUTC(t.at) : fmtOffset(t.offset);
}

/** ADR-0010: an unknown caused by possibly-hidden text on the page is not "not stated". */
export const HIDDEN_NEXT_TO_CITED_COPY = 'Can’t rely on this: text that may be hidden is on this page.';
/** ADR-0010 v3.1: the same, caused by a coverage gap (page text the capture could not read). */
export const UNREAD_CONTENT_COPY = 'Can’t rely on this: some text on this page couldn’t be read.';
/** Why the page-level downgrade happened, as a clause: hidden text or unread text. */
export const pageWhy = (f: Fact<unknown> | undefined): string => (isUnreadContent(f) ? 'some text on this page couldn’t be read' : 'text that may be hidden is on this page');
const factOf = (field: string, offer?: Offer): Fact<unknown> | undefined => (offer ? fieldDescriptors(offer).find((x) => x.id === field)?.fact : undefined);
/** The first of these fields that is unknown only because of the page-level rule (hidden or unread text). */
const firstHidden = (fields: Iterable<string>, offer?: Offer): Fact<unknown> | undefined => [...fields].map((f) => factOf(f, offer)).find((f) => isHiddenNextToCited(f));
const anyHidden = (fields: Iterable<string>, offer?: Offer): boolean => firstHidden(fields, offer) !== undefined;
export const HIDDEN_DEPENDS_HEADLINE = 'Depends on something we can’t rely on: text that may be hidden is on this page';
export const UNREAD_DEPENDS_HEADLINE = 'Depends on something we can’t rely on: some text on this page couldn’t be read';
const dependsHeadline = (fields: Iterable<string>, offer?: Offer): string => (isUnreadContent(firstHidden(fields, offer)) ? UNREAD_DEPENDS_HEADLINE : HIDDEN_DEPENDS_HEADLINE);

/** Plain label for a reading (interpretation choice) of an ambiguous field, using the offer's alternatives. */
export function readingText(field: string, altId: string, offer?: Offer): string {
  const label = fieldLabel(field, offer);
  if (altId === '~unlisted') return `${label} works in a way the page doesn’t list`;
  const d = offer ? fieldDescriptors(offer).find((x) => x.id === field) : undefined;
  const cand = d?.fact.kind === 'alternatives' ? d.fact.candidates.find((c) => c.altId === altId) : undefined;
  const value: unknown = cand ? cand.value : altId;
  return readingPhrase(fieldKindOf(field), value) ?? `${label} is read as “${String(value)}”`;
}

function causeText(cause: Readonly<Record<string, string>>, offer?: Offer): string | null {
  const keys = Object.keys(cause).sort();
  if (keys.length === 0) return null;
  return joinAnd(keys.map((k) => readingText(k, cause[k] ?? '', offer)));
}

function optionOf(offer: Offer | undefined, optionId: string): OfferOption | undefined {
  return offer?.options.find((o) => o.id === optionId);
}
/**
 * Plain topic for a quote cited by a modeled cashflow (judge walkthrough: never "recurring charge 1"
 * or another engine label/index). Keyed by the cashflow id's last segment; unknown kinds get a
 * generic phrase rather than a raw label.
 */
export function cashflowTopic(cashflowId: string, offer?: Offer): string {
  const tail = cashflowId.slice(cashflowId.lastIndexOf('/') + 1);
  if (tail === 'due_now') return 'today’s charge';
  if (tail.startsWith('recurring')) return 'the renewal charge';
  if (tail.startsWith('fixed#')) return 'the mandatory follow-on charges';
  if (tail === 'extra_fees') return 'shipping, tax and other fees';
  if (tail === 'exit_fee') return 'the early-exit fee';
  const add = /^addon:([^@]+)@/.exec(tail);
  if (add) { const a = offer?.addOns.find((x) => x.id === add[1]); return a ? `the add-on price (${a.label})` : 'the add-on price'; }
  return 'a charge on the page';
}

const optionLabel = (offer: Offer | undefined, optionId: string): string => optionOf(offer, optionId)?.label ?? 'the selected option';

const hasRenewal = (w: EngineWorld): boolean => w.cashflows.some((c) => c.id.includes('/recurring#'));

// ── evidence ──────────────────────────────────────────────────────────────────────────────────

export type QuoteRef = EvidenceRef & { field: string | null; fieldLabel: string | null };

/** Exact evidence refs carried by the offer's facts for the given fields (never invented). */
export function quotesForFields(offer: Offer, fields: Iterable<string>): QuoteRef[] {
  const want = new Set(fields);
  const out: QuoteRef[] = [];
  for (const d of fieldDescriptors(offer)) {
    if (!want.has(d.id)) continue;
    for (const r of refsOf(d.fact)) out.push({ ...r, field: d.id, fieldLabel: fieldLabel(d.id, offer) });
  }
  return dedupeQuotes(out);
}

function dedupeQuotes(xs: QuoteRef[]): QuoteRef[] {
  const seen = new Set<string>();
  return xs.filter((q) => {
    const k = `${q.evidenceId}\u0000${q.quote}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ── decision view (hero / crash test) ─────────────────────────────────────────────────────────

export type ScenarioLine = {
  key: string;
  /** "If … and processing takes 24 h or longer: modeled total $119.88, including a renewal charge." */
  sentence: string;
  total: Money | null;
  /** Some modeled case in this line violates a requirement. */
  adverse: boolean;
  /**
   * conflict: a definite violation (engine witness marked definite); may_conflict: a violation that
   * rests on an unresolved reading or unknown; unknown: no violation but some verdict or total is
   * unknown; ok: every requirement holds and the total is known in every case of this line.
   */
  status: LineStatus;
};
export type LineStatus = 'conflict' | 'may_conflict' | 'unknown' | 'ok';
const STATUS_RANK: Record<LineStatus, number> = { conflict: 0, may_conflict: 1, unknown: 2, ok: 3 };

export type OutcomeGroupView = {
  key: string;
  /** "If cancelling only counts once …" or "As the page reads". */
  cause: string;
  lines: ScenarioLine[];
  /** "$0.00 to $119.88" — only when the engine reports a bounded, complete range. */
  range: string | null;
  note: string;
  /**
   * F05: the page text this reading comes from (the engine's per-group refs, exactly as cited).
   * Empty when the reading is not quoted from the page; no source is then claimed.
   */
  quotes: QuoteRef[];
};

export type Chip = { key: string; text: string };

export type LatestRequest = {
  /** Earliest checked request time of the robust window that ends at `at`. */
  from: Instant | null;
  at: Instant | null;
  /** False when a size limit cut the plan search short: `at` is then only a lower bound. */
  searchComplete: boolean;
  firstFailingAfter: Instant | null;
  worstTotal: Money | null;
  text: string;
};

export type DecisionView = {
  state: DecisionState;
  pill: Pill;
  headline: string;
  /** Hero conditional sentence built from the actual outcome groups and breakpoint (empty if none). */
  conditional: string[];
  /** Same lines as `conditional`, with whether each modeled case conflicts with a requirement. */
  conditionalLines: ScenarioLine[];
  groups: OutcomeGroupView[];
  overallRange: string | null;
  breakpoint: string | null;
  latestRequest: LatestRequest | null;
  conflicts: string[];
  possibleConflicts: string[];
  chips: Chip[];
  unknowns: string[];
  coverageNote: string;
  quotes: QuoteRef[];
  modelNotes: string[];
  disclaimer: string;
  /**
   * F06/F15: some evidence this result rests on is the user's own note (sourceKind 'user_report'),
   * not the merchant's page. The engine state is unchanged; only the wording is neutralised.
   */
  basedOnUserReport: boolean;
};

export type DecisionViewInput = {
  decision: EngineDecision;
  offer?: Offer;
  intent?: Intent;
  /** Optional plan query (planExits) for the same offer/intent: supplies the latest workable request time. */
  exitPlan?: EngineDecision | null;
  /** Evidence registry, used only to tell which cited evidence is the user's own note. */
  registry?: ReadonlyMap<string, Evidence> | undefined;
};

export const USER_REPORT_CHIP = 'Based on your note, not the merchant’s page';
export const USER_REPORT_MATCH_WORD = 'Matches what you told us';
const USER_REPORT_MATCH_HEADLINE = 'Matches what you told us — within what we could check';

/** True iff any evidence ref on the decision's traces or cashflows resolves to a user report. */
export function restsOnUserReport(d: EngineDecision, registry?: ReadonlyMap<string, Evidence>): boolean {
  if (!registry) return false;
  const isUser = (r: EvidenceRef): boolean => registry.get(r.evidenceId)?.sourceKind === 'user_report';
  return d.worlds.some((w) => w.trace.some((t) => (t.refs ?? []).some(isUser)) || w.cashflows.some((c) => c.refs.some(isUser)));
}

function delayCondition(ps: string[], bp: Breakpoint): string | null {
  const T = BigInt(bp.threshold);
  const cls = new Set(ps.map((p) => (BigInt(p) < T ? 'lt' : BigInt(p) === T ? 'eq' : 'gt')));
  const t = fmtSeconds(bp.threshold);
  const only = (...k: string[]): boolean => [...cls].every((c) => k.includes(c)) && cls.size > 0;
  if (bp.side === 'closed') {
    if (only('eq', 'gt')) return `processing takes ${t} or longer`;
    if (only('lt')) return `processing takes less than ${t}`;
  } else if (bp.side === 'open') {
    if (only('gt')) return `processing takes longer than ${t}`;
    if (only('lt', 'eq')) return `processing takes ${t} or less`;
  } else {
    if (only('eq')) return `processing takes exactly ${t}`;
    if (only('gt')) return `processing takes longer than ${t}`;
    if (only('lt')) return `processing takes less than ${t}`;
  }
  return null;
}

function totalPhrase(total: Money | null, ws: EngineWorld[], offer?: Offer): string {
  if (total === null) {
    const unk = uniq(uniq(ws.flatMap((w) => w.totalUnknowns)).map((f) => fieldLabel(f, offer)));
    return unk.length > 0 ? `modeled total unknown — it depends on ${joinAnd(unk)}` : 'modeled total unknown';
  }
  return `modeled total ${fmtMoney(total)}${ws.some(hasRenewal) ? ', including a renewal charge' : ''}`;
}

const isAdverse = (ws: EngineWorld[]): boolean => ws.some((w) => Object.values(w.constraints).some((c) => c.verdict === 'VIOL'));

function lineStatus(ws: EngineWorld[], definite: ReadonlySet<string>): LineStatus {
  if (isAdverse(ws)) return ws.some((w) => definite.has(w.worldId)) ? 'conflict' : 'may_conflict';
  if (ws.length === 0 || ws.some((w) => w.total === null || Object.values(w.constraints).some((c) => c.verdict !== 'SAT'))) return 'unknown';
  return 'ok';
}
const definiteWorlds = (d: EngineDecision): Set<string> => new Set(d.witnesses.filter((x) => x.definite).map((x) => x.worldId));

function groupView(g: UncertaintyGroup, d: EngineDecision, offer?: Offer): OutcomeGroupView {
  const definite = definiteWorlds(d);
  const cause = causeText(g.cause, offer);
  const prefix = cause ? `If ${cause}` : 'As the page reads';
  const worldsById = new Map(d.worlds.map((w) => [w.worldId, w]));
  const bps = d.breakpoints.filter((b) => b.param === 'processingSec' && b.planId === g.planId && choicesKey(b.interpretation) === choicesKey(g.cause));
  const thresholds = uniq(bps.map((b) => `${b.threshold}/${b.side}`));
  const bp = thresholds.length === 1 ? bps[0] : undefined;

  // Each engine outcome (distinct total) gets a condition; outcomes sharing a condition are merged.
  const byCond = new Map<string, { totals: (Money | null)[]; ws: EngineWorld[] }>();
  for (const o of g.outcomes) {
    const ws = o.worldIds.map((id) => worldsById.get(id)).filter((w): w is EngineWorld => w !== undefined);
    let cond = '';
    if (g.outcomes.length > 1) {
      // Every condition reads after "If …" / "If <reading> and …" (no dangling "If for some …").
      cond = (bp && o.processingSec.length > 0 ? delayCondition(o.processingSec, bp) : null)
        ?? (o.processingSec.length > 0 ? `processing takes certain modeled times (such as ${fmtSeconds(o.processingSec[o.processingSec.length - 1] ?? '0')})` : 'other modeled details differ');
    }
    const e = byCond.get(cond) ?? { totals: [], ws: [] };
    e.totals.push(o.total);
    e.ws.push(...ws);
    byCond.set(cond, e);
  }
  const lines: ScenarioLine[] = [];
  for (const [cond, e] of byCond) {
    const known = e.totals.filter((t): t is Money => t !== null);
    let total: Money | null = null;
    let phrase: string;
    if (known.length === e.totals.length && new Set(known.map((t) => `${t.currency}:${t.minor}`)).size === 1) {
      total = known[0] ?? null;
      phrase = totalPhrase(total, e.ws, offer);
    } else if (known.length === e.totals.length && new Set(known.map((t) => t.currency)).size === 1) {
      const sorted = [...known].sort((a, b) => -cmpMinor(a, b));
      total = sorted[sorted.length - 1] ?? null; // worst for ordering
      phrase = `modeled total between ${fmtMoney(sorted[0])} and ${fmtMoney(sorted[sorted.length - 1])}`;
    } else {
      phrase = totalPhrase(null, e.ws, offer);
    }
    const head = cause ? (cond ? `If ${cause} and ${cond}` : `If ${cause}`) : cond ? `If ${cond}` : prefix;
    lines.push({ key: `${choicesKey(g.cause)}|${cond}`, sentence: `${head}: ${phrase}.`, total, adverse: isAdverse(e.ws), status: lineStatus(e.ws, definite) });
  }
  lines.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || cmpMinor(a.total, b.total));
  return {
    key: `${g.planId}|${choicesKey(g.cause)}`,
    cause: capitalise(cause ? `if ${cause}` : 'as the page reads'),
    lines,
    range: g.range ? `${fmtMoney(g.range.min)} to ${fmtMoney(g.range.max)}` : null,
    note: g.range ? 'Range across every modeled case for this reading.'
      : g.outcomes.some((o) => o.total === null) ? 'Some amounts are unknown, so no maximum is shown.'
        : 'Examples only: these cases don’t cover every possibility, so no range is shown.',
    quotes: groupQuotes(g, offer),
  };
}

/** The engine's refs for this group's reading; labelled by the reading's field when there is exactly one. */
function groupQuotes(g: UncertaintyGroup, offer?: Offer): QuoteRef[] {
  const fields = Object.keys(g.cause);
  const field = fields.length === 1 ? (fields[0] ?? null) : null;
  return dedupeQuotes((g.refs ?? []).map((r) => ({ ...r, field, fieldLabel: field ? fieldLabel(field, offer) : null })));
}

function verdictPhrase(v: 'SAT' | 'VIOL' | 'UNK', constraints: string[]): string {
  if (v === 'VIOL') return `it conflicts with ${joinAnd(constraints)}`;
  if (v === 'UNK') return 'the result is unknown';
  return 'nothing conflicts';
}

function breakpointText(d: EngineDecision, planId: string | undefined): string | null {
  const bps = d.breakpoints.filter((b) => b.param === 'processingSec' && (planId === undefined || b.planId === planId));
  if (d.nonMonotone.some((n) => planId === undefined || n.planId === planId)) {
    return 'The outcome changes more than once as processing time grows, so no single turning point is claimed.';
  }
  if (bps.length === 0) return null;
  const keys = uniq(bps.map((b) => `${b.threshold}/${b.side}/${b.below}/${b.above}`));
  if (keys.length !== 1) return 'The outcome depends on processing time at more than one point; see each case below.';
  const b = bps[0];
  if (!b) return null;
  const constraints = uniq(bps.map((x) => (x.constraintId === 'robust' ? 'your requirements' : CONSTRAINT_LABELS[x.constraintId])));
  const t = fmtSeconds(b.threshold);
  const cause = causeText(b.interpretation);
  const at = fmtInstantUTC(b.at);
  const above = b.side === 'closed' ? `${t} or longer` : `longer than ${t}`;
  const below = b.side === 'open' ? `${t} or less` : `less than ${t}`;
  const effective = b.side === 'closed' ? `effective at ${at} or later` : `effective after ${at}`;
  const exact = b.side === 'unknown' ? ` At exactly ${t} the page doesn’t say which way it goes.` : '';
  return `Turning point${cause ? ` (if ${cause})` : ''}: if processing takes ${above} (cancellation ${effective}), ${verdictPhrase(b.above, constraints)}; if it takes ${below}, ${verdictPhrase(b.below, constraints)}.${exact}`;
}

const CAP_FACTOR_COPY: Readonly<Record<string, string>> = {
  candidate_plans: 'the number of plans compared',
  worlds: 'the number of cases',
  steps: 'the amount of work per check',
  horizon: 'how far ahead dates are checked',
  events: 'the number of charges per case',
  toggleable_add_ons: 'the number of add-ons compared',
};
/** Never blames the page: a size limit is our own. */
export function capText(factor: string): string {
  return `Our check was limited in size (${CAP_FACTOR_COPY[factor] ?? 'a built-in limit'}), so not every case was checked.`;
}

const nextSecond = (i: Instant): Instant => instantFromEpochSec(epochSec(i) + 1n);

/**
 * The robust request window, claimed only where checked: `at` is the latest robust candidate; the
 * window starts at the earliest robust candidate of the contiguous robust run ending at `at` (the
 * engine's constraints are monotone in the request time, so checked ends bound the window). "Before Y"
 * is said only when Y is exactly one second after `at`; otherwise the next checked failing time is
 * named without claiming the untested interval. A limited search is reported as a lower bound.
 */
/**
 * Minute precision for summaries (judge walkthrough): a window's start is rounded UP and its end DOWN
 * to the minute, so the shown window lies inside the computed one. When that leaves no whole minute,
 * or for the instant where the result changes, seconds are kept and the reason is said.
 */
const ceilMinute = (i: Instant): Instant => { const t = epochSec(i); const r = t % 60n; return r === 0n ? i : instantFromEpochSec(t - r + 60n); };
const floorMinute = (i: Instant): Instant => { const t = epochSec(i); return instantFromEpochSec(t - (t % 60n)); };
const hasSeconds = (i: Instant): boolean => epochSec(i) % 60n !== 0n;

function latestRequestOf(plan: EngineDecision | null | undefined, ref: Plan | undefined, opts: { minutes?: boolean } = {}): LatestRequest | null {
  const ps = plan?.planSearch;
  if (!ps || plan.state === 'STALE' || plan.state === 'UNAVAILABLE') return null;
  const optionId = ref?.optionId ?? ps.baseline.optionId;
  const addOns = (ref?.addOnIds ?? ps.baseline.addOnIds).join(',');
  const lr = ps.latestRobustRequestAt.find((x) => x.optionId === optionId && x.addOnIds.join(',') === addOns);
  if (!lr) return null;
  const capGaps = plan.coverage.gaps.flatMap((g) => (g.kind === 'cap' ? [g.factor] : []));
  const limited = !lr.searchComplete;
  const capNote = limited ? ` ${capText(capGaps[0] ?? 'candidate_plans')}` : '';
  if (lr.at === null) {
    const text = limited ? `We found no cancellation time that works in every modeled case among the times we checked.${capNote}`
      : plan.state === 'NO_SUPPORTED_PLAN' ? 'No cancellation time we checked works in every modeled case.'
        : 'No cancellation time can be shown to work in every modeled case, because some terms are unclear or the result conflicts.';
    return { from: null, at: null, firstFailingAfter: null, worstTotal: null, searchComplete: lr.searchComplete, text };
  }
  const same = (c: PlanCandidate): boolean => c.plan.optionId === optionId && c.plan.addOnIds.join(',') === addOns && c.plan.cancelRequestAt !== null;
  const timed = ps.candidates.filter(same).sort((a, b) => ((a.plan.cancelRequestAt ?? '') < (b.plan.cancelRequestAt ?? '') ? -1 : 1));
  const iAt = timed.findIndex((c) => c.plan.cancelRequestAt === lr.at);
  let iFrom = iAt;
  while (iFrom > 0 && timed[iFrom - 1]?.robust) iFrom--;
  const fromCand = timed[iFrom];
  const from = fromCand?.plan.cancelRequestAt ?? lr.at;
  const earlierFails = iFrom > 0;
  const worst = timed.slice(iFrom, iAt + 1).reduce<Money | null | 'none'>((acc, c) => {
    if (acc === null || c.worstTotal === null) return null;
    if (acc === 'none') return c.worstTotal;
    return cmpMinor(acc, c.worstTotal) <= 0 ? acc : c.worstTotal;
  }, 'none');
  const worstTotal = worst === 'none' ? null : worst;
  // Minute mode: shown window ⊆ computed window; if no whole minute fits, keep seconds and say why.
  let shownFrom = from, shownAt = lr.at, windowWhy = '';
  if (opts.minutes) {
    // The end is kept to the second when it is the boundary itself (the next second no longer works).
    const endIsBoundary = lr.firstFailingAfter !== null && lr.firstFailingAfter === nextSecond(lr.at);
    const f = ceilMinute(from), a = endIsBoundary ? lr.at : floorMinute(lr.at);
    if (epochSec(f) <= epochSec(a)) {
      shownFrom = f; shownAt = a;
      if (endIsBoundary && hasSeconds(lr.at)) windowWhy = ' (the end is to the second, because the next second no longer works in every modeled case)';
    } else if (hasSeconds(from) || hasSeconds(lr.at)) windowWhy = ' (to the second, because the window is shorter than a minute)';
  }
  if (opts.minutes && from === lr.at && hasSeconds(lr.at)) windowWhy = ' (to the second, because only that moment was shown to work)';
  const window = (from === lr.at ? `at ${fmtInstantUTC(lr.at)}`
    : earlierFails ? `between ${fmtInstantUTC(shownFrom)} and ${fmtInstantUTC(shownAt)}`
      : `any time from ${fmtInstantUTC(shownFrom)} up to ${fmtInstantUTC(shownAt)}`) + windowWhy;
  const totalTxt = worstTotal ? `the modeled total is at most ${fmtMoney(worstTotal)} in every modeled case` : 'your requirements hold in every modeled case';
  let after = '';
  if (limited) after = ` This works at least until ${fmtInstantUTC(opts.minutes && epochSec(floorMinute(lr.at)) >= epochSec(from) ? floorMinute(lr.at) : lr.at)}; later times weren’t all checked.${capNote}`;
  else if (lr.firstFailingAfter && lr.firstFailingAfter === nextSecond(lr.at)) after = ` From ${fmtInstantUTC(lr.firstFailingAfter)} it no longer works in every modeled case.`;
  else if (lr.firstFailingAfter) after = ` The next time we checked, ${fmtInstantUTC(lr.firstFailingAfter)}, doesn’t work in every modeled case; times in between weren’t checked.`;
  const before = earlierFails ? ` Earlier requests don’t work in every modeled case (for example ${fmtInstantUTC(timed[iFrom - 1]?.plan.cancelRequestAt ?? from)}).` : '';
  return {
    from, at: lr.at, firstFailingAfter: lr.firstFailingAfter, worstTotal, searchComplete: lr.searchComplete,
    text: `Request cancellation ${window} and ${totalTxt}.${before}${after}`,
  };
}

function quantityText(q: NonNullable<Intent['quantity']>): string {
  return q.op === 'eq' ? `exactly ${q.n}` : q.op === 'le' ? `at most ${q.n}` : `at least ${q.n}`;
}

/** A plain sentence for one violated constraint in one world, built from typed data only. */
export function conflictSentence(c: ConstraintId, w: EngineWorld, offer?: Offer, intent?: Intent): string {
  switch (c) {
    case 'max_total':
      return `Modeled total ${fmtMoney(w.total ?? w.lowerBound)}${w.total === null ? ' or more' : ''} is over your budget of ${fmtMoney(intent?.maxTotal ?? null)}.`;
    case 'quantity': {
      const q = optionOf(offer, w.plan.optionId)?.quantity;
      const has = q && isDeterminate(q) ? `${q.value}` : 'a different number of units';
      return `This option includes ${has}; you asked for ${intent?.quantity ? quantityText(intent.quantity) : 'a different quantity'}.`;
    }
    case 'recurrence': {
      if (intent?.recurrencePolicy === 'no_auto_enrolment') return 'The offer signs you up for automatic renewal.';
      const r = w.cashflows.find((x) => x.id.includes('/recurring#'));
      return r ? `A renewal charge of ${fmtMoney(r.amount)} falls on ${fmtInstantUTC(r.at)}, inside the period you’re checking.`
        : 'A renewal charge falls inside the period you’re checking.';
    }
    case 'access': {
      const end = w.accessUntil === 'unknown' || w.accessUntil === 'not_applicable' ? 'earlier than you need' : fmtInstantUTC(w.accessUntil);
      return `Access ends ${end}${intent?.accessUntil ? `, before ${fmtInstantUTC(intent.accessUntil)}` : ''}.`;
    }
    case 'currency':
      return `Prices aren’t in ${intent?.currency ?? 'your currency'}; nothing is converted.`;
    case 'max_exit_fee':
      return `The early-exit fee${w.exitFee.kind === 'known' ? ` of ${fmtMoney(w.exitFee.amount)}` : ''} is over your limit of ${fmtMoney(intent?.maxExitFee ?? null)}.`;
  }
}

function coverageChips(d: EngineDecision, offer?: Offer): Chip[] {
  const chips: Chip[] = [];
  const interp = uniq(d.worlds.flatMap((w) => Object.keys(w.interpretation))).sort();
  for (const f of interp) {
    const unlisted = d.worlds.some((w) => w.interpretation[f] === '~unlisted');
    chips.push({ key: `interp:${f}`, text: `Assumption: the page’s wording allows more than one reading of ${fieldLabel(f, offer)} — each reading is shown separately${unlisted ? ', including readings it doesn’t list' : ''}.` });
  }
  if (d.worlds.some((w) => w.processingSec !== null) && offer && isDeterminate(offer.cancellation.processing)) {
    const p = offer.cancellation.processing.value;
    chips.push({ key: 'processing', text: `Assumption: the merchant may take anywhere from 0 to ${fmtSeconds(p.maxSec)}${p.maxClosed ? '' : ' (not quite)'} to process a cancellation, as the page states.` });
  }
  for (const g of d.coverage.gaps) {
    switch (g.kind) {
      case 'missing_field':
        chips.push({ key: `missing:${g.field}`, text: g.field.startsWith('calendar.')
          ? `The page doesn’t settle ${fieldLabel(g.field, offer)}, so results that depend on it aren’t definite.`
          : isHiddenNextToCited(factOf(g.field, offer))
            ? `Can’t rely on ${fieldLabel(g.field, offer)}: ${pageWhy(factOf(g.field, offer))}.`
            : isStatedNotChecked(factOf(g.field, offer))
              ? `Stated on the page but not checked: ${fieldLabel(g.field, offer)}, so no total relies on it.`
              : isAbsenceNotConfirmed(factOf(g.field, offer))
                ? `The page says there is no ${fieldLabel(g.field, offer).replace(/^the /, '')}, but other text on it wasn’t checked against that, so no total relies on it.`
                : `Not stated on the page: ${fieldLabel(g.field, offer)}.` });
        break;
      case 'conflict': chips.push({ key: `conflict:${g.field}`, text: `The page contradicts itself about ${fieldLabel(g.field, offer)}.` }); break;
      case 'non_exhaustive': if (!interp.includes(g.field)) chips.push({ key: `nonex:${g.field}`, text: `The page may allow other readings of ${fieldLabel(g.field, offer)}.` }); break;
      case 'options_incomplete': chips.push({ key: 'options', text: 'We may not have seen every option on the page.' }); break;
      case 'cap': chips.push({ key: `cap:${g.factor}`, text: `${capText(g.factor)} A match can’t be shown.` }); break;
      case 'unsupported': chips.push({ key: `unsupported:${g.id}`, text: 'The page has a term we can’t model yet.' }); break;
    }
  }
  // Dedupe by key AND by displayed text (two unsupported ids both read "a term we can’t model yet").
  const seen = new Set<string>();
  const seenText = new Set<string>();
  return chips.filter((c) => (seen.has(c.key) || seenText.has(c.text) ? false : (seen.add(c.key), seenText.add(c.text), true)));
}

function unknownFields(d: EngineDecision): string[] {
  const fs = new Set<string>();
  for (const w of d.worlds) {
    for (const u of w.totalUnknowns) fs.add(u);
    for (const c of Object.values(w.constraints)) if (c.verdict === 'UNK') for (const f of c.dependsOnUnknown) fs.add(f);
  }
  for (const g of d.coverage.gaps) if (g.kind === 'missing_field' || g.kind === 'conflict') fs.add(g.field);
  return [...fs].sort();
}

export const CAP_HEADLINE = 'Couldn’t check every case — our check was limited in size';
/** UNRESOLVED only because a size limit was hit (nothing on the page is missing or ambiguous). */
export function capOnly(d: EngineDecision): boolean {
  return d.state === 'UNRESOLVED' && d.coverage.gaps.length > 0 && d.coverage.gaps.every((g) => g.kind === 'cap')
    && unknownFields(d).length === 0 && d.worlds.every((w) => Object.keys(w.interpretation).length === 0);
}

/** Engine assumption strings mapped to fixed plain copy by prefix; unrecognised notes are counted, never shown raw. */
const MODEL_NOTE_COPY: readonly [string, string][] = [
  ['Horizon is half-open', 'Only charges from the purchase up to (not including) the end of the period you’re checking are counted; dates are checked at most 24 months ahead.'],
  ['Calendar arithmetic uses', 'Dates are worked out in the merchant’s time zone when the page states it; otherwise results that depend on the time zone aren’t definite.'],
  ['Month-end overflow', 'A monthly date that doesn’t exist in a month (like the 31st) is moved to that month’s last day; results that depend on this aren’t definite.'],
  ['Time tick is 1 second', 'Times are checked to the second, across every processing time the page allows.'],
  ['Extra mandatory fees', 'Extra mandatory fees are counted once, at purchase.'],
  ['The cutoff fact applies', 'The cancellation deadline is applied to the first renewal; later deadlines are only assumed when the page ties them to the renewal time.'],
  ['A remaining-fraction exit fee', 'An early-exit fee that depends on rounding the page doesn’t state is shown as a range, never the lower figure alone.'],
  ['Unknown amounts are never zero', 'Unknown amounts are never counted as zero; known parts are a minimum only.'],
  ['Modelled outcomes are not', 'These are modeled outcomes, not a promise by the merchant, a prediction of actual charges, or legal advice.'],
];
export function modelNotes(engineNotes: readonly string[]): string[] {
  const out: string[] = [];
  let unmapped = 0;
  for (const n of engineNotes) {
    const hit = MODEL_NOTE_COPY.find(([prefix]) => n.startsWith(prefix));
    if (hit) out.push(hit[1]); else unmapped++;
  }
  if (unmapped > 0) out.push(`Plus ${unmapped} technical modeling note${unmapped === 1 ? '' : 's'} not shown here.`);
  return uniq(out);
}

export function decisionView({ decision: d, offer, intent, exitPlan, registry }: DecisionViewInput): DecisionView {
  const inactiveState = d.state === 'STALE' || d.state === 'UNAVAILABLE';
  const basedOnUserReport = !inactiveState && restsOnUserReport(d, registry);
  const basePill = pillFor(d.state);
  // A match that rests on the user's own note is not a match with the merchant's page.
  const pill: Pill = basedOnUserReport && d.state === 'SUPPORTED_IN_MODEL'
    ? { ...basePill, word: USER_REPORT_MATCH_WORD, headline: USER_REPORT_MATCH_HEADLINE } : basePill;
  const checkedPlan = d.planSearch?.recommended ?? d.worlds[0]?.plan;
  const planIdOf = (p: Plan | undefined): string | undefined => d.worlds.find((w) => p && w.plan.cancelRequestAt === p.cancelRequestAt && w.plan.optionId === p.optionId)?.planId;
  const planId = d.query === 'verify' ? d.worlds[0]?.planId : planIdOf(checkedPlan);
  const groupsSrc = (d.uncertainty?.groups ?? []).filter((g) => planId === undefined || g.planId === planId);
  const groups = d.state === 'STALE' || d.state === 'UNAVAILABLE' ? [] : groupsSrc.map((g) => groupView(g, d, offer));
  // Hero: the most consequential line of each reading, adverse readings first.
  const heads = groups.map((g) => g.lines[0]).filter((l): l is ScenarioLine => l !== undefined);
  heads.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || cmpMinor(a.total, b.total));
  const conditionalLines = groups.length > 1 || (groups[0]?.lines.length ?? 0) > 1 ? heads : heads.slice(0, 1);
  const conditional = conditionalLines.map((l) => l.sentence);

  const worldById = new Map(d.worlds.map((w) => [w.worldId, w]));
  // F01: summaries follow the same consequence ranking as the per-case rows.
  const ranked = witnessRowsView(d, offer, intent).rows;
  const witnessSentences = (definite: boolean): string[] => uniq(ranked.filter((x) => x.definite === definite).map((x) => x.consequence));
  const unknowns = uniq(unknownFields(d).map((f) => fieldLabel(f, offer)));

  let coverageNote: string;
  if (d.state === 'STALE') coverageNote = 'The page or policy changed after this was checked. Check the page again before relying on any earlier result.';
  else if (d.state === 'UNAVAILABLE') coverageNote = 'We couldn’t run the check (permission, model or capability problem). Nothing here is a result.';
  else if (d.coverage.complete) {
    const n = d.worlds.length;
    const opt = checkedPlan ? optionLabel(offer, checkedPlan.optionId) : 'the selected option';
    const from = checkedPlan ? fmtInstantUTC(checkedPlan.purchaseAt) : null;
    const to = intent ? fmtInstantUTC(intent.horizonEnd) : null;
    coverageNote = `Checked ${n} modeled case${n === 1 ? '' : 's'} for ${opt}${from && to ? `, from ${from} up to ${to}` : ''}, using only the terms shown on the page.`;
  } else coverageNote = 'Some terms couldn’t be checked, so this can’t be a match. See what’s missing below.';

  const relevantFields = new Set<string>([
    ...d.worlds.flatMap((w) => Object.keys(w.interpretation)),
    ...unknownFields(d),
    ...d.coverage.gaps.flatMap((g) => ('field' in g ? [g.field] : [])),
  ]);
  if (d.breakpoints.length > 0) { relevantFields.add('cancellation.processing'); relevantFields.add('cancellation.cutoff'); }
  const witnessRefs: QuoteRef[] = d.witnesses.flatMap((x) => worldById.get(x.worldId)?.cashflows.flatMap((c) => c.refs.map((r) => ({ ...r, field: null, fieldLabel: cashflowTopic(c.id, offer) }))) ?? []);
  const quotes = dedupeQuotes([...(offer ? quotesForFields(offer, relevantFields) : []), ...witnessRefs]);

  const inactive = inactiveState;
  return {
    state: d.state,
    pill,
    headline: capOnly(d) ? CAP_HEADLINE : d.state === 'UNRESOLVED' && anyHidden(unknownFields(d), offer) ? dependsHeadline(unknownFields(d), offer) : pill.headline,
    conditional,
    conditionalLines,
    groups,
    overallRange: d.uncertainty?.overallRange ? `${fmtMoney(d.uncertainty.overallRange.min)} to ${fmtMoney(d.uncertainty.overallRange.max)}` : null,
    breakpoint: d.state === 'STALE' || d.state === 'UNAVAILABLE' ? null : breakpointText(d, planId),
    latestRequest: d.state === 'STALE' || d.state === 'UNAVAILABLE' ? null : latestRequestOf(exitPlan ?? (d.query === 'plan' ? d : null), checkedPlan),
    conflicts: inactive ? [] : witnessSentences(true),
    possibleConflicts: inactive ? [] : witnessSentences(false),
    chips: inactive ? [] : [...(basedOnUserReport ? [{ key: 'user_report', text: USER_REPORT_CHIP }] : []), ...coverageChips(d, offer)],
    unknowns: inactive ? [] : unknowns,
    coverageNote,
    quotes: inactive ? [] : quotes,
    modelNotes: modelNotes(d.assumptions),
    disclaimer: DISCLAIMER,
    basedOnUserReport,
  };
}

// ── FutureLab totals (F02) ────────────────────────────────────────────────────────────────────

export type FutureTotalsView = {
  /** Explicit half-open horizon, UTC. */
  horizon: string;
  /** Today's charge, from the engine's true total; null when no true total was supplied. */
  dueNow: string | null;
  /** Label for the modeled total at the chosen request time. */
  projectedLabel: string;
  /** Exact, a bounded range, or "unknown"/conditional — never zero-filled. */
  projected: string;
};

/**
 * F02: due now vs the modeled total for the chosen request time, over an explicit horizon. The
 * projected figure is exact only when every modeled case of the checked plan has the same known
 * total; a range only when the engine reports one; otherwise it is conditional or unknown.
 */
export function futureTotalsView(args: { purchaseAt: Instant; horizonEnd: Instant; requestAt: Instant | null; result?: EngineDecision | null; total?: TrueTotal | null; offer?: Offer }): FutureTotalsView {
  const { purchaseAt, horizonEnd, requestAt, result: d, total, offer } = args;
  const horizon = `From ${fmtInstantUTC(purchaseAt)} up to ${fmtInstantUTC(horizonEnd)} (that moment not included). Times are UTC.`;
  const projectedLabel = requestAt === null
    ? `Modeled total if you don’t cancel, up to ${fmtInstantUTC(horizonEnd)}`
    : `Modeled total if you request cancellation at ${fmtInstantUTC(requestAt)}, up to ${fmtInstantUTC(horizonEnd)}`;
  const dueNow = total ? fmtMoney(total.dueNow) : null;
  let projected: string;
  if (!d || d.state === 'STALE' || d.state === 'UNAVAILABLE') projected = 'not checked';
  else {
    const ws = d.query === 'verify' ? d.worlds.filter((w) => w.planId === d.worlds[0]?.planId) : d.worlds;
    const totals = ws.map((w) => w.total);
    const known = totals.filter((t): t is Money => t !== null);
    if (ws.length === 0) projected = 'unknown';
    else if (known.length < totals.length) {
      const unk = uniq(uniq(ws.flatMap((w) => w.totalUnknowns)).map((f) => fieldLabel(f, offer)));
      projected = unk.length > 0 ? `unknown in some cases — it depends on ${joinAnd(unk)}` : 'unknown in some cases';
    } else if (new Set(known.map((t) => `${t.currency}:${t.minor}`)).size === 1) projected = fmtMoney(known[0]);
    else if (d.uncertainty?.overallRange) projected = `${fmtMoney(d.uncertainty.overallRange.min)} to ${fmtMoney(d.uncertainty.overallRange.max)}, depending on the case`;
    else projected = 'depends on the case — see each case below';
  }
  return { horizon, dueNow, projectedLabel, projected };
}

// ── True Total (F31) ──────────────────────────────────────────────────────────────────────────

export type TrueTotalView = {
  dueNow: string;
  minimum: string;
  projected: string;
  projectedLabel: string;
  horizonLabel: string;
  currencyNote: string | null;
  components: { key: string; label: string; amount: string; detail: string }[];
  unknowns: string[];
};

/**
 * WP3 round 4: the extractor records a minimum term / exit fee it read but does not use as unknown with
 * a "stated on the page but not checked" reason. Shown honestly, never as "Not stated on the page".
 */
export const STATED_NOT_CHECKED_COPY = 'Stated on the page, but not checked, so no total relies on it.';
const isStatedNotChecked = (f: Fact<unknown> | undefined): boolean => f?.kind === 'unknown' && /^stated on the page but not checked\b/.test(f.reason);
/** WP3 round 5 (B1): the page states there is none, but other text on it was not checked against that. */
export const ABSENCE_NOT_CONFIRMED_COPY = 'The page says there is none, but other text on the page wasn’t checked against that, so no total relies on it.';
const isAbsenceNotConfirmed = (f: Fact<unknown> | undefined): boolean => f?.kind === 'unknown' && /^absence not confirmed\b/.test(f.reason);

function componentLabel(field: string, offer?: Offer): string {
  const k = fieldKindOf(field);
  // A recurring series whose first charge is at purchase: that first charge is not avoidable by cancelling.
  if (k === 'recurring') {
    const id = /^option:([^.]+)\./.exec(field)?.[1];
    const r = offer?.options.find((o) => o.id === id)?.recurring;
    const atPurchase = r && isDeterminate(r) && r.value.first.kind === 'after_purchase' && (r.value.first.offset.unit === 'seconds' ? r.value.first.offset.n === '0' : r.value.first.offset.n === 0);
    if (atPurchase) return 'Recurring charge (the first is charged at purchase; later ones are avoidable only by cancelling in time)';
  }
  if (field.startsWith('addon:')) {
    const id = /^addon:([^.]+)\./.exec(field)?.[1];
    return `Add-on: ${offer?.addOns.find((a) => a.id === id)?.label ?? 'selected add-on'}`;
  }
  return ({ dueNow: 'Due now', extraFees: 'Mandatory extra fees', fixedCharges: 'Mandatory follow-on charges', recurring: 'Renewal charge (avoidable only by cancelling in time)' } as Record<string, string>)[k] ?? 'Charge';
}

/** Label of the plan's own due-now component when today's total is unknown (trial G: an add-on of unknown optionality). */
export const PLAN_LINE_ONLY = 'Plan price today (plan only — today’s total is unknown)';

export function trueTotalView(t: TrueTotal, offer?: Offer): TrueTotalView {
  const projected = t.projectedToHorizon ? fmtMoney(t.projectedToHorizon)
    : t.projectedRange ? `${fmtMoney(t.projectedRange.min)} to ${fmtMoney(t.projectedRange.max)}` : 'unknown';
  return {
    dueNow: fmtMoney(t.dueNow),
    minimum: fmtMoney(t.minimumCommitted),
    projected,
    projectedLabel: `If you don’t cancel, up to ${fmtInstantUTC(t.horizon.to)}`,
    horizonLabel: `Counted from ${fmtInstantUTC(t.horizon.from)} up to ${fmtInstantUTC(t.horizon.to)} (that moment not included).`,
    currencyNote: t.currencyMismatch ? 'Some prices are in a different currency from yours. Nothing is converted, so totals across currencies are not shown.' : null,
    // Engine semantics (packages/engine/src/total.ts): for an UNKNOWN component (amount null) `inDueNow`
    // / `inMinimum` mean "may be part of it" (MT-4: an unknown series could start at purchase), never
    // that it is. A component is definitely in today's charge only when its amount is known AND the
    // engine could compute today's charge; definitely in the minimum only when its amount and whether
    // it is mandatory are known (SP-6).
    components: t.components.map((c) => ({
      key: c.field,
      // WP3 (F31): when today's total is unknown, the plan's own due-now line must not read as that total.
      label: t.dueNow === null && fieldKindOf(c.field) === 'dueNow' ? PLAN_LINE_ONLY : componentLabel(c.field, offer),
      amount: fmtMoney(c.amount),
      detail: [
        c.occurrences > 1 ? `${c.occurrences} times` : null,
        c.inDueNow ? (c.amount !== null && (t.dueNow !== null || ['dueNow', 'extraFees'].includes(fieldKindOf(c.field))) ? 'in today’s charge' : 'may be part of today’s charge') : null,
        c.inMinimum ? (c.amount !== null && c.mandatory !== 'unknown' ? 'in the minimum' : 'may be part of the minimum') : 'not in the minimum',
        c.field.startsWith('addon:') ? (c.mandatory === 'unknown' ? 'unclear if optional' : c.mandatory ? 'required' : 'optional') : null,
      ].filter((x): x is string => x !== null).join(' · '),
    })),
    unknowns: uniq(t.unknowns.map((f) => fieldLabel(f, offer))),
  };
}

// ── Exit plan (F07 / F09) ─────────────────────────────────────────────────────────────────────

export type PlanLine = { key: string; text: string; cancelAt: Instant | null };
export type ExitPlanView = {
  state: DecisionState;
  pill: Pill;
  headline: string;
  plan: PlanLine | null;
  ties: PlanLine[];
  latest: LatestRequest | null;
  reasons: string[];
  /**
   * F13: every plan checked, minimal change first — fewest edits from what the page shows, then a plan
   * that works in every modeled case, then the lower known worst total (unknown never ranks as 0:
   * after every known one), then the earlier cancellation request, then the plan id (stable ties).
   */
  candidates: { key: string; text: string; result: string; worst: string; changes: number }[];
  note: string;
  /**
   * F13: set when the search compared other options inspected on the page. States the limits of the
   * option comparison (each option's price as stated; discounts that depend on other choices are not
   * modeled). Null when only the selected option was checked.
   */
  optionsNote: string | null;
  /** Some cited evidence is the user's own note: the chip text, else null (wording only; state unchanged). */
  userReportChip: string | null;
};

function planLine(p: Plan, offer?: Offer): PlanLine {
  const opt = offer?.selectedOptionId === p.optionId ? 'Buy the option shown' : `Switch to ${optionLabel(offer, p.optionId)}`;
  const adds = p.addOnIds.length > 0 ? ` with ${p.addOnIds.map((id) => offer?.addOns.find((a) => a.id === id)?.label ?? 'an add-on').join(', ')}` : '';
  const when = p.cancelRequestAt === null ? 'and don’t cancel'
    : p.cancelRequestAt === p.purchaseAt ? `and request cancellation right after buying (${fmtInstantUTC(p.cancelRequestAt)})`
      : `and request cancellation at ${fmtInstantUTC(p.cancelRequestAt)}`;
  return { key: `${p.optionId}|${p.addOnIds.join(',')}|${p.cancelRequestAt ?? 'never'}`, text: `${opt}${adds} ${when}.`, cancelAt: p.cancelRequestAt };
}

export function exitPlanView(d: EngineDecision, offer?: Offer, registry?: ReadonlyMap<string, Evidence>): ExitPlanView {
  const userReport = d.state !== 'STALE' && d.state !== 'UNAVAILABLE' && restsOnUserReport(d, registry);
  const ps = d.planSearch;
  // F13: other options exist but were not compared (the panel's option search hit its size cap, so
  // the result covers the option shown only; apps/extension/src/panel/exit-plan.ts). Recognised by
  // an options_incomplete gap on a search whose candidates are all the option shown.
  const optionSearch = ps ? ps.candidates.some((c) => c.plan.optionId !== ps.baseline.optionId) : false;
  const uncompared = ps !== null && !optionSearch && d.coverage.gaps.some((g) => g.kind === 'options_incomplete')
    && (offer === undefined || offer.options.length > 1);
  const noPlanForShown = uncompared && ps?.message === NO_PLAN_FOR_SHOWN_OPTION;
  const basePill = pillFor(d.state);
  const pill: Pill = userReport && d.state === 'SUPPORTED_IN_MODEL' ? { ...basePill, word: USER_REPORT_MATCH_WORD } : basePill;
  const scopedPill: Pill = uncompared && d.state === 'SUPPORTED_IN_MODEL' ? { ...pill, word: `${pill.word} for the option shown` } : pill;
  const reasons: string[] = [];
  if (uncompared && ps) {
    const others = (offer?.options ?? []).filter((o) => o.id !== ps.baseline.optionId).map((o) => o.label);
    // Judge walkthrough: name the actual reason. "Too many combinations" only when the engine's own
    // candidate-plan cap is on the decision (the panel's fallback carries it); then say what was too
    // many (every cancellation time for every option), which holds even with two options.
    const capped = d.coverage.gaps.find((g) => g.kind === 'cap' && g.factor === 'candidate_plans');
    const which = others.length === 1 ? `the other option on this page (${others[0] ?? ''})` : others.length > 1 ? `the other options on this page (${joinAnd(others)})` : 'the other options on this page';
    const why = capped && capped.kind === 'cap' ? `: checking every cancellation time for ${others.length === 1 ? 'both options' : 'every option'} would go over our limit of ${capped.limit} plans` : '';
    reasons.push(`We didn’t compare ${which}${why}. ${ps.recommended ? 'This plan is for the option shown.' : 'This result is for the option shown.'}`);
  }
  // Never a union across plans: each plan fails for its own reasons (see the table).
  if (ps && d.state === 'NO_SUPPORTED_PLAN') reasons.push('Each plan we checked conflicts with at least one of your requirements in some modeled case. The table shows which.');
  if (noPlanForShown) reasons.push('Each plan we checked for the option shown conflicts with at least one of your requirements in some modeled case. The table shows which. Another option might work.');
  const capLimited = ps?.latestRobustRequestAt.some((x) => !x.searchComplete) ?? false;
  if (capLimited || uncompared) {
    const factor = d.coverage.gaps.find((g) => g.kind === 'cap');
    reasons.push(capText(factor?.kind === 'cap' ? factor.factor : 'candidate_plans'));
  }
  // F13: another option was compared. With an incomplete option list the engine never treats an
  // option change as working in every modeled case, so no switch is suggested; the label says why
  // whenever a switch could matter (not when the option shown already works and no other fits).
  const optionsIncomplete = optionSearch && (offer ? !offer.optionsComplete : d.coverage.gaps.some((g) => g.kind === 'options_incomplete'));
  const notSuggested = (c: PlanCandidate): boolean => optionsIncomplete && ps !== null && c.plan.optionId !== ps.baseline.optionId
    && !c.robust && c.violated.length === 0 && c.unresolved.length === 0 && c.coverageComplete;
  const anyNotSuggested = ps?.candidates.some(notSuggested) ?? false;
  const noOptionFits = ps?.message === 'no matching option among inspected choices' && ps.candidates.every((c) => c.violated.length > 0);
  const shownWorks = ps?.recommended ? ps.recommended.optionId === ps.baseline.optionId : false;
  const optionReason = anyNotSuggested || (optionsIncomplete && !noOptionFits && !shownWorks) ? OPTIONS_INCOMPLETE_TEXT
    : noOptionFits ? 'No option we could see on the page fits, and the page may have options we didn’t see.' : null;
  // Unclear terms are named unless a cap, a fitting-but-unsuggested switch or "no option fits" already explains the result.
  if (d.state === 'UNRESOLVED' && !capLimited && !noPlanForShown && !anyNotSuggested && !noOptionFits) reasons.push('Some plans may work, but it depends on terms the page doesn’t state clearly.');
  if (optionReason) reasons.push(optionReason);
  const definite = definiteWorlds(d);
  const resultWord = (c: PlanCandidate): string => {
    if (c.robust) return 'Works in every modeled case';
    if (notSuggested(c)) return 'Not suggested: the page may have options we didn’t see';
    const labels = joinAnd(c.violated.map((x) => CONSTRAINT_LABELS[x]));
    if (c.violated.length > 0) return c.worldIds.some((w) => definite.has(w)) ? `Conflicts with ${labels}` : `May conflict with ${labels}`;
    return 'Depends on unclear terms';
  };
  return {
    state: d.state,
    pill: scopedPill,
    headline: d.state === 'SUPPORTED_IN_MODEL'
      ? `${userReport ? `${USER_REPORT_MATCH_WORD} — a plan that works in every modeled case` : 'A plan that works in every modeled case'}${uncompared ? ' for the option shown' : ''}`
      : noPlanForShown ? 'Depends: no plan works for the option shown, and other options weren’t compared'
        : capOnly(d) ? CAP_HEADLINE : d.state === 'UNRESOLVED' && anyHidden(unknownFields(d), offer) ? dependsHeadline(unknownFields(d), offer) : pill.headline,
    plan: ps?.recommended ? planLine(ps.recommended, offer) : null,
    ties: (ps?.ties ?? []).map((p) => planLine(p, offer)),
    latest: latestRequestOf(d, ps?.recommended ?? undefined),
    reasons,
    candidates: [...(ps?.candidates ?? [])].sort(minimalChangeOrder)
      .map((c) => ({ key: c.planId, text: planLine(c.plan, offer).text, result: resultWord(c), worst: fmtMoney(c.worstTotal), changes: c.edits })),
    note: 'Square Deal never cancels, buys or changes anything for you. Your requirements, including your budget, are kept exactly as you set them.',
    optionsNote: optionSearch ? OPTIONS_NOTE : null,
    userReportChip: userReport ? USER_REPORT_CHIP : null,
  };
}

/** F13 minimal-change order of the plans checked (a strict total order: input order never matters). */
export function minimalChangeOrder(a: PlanCandidate, b: PlanCandidate): number {
  if (a.edits !== b.edits) return a.edits - b.edits;
  if (a.robust !== b.robust) return a.robust ? -1 : 1;
  if (a.worstTotal === null || b.worstTotal === null) { if (a.worstTotal !== b.worstTotal) return a.worstTotal === null ? 1 : -1; }
  else if (a.worstTotal.currency === b.worstTotal.currency) {
    const d = BigInt(a.worstTotal.minor) - BigInt(b.worstTotal.minor);
    if (d !== 0n) return d < 0n ? -1 : 1;
  } else if (a.worstTotal.currency !== b.worstTotal.currency) return a.worstTotal.currency < b.worstTotal.currency ? -1 : 1;
  const ka = a.plan.cancelRequestAt === null ? null : epochSec(a.plan.cancelRequestAt);
  const kb = b.plan.cancelRequestAt === null ? null : epochSec(b.plan.cancelRequestAt);
  if (ka !== kb) { if (ka === null) return 1; if (kb === null) return -1; return ka < kb ? -1 : 1; }
  return a.planId < b.planId ? -1 : a.planId > b.planId ? 1 : 0;
}

/** planSearch.message set by the panel (apps/extension/src/panel/exit-plan.ts) when the option shown has no plan and other options were not compared. */
export const NO_PLAN_FOR_SHOWN_OPTION = 'no candidate plan for the selected option; other options not compared (candidate cap)';
const OPTIONS_INCOMPLETE_TEXT = 'The page may have options we didn’t see, so we don’t suggest switching to a different option.';
const OPTIONS_NOTE = 'Other options are compared only as the page states each one. Discounts that depend on other choices aren’t modeled. Any switch is yours to make on the page.';

// ── Clarification (F06) ───────────────────────────────────────────────────────────────────────

export type ClarificationView = {
  field: string;
  topic: string;
  question: string;
  why: string[];
  answers: { key: string; value: unknown; label: string }[];
  more: { field: string; topic: string; question: string }[];
};

export function clarificationView(d: EngineDecision, offer?: Offer, intent?: Intent): ClarificationView | null {
  const q = d.nextQuestion;
  if (!q || d.state === 'STALE' || d.state === 'UNAVAILABLE') return null;
  const why: string[] = [];
  if (q.keys.gating) why.push('Your result depends on this.');
  if (q.keys.decisiveAnswers > 0) why.push(`${q.keys.decisiveAnswers === 1 ? 'One possible answer' : `${q.keys.decisiveAnswers} possible answers`} would settle the result.`);
  if (q.keys.spreadMinor !== null && q.keys.spreadMinor !== '0' && intent) why.push(`It accounts for up to ${fmtMoney({ currency: intent.currency, minor: q.keys.spreadMinor })} of difference between modeled cases.`);
  why.push(`It affects ${q.keys.worldsResolved} modeled case${q.keys.worldsResolved === 1 ? '' : 's'}.`);
  const desc = offer ? fieldDescriptors(offer).find((x) => x.id === q.field) : undefined;
  const values: unknown[] = desc ? (desc.fact.kind === 'alternatives' ? desc.fact.candidates.map((c) => c.value) : [...(desc.domain ?? [])]) : [];
  const answers = uniq(values.map((v) => JSON.stringify(v))).map((k) => {
    const value: unknown = JSON.parse(k);
    return { key: k, value, label: capitalise(readingPhrase(fieldKindOf(q.field), value) ?? String(value)) };
  }).filter((a) => readingPhrase(fieldKindOf(q.field), a.value) !== null);
  return {
    field: q.field,
    topic: capitalise(fieldLabel(q.field, offer)),
    question: q.question,
    why,
    answers,
    more: d.clarifications.slice(1).map((c) => ({ field: c.field, topic: capitalise(fieldLabel(c.field, offer)), question: c.question })),
  };
}

// ── Plain-language view (F30) ─────────────────────────────────────────────────────────────────

export type PlainItem = {
  key: string;
  topic: string;
  quotes: EvidenceRef[];
  /** Template restatement of the typed fact, or null when there is any doubt (quote only). */
  paraphrase: string | null;
  doubt: string | null;
};

// ── F30 typed-fact equality (pure tokenizer, fail closed) ──────────────────────────────────────

/**
 * Typed facts read from a text by a small fixed tokenizer. Every value is a canonical string so two
 * texts can be compared exactly: amounts `USD:11988`, periods `calendar_year:1`, spans
 * `seconds:259200` / `calendar_day:7` / `business_hour:72`, counts `3`, fractions `1/2`, instants
 * `2026-12-03T00:00Z` (a date without a zoned time is `date:2026-12-03`, which never equals an
 * instant), bounds `le` / `lt` / `ge` / `gt`, qualifiers (`plus_tax`, `from`, …), conditions
 * (`unless`, `for 2 years`, `per user` …) and unreadable text (`?…`: mixed-script words, ranges,
 * foreign dollar prefixes, leftover digits). Tokens starting with `?` never equal a typed fact.
 */
export type TypedFacts = {
  amounts: string[]; periods: string[]; spans: string[]; counts: string[]; fractions: string[];
  instants: string[]; bounds: string[]; qualifiers: string[]; conditions: string[]; unreadable: string[];
};
const TF_KEYS = ['amounts', 'periods', 'spans', 'counts', 'fractions', 'instants', 'bounds', 'qualifiers', 'conditions', 'unreadable'] as const;
type TFKey = typeof TF_KEYS[number];
const emptyFacts = (): TypedFacts => ({ amounts: [], periods: [], spans: [], counts: [], fractions: [], instants: [], bounds: [], qualifiers: [], conditions: [], unreadable: [] });

const SCALE: Readonly<Record<string, number>> = { USD: 2, EUR: 2, GBP: 2, INR: 2, JPY: 0 };
const SYMBOL: Readonly<Record<string, string>> = { '$': 'USD', '€': 'EUR', '£': 'GBP', '₹': 'INR', '¥': 'JPY' };
const WORD_NUM: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const NUM = '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const MONTH_IX: Readonly<Record<string, number>> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const AMOUNT_NUM = '(\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?)';
const num = (s: string | undefined): number | null => {
  if (s === undefined) return null;
  const w = WORD_NUM[s.toLowerCase()];
  if (w !== undefined) return w;
  return /^\d+$/.test(s) ? Number(s) : null;
};
const pad2 = (n: number): string => String(n).padStart(2, '0');

function amountToken(cur: string, digits: string): string {
  const scale = SCALE[cur];
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/.exec(digits);
  if (scale === undefined || !m?.[1]) return `?amount:${cur}:${digits}`;
  const whole = m[1].replace(/,/g, '');
  const frac = m[2] ?? '';
  if (frac.length > 0 && frac.length !== scale) return `?amount:${cur}:${digits}`;
  const minor = BigInt(whole) * 10n ** BigInt(scale) + (frac ? BigInt(frac) : 0n);
  return `${cur}:${minor.toString()}`;
}

/** Calendar/seconds unit for a word; null = not a time unit. Business/working units stay distinct. */
function unitOf(word: string, n: number): string | null {
  const w = word.toLowerCase();
  if (/^business[ -]hours?$|^working[ -]hours?$/.test(w)) return `business_hour:${n}`;
  if (/^business[ -]days?$|^working[ -]days?$/.test(w)) return `business_day:${n}`;
  if (/^(h|hrs?|hours?)$/.test(w)) return `seconds:${n * 3600}`;
  if (/^(min|mins|minutes?)$/.test(w)) return `seconds:${n * 60}`;
  if (/^(s|secs?|seconds?)$/.test(w)) return `seconds:${n}`;
  if (/^days?$/.test(w)) return `calendar_day:${n}`;
  if (/^weeks?$/.test(w)) return `calendar_day:${n * 7}`;
  if (/^(mo|mos|months?)$/.test(w)) return `calendar_month:${n}`;
  if (/^(yr|yrs|years?)$/.test(w)) return `calendar_year:${n}`;
  return null;
}
const UNIT = '(business[ -]hours?|business[ -]days?|working[ -]hours?|working[ -]days?|hours?|hrs?|h|minutes?|mins?|min|seconds?|secs?|s|days?|weeks?|months?|mos?|years?|yrs?)';

/** A Latin word containing Cyrillic/Greek letters, or any fullwidth form: never read. */
const MIXED_SCRIPT = /(?=[\p{L}]*\p{Script=Latin})(?=[\p{L}]*[\p{Script=Cyrillic}\p{Script=Greek}])[\p{L}]+|[！-～]/u;

/**
 * Pure tokenizer: ordered patterns, each match blanked out before the next pattern runs so a figure
 * is read once (the "$119.88" of "$119.88/year" is an amount, "/year" a period, never a count).
 */
export function typedFactsOf(text: string): TypedFacts { return tokenize(text).facts; }

/**
 * The tokenizer itself. `words` are what is left once every recognised token is blanked out:
 * lower-cased words, checked by the caller against a short neutral allowlist per field kind.
 * Any leftover symbol other than plain punctuation is unreadable.
 */
export function tokenize(text: string): { facts: TypedFacts; words: string[] } {
  const out = emptyFacts();
  const raw = text.normalize('NFC');
  if (MIXED_SCRIPT.test(raw)) out.unreadable.push('?script');
  let s = ` ${raw.replace(/[\u00a0\u2009\u202f]/g, ' ').replace(/[’]/g, '\'')} `;
  /** Run one pattern: hand each match (m[0] = whole, m[1…] = groups) to `f`, then blank it out. */
  const take = (re: RegExp, f: (m: readonly (string | undefined)[]) => void): void => {
    s = s.replace(re, (...args: unknown[]) => {
      // replace() passes (match, ...groups, offset, input); no named groups are used here.
      const m = args.slice(0, -2) as (string | undefined)[];
      f(m);
      return ' '.repeat((m[0] ?? '').length);
    });
  };
  // Instants: "3 Dec 2026, 00:00 UTC", "Dec 3, 2026 at 12:00 UTC", ISO "2026-12-03T12:00Z". A
  // time without an explicit UTC/GMT zone is never an instant.
  const instant = (y: number, mo: number, d: number, hh?: string, mm?: string, ss?: string, zone?: string): string => {
    const date = `${y}-${pad2(mo)}-${pad2(d)}`;
    if (hh === undefined) return `date:${date}`;
    if (!zone) return `?time:${date}T${hh}:${mm ?? ''}`;
    return `${date}T${pad2(Number(hh))}:${mm ?? '00'}${ss && ss !== '00' ? `:${ss}` : ''}Z`;
  };
  const TIME = '(?:,?\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})(?::(\\d{2}))?(?:\\s*(UTC|GMT|Z)\\b)?)?';
  take(/\b(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?\s*(Z|UTC)?)?/gi, (m) => {
    out.instants.push(instant(Number(m[1]), Number(m[2]), Number(m[3]), m[4], m[5], m[6], m[7]));
  });
  // An optional weekday ("Thu 3 Dec 2026") belongs to the date.
  const WDAY = '(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\\.?,?\\s+)?';
  take(new RegExp(`\\b${WDAY}(\\d{1,2})\\s+${MON}\\.?,?\\s+(\\d{4})${TIME}`, 'gi'), (m) => {
    out.instants.push(instant(Number(m[3]), MONTH_IX[(m[2] ?? '').slice(0, 3).toLowerCase()] ?? 0, Number(m[1]), m[4], m[5], m[6], m[7]));
  });
  take(new RegExp(`\\b${WDAY}${MON}\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})${TIME}`, 'gi'), (m) => {
    out.instants.push(instant(Number(m[3]), MONTH_IX[(m[1] ?? '').slice(0, 3).toLowerCase()] ?? 0, Number(m[2]), m[4], m[5], m[6], m[7]));
  });
  take(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(UTC|GMT)\b)?/gi, (m) => { out.instants.push(`?time:${m[1] ?? ''}:${m[2] ?? ''}`); });
  // Ranges ("$10-20", "24–48 hours", "$10 to $20"): never one value.
  take(/(?:(?<![A-Za-z])(?:[A-Za-z]{0,3}\$|[€£₹¥]))?\d[\d,.]*\s*(?:[-–—]|\bto\b)\s*(?:[A-Za-z]{0,3}\$|[€£₹¥])?\d[\d,.]*/g, () => { out.unreadable.push('?range'); });
  // Qualifiers that change what an amount means (read before amounts so "from $9.99" is seen).
  const BEFORE_AMOUNT = '(?=\\s*(?:[A-Za-z]{0,3}\\$|[€£₹¥]|(?:USD|EUR|GBP|INR|JPY|CAD|AUD)\\s?\\d|\\d))';
  take(/(?:\+|\bplus)\s*(?:sales\s+)?(?:tax(?:es)?|vat|gst|fees?|shipping|delivery)\b|\b(?:excl(?:\.|uding)?|before|exclusive of)\s+(?:sales\s+)?(?:tax(?:es)?|vat|gst)\b|\b(?:tax(?:es)?|vat)\s+(?:not included|extra)\b/gi, () => { out.qualifiers.push('plus_tax'); });
  take(new RegExp(`\\b(?:from|starting (?:at|from)|as low as)${BEFORE_AMOUNT}`, 'gi'), () => { out.qualifiers.push('from'); });
  take(new RegExp(`(?:\\b(?:approx(?:\\.|imately)?|about|around|roughly)|~)${BEFORE_AMOUNT}`, 'gi'), () => { out.qualifiers.push('approx'); });
  take(/\b(?:discounted|introductory|promo(?:tional)?)\b/gi, () => { out.qualifiers.push('promo'); });
  // Amounts: "US$5", then a foreign dollar ("A$", "CA$", "HK$" …: currency not readable), then
  // "$119.88", "€10.00", "USD 29.99", "29.99 USD". A symbol glued to letters is never "$".
  take(new RegExp(`(?<![A-Za-z])US\\$\\s?${AMOUNT_NUM}`, 'g'), (m) => { out.amounts.push(amountToken('USD', m[1] ?? '')); });
  take(new RegExp(`[A-Za-z]{1,3}\\$\\s?${AMOUNT_NUM}`, 'g'), (m) => { out.amounts.push(`?amount:foreign:${m[0] ?? ''}`); });
  take(new RegExp(`(?<![A-Za-z])([$€£₹¥])\\s?${AMOUNT_NUM}`, 'g'), (m) => { out.amounts.push(amountToken(SYMBOL[m[1] ?? ''] ?? '?', m[2] ?? '')); });
  take(new RegExp(`\\b(USD|EUR|GBP|INR|JPY|CAD|AUD)\\s?${AMOUNT_NUM}`, 'g'), (m) => { out.amounts.push(amountToken(m[1] ?? '?', m[2] ?? '')); });
  take(new RegExp(`\\b${AMOUNT_NUM}\\s?(USD|EUR|GBP|INR|JPY|CAD|AUD)\\b`, 'g'), (m) => { out.amounts.push(amountToken(m[2] ?? '?', m[1] ?? '')); });
  take(/[$€£₹¥]/g, () => { out.unreadable.push('?symbol'); }); // a currency sign not read as an amount
  // Fractions and percentages.
  take(/\b(\d+)\s?\/\s?(\d+)\b/g, (m) => { out.fractions.push(fraction(Number(m[1]), Number(m[2]))); });
  take(/\b(\d+(?:\.\d+)?)\s?(?:%|percent\b)/gi, (m) => {
    const p = m[1] ?? '';
    out.fractions.push(/^\d+$/.test(p) ? fraction(Number(p), 100) : `?pct:${p}`);
  });
  // Windows and delays that limit or move a value: "for 2 years", "for the first 3 months",
  // "first year only", "in 7 days", "on day 2", "after 12 months", "3 months later".
  take(new RegExp(`\\bfor\\s+(?:the\\s+)?(?:first\\s+|next\\s+|initial\\s+)?(?:${NUM}\\s+)?${UNIT}\\b`, 'gi'), (m) => { out.conditions.push(`for:${m[0]?.trim() ?? ''}`); });
  take(new RegExp(`\\b(?:first|next|initial|following)\\s+(?:${NUM}\\s+)?${UNIT}\\b`, 'gi'), (m) => { out.conditions.push(`window:${m[0]?.trim() ?? ''}`); });
  take(new RegExp(`\\b(?:in|after|within the first|until)\\s+(?:${NUM}|a|an)\\s+${UNIT}\\b`, 'gi'), (m) => { out.conditions.push(`delay:${m[0]?.trim() ?? ''}`); });
  take(new RegExp(`\\bon\\s+day\\s+${NUM}\\b`, 'gi'), (m) => { out.conditions.push(`day:${m[0]?.trim() ?? ''}`); });
  take(new RegExp(`\\b${NUM}\\s+${UNIT}\\s+later\\b`, 'gi'), (m) => { out.conditions.push(`later:${m[0]?.trim() ?? ''}`); });
  // Periods (recurrence): "/year", "per month", "every 2 weeks", "each year", "monthly".
  take(new RegExp(`(?:/\\s?|\\bper\\s+|\\bevery\\s+|\\beach\\s+)(?:${NUM}\\s+)?${UNIT}\\b`, 'gi'), (m) => {
    const n = m[1] === undefined ? 1 : num(m[1]);
    const u = n === null ? null : unitOf(m[2] ?? '', n);
    out.periods.push(u ?? `?period:${m[0] ?? ''}`);
  });
  // "per user", "/seat": a price per something other than time is not the restated price.
  take(/(?:\/\s?|\bper\s+)([A-Za-z]+)/gi, (m) => { out.conditions.push(`?per:${(m[1] ?? '').toLowerCase()}`); });
  take(/\bevery\s+other\s+\w+|\bbi-?(?:weekly|monthly|annually)\b|\bsemi-?(?:monthly|annually)\b/gi, () => { out.periods.push('?period:ambiguous'); });
  take(/\b(daily|weekly|monthly|quarterly|yearly|annually)\b/gi, (m) => {
    const w = (m[1] ?? '').toLowerCase();
    out.periods.push(({ daily: 'calendar_day:1', weekly: 'calendar_day:7', monthly: 'calendar_month:1', quarterly: 'calendar_month:3', yearly: 'calendar_year:1', annually: 'calendar_year:1' } as Record<string, string>)[w] ?? '?period');
  });
  // Bounds (on a span). "no more than" / "no later than" are bounds, not negations.
  take(/\b(?:up to|at most|within|no more than|not more than|no longer than|not longer than|maximum of|max\.?)(?!\w)/gi, () => { out.bounds.push('le'); });
  take(/\b(?:less than|fewer than|under|shorter than)\b/gi, () => { out.bounds.push('lt'); });
  take(/\b(?:at least|or more|minimum of|and up)\b/gi, () => { out.bounds.push('ge'); });
  take(/\b(?:more than|longer than)\b/gi, () => { out.bounds.push('gt'); });
  // Spans: compound "1 h 30 min", "72 hours", "7-day", "seven days".
  take(/\b(\d+)\s?h(?:ours?|rs?)?\s+(\d+)\s?min(?:utes?|s)?(?:\s+(\d+)\s?s(?:ec(?:ond)?s?)?)?\b/gi, (m) => {
    out.spans.push(`seconds:${Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0)}`);
  });
  take(new RegExp(`\\b${NUM}(?:\\s+|-)${UNIT}\\b`, 'gi'), (m) => {
    const n = num(m[1]);
    const u = n === null ? null : unitOf(m[2] ?? '', n);
    out.spans.push(u ?? `?span:${m[0] ?? ''}`);
  });
  // "one-time" and ordinals are not counts.
  take(/\bone[- ](?:time|off)\b/gi, () => undefined);
  take(new RegExp(`(?<![\\d.,])\\b${NUM}\\b(?![\\d.,]\\d)`, 'gi'), (m) => {
    const n = num(m[1]);
    out.counts.push(n === null ? '?count' : String(n));
  });
  take(/\d/g, () => { out.unreadable.push('?digit'); }); // any digit left over was not read exactly
  // Everything else is a plain word or plain punctuation; any other symbol ("*", "(", "—") is unreadable.
  take(/[^\p{L}\s.,:;!?'"“”-]/gu, (m) => { out.unreadable.push(`?symbol:${m[0] ?? ''}`); });
  const words = s.toLowerCase().match(/\p{L}+(?:'\p{L}+)?/gu) ?? [];
  return { facts: out, words };
}

function gcd(a: number, b: number): number { return b === 0 ? a : gcd(b, a % b); }
function fraction(n: number, d: number): string {
  if (d === 0) return '?fraction';
  const g = gcd(n, d) || 1;
  return `${n / g}/${d / g}`;
}

const periodToken = (d: { unit: string; n: number | string }): string => `${d.unit}:${String(d.n)}`;
const moneyToken = (m: Money): string => `${m.currency}:${BigInt(m.minor).toString()}`;
function instantToken(at: Instant): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(at);
  if (!m) return `?instant:${at}`;
  return `${m[1] ?? ''}T${m[2] ?? ''}:${m[3] ?? ''}${m[4] && m[4] !== '00' ? `:${m[4]}` : ''}Z`;
}
function timeRefInto(t: TimeRef, e: TypedFacts): void {
  if (t.kind === 'absolute') e.instants.push(instantToken(t.at));
  else e.spans.push(periodToken(t.offset));
}

/**
 * The typed facts a restatement of this fact must state, derived from the typed value (not from
 * any text). null = no typed-fact extractor for this kind/fact, so no restatement is shown.
 */
export function expectedTypedFacts(kind: string, f: Fact<unknown>): TypedFacts | null {
  const e = emptyFacts();
  if (f.kind === 'not_applicable') return e;
  if (!isDeterminate(f)) return null;
  const v = f.value as never;
  switch (kind) {
    case 'dueNow': case 'extraFees': e.amounts.push(moneyToken(v)); return e;
    case 'quantity': e.counts.push(String(v)); return e;
    case 'minimumTermPeriods': e.counts.push(String(v)); return e;
    case 'recurring': { const r = f.value as { amount: Money; period: { unit: string; n: number | string } }; e.amounts.push(moneyToken(r.amount)); e.periods.push(periodToken(r.period)); return e; }
    case 'fixedCharges': { const c = f.value as { amount: Money; count: number; period: { unit: string; n: number | string } }; e.amounts.push(moneyToken(c.amount)); e.counts.push(String(c.count)); e.periods.push(periodToken(c.period)); return e; }
    case 'exitFee': {
      const x = f.value as { kind: 'fixed'; amount: Money } | { kind: 'remaining_fraction'; num: number; den: number };
      if (x.kind === 'fixed') e.amounts.push(moneyToken(x.amount)); else e.fractions.push(fraction(x.num, x.den));
      return e;
    }
    case 'processing': { const p = f.value as { maxSec: string; maxClosed: boolean }; e.spans.push(`seconds:${BigInt(p.maxSec).toString()}`); e.bounds.push(p.maxClosed ? 'le' : 'lt'); return e; }
    case 'cutoff': {
      const t = f.value as TimeRef;
      if (t.kind === 'after_purchase' && (t.offset.unit === 'seconds' ? t.offset.n === '0' : t.offset.n === 0)) return null; // "at purchase": no figure to check
      timeRefInto(t, e);
      return e;
    }
    case 'effectiveOn': case 'inclusivity': case 'accessEnd': return e;
    case 'amount': e.amounts.push(moneyToken(v)); return e;
    case 'optional': return typeof f.value === 'boolean' ? e : null;
    default: return null;
  }
}

/**
 * F30 neutral-word allowlists (fail closed). Once every recognised figure is blanked out, a cited
 * quote may contain ONLY these words (plus the option's own label words); any other word, such as a
 * scope ("for members"), a condition ("unless", "except", "or"), a qualifier ("intro", "sale") or a
 * second claim, means quote only. Keyed by field kind and, for not-applicable facts and readings, by
 * the variant. Deliberately short: they cover plain statements of the one value restated.
 */
const W = (s: string): ReadonlySet<string> => new Set(s.split(' '));
const NEUTRAL_COMMON = 'the a an your of';
const NEUTRAL: Readonly<Record<string, ReadonlySet<string>>> = {
  recurring: W(`${NEUTRAL_COMMON} then renews renew renewal billed charged charge first on plan at is per every each recurring automatically auto subscription`),
  'recurring:na': W(`${NEUTRAL_COMMON} no not does doesn't automatic renewal renew renews this plan there is subscription`),
  fixedCharges: W(`${NEUTRAL_COMMON} further more mandatory required charges charge payments payment boxes box deliveries delivery at each then are is`),
  'fixedCharges:na': W(`${NEUTRAL_COMMON} there are is no other further additional mandatory charges`),
  dueNow: W(`${NEUTRAL_COMMON} due today now charged pay you total at purchase checkout`),
  'dueNow:na': W(`${NEUTRAL_COMMON} nothing is charged due today now no charge at purchase checkout`),
  extraFees: W(`${NEUTRAL_COMMON} extra mandatory fees fee shipping delivery tax taxes and service`),
  'extraFees:na': W(`${NEUTRAL_COMMON} prices price include includes included all taxes tax vat and delivery shipping fees fee`),
  minimumTermPeriods: W(`${NEUTRAL_COMMON} minimum term billing periods commitment`),
  'minimumTermPeriods:na': W(`${NEUTRAL_COMMON} there is no minimum term commitment`),
  'exitFee:fixed': W(`${NEUTRAL_COMMON} early exit cancellation termination fee is`),
  'exitFee:fraction': W(`${NEUTRAL_COMMON} early exit cancellation termination fee is remaining charges payments term`),
  'exitFee:na': W(`${NEUTRAL_COMMON} there is no cancellation termination exit early fee`),
  quantity: W(`${NEUTRAL_COMMON} includes include boxes box items item units unit deliveries delivery`),
  processing: W(`${NEUTRAL_COMMON} cancellation cancellations requests request are is processed process processing we handle each in may can take takes`),
  cutoff: W(`${NEUTRAL_COMMON} cancel cancellation deadline by before on`),
  'effectiveOn:request': W(`${NEUTRAL_COMMON} cancellation cancelling takes take effect effective becomes is at time moment when we receive you request requested it counts`),
  'effectiveOn:completion': W(`${NEUTRAL_COMMON} cancellation cancelling takes take effect effective becomes is when once processing processed complete completed we finish it counts has been`),
  // The store says "until the end of your trial or billing period": "until" and "or" only here.
  'accessEnd:at_period_end': W(`${NEUTRAL_COMMON} you keep access until end trial or billing period continues current ends lasts`),
  'accessEnd:on_request': W(`${NEUTRAL_COMMON} access ends stops as soon you submit request cancellation at moment when`),
  'accessEnd:on_completion': W(`${NEUTRAL_COMMON} access ends stops when once cancellation is processed processing complete completed`),
  'inclusivity:before': W(`${NEUTRAL_COMMON} you must cancel before trial ends deadline`),
  'inclusivity:at_or_before': W(`${NEUTRAL_COMMON} you must cancel on or before by deadline`),
  // WP3 (F30): add-on terms. The add-on's own name is merchant text and is never exempt, so a quote
  // that names the product ("Dessert pack — $3.49") stays quote-only ("Shown as written.").
  amount: W(`${NEUTRAL_COMMON} add on addon price costs cost is extra`), // "add-on" tokenises as add + on
  'optional:true': W(`${NEUTRAL_COMMON} optional this add on addon is you can remove it`),
  'optional:false': W(`${NEUTRAL_COMMON} required mandatory this add on addon is`),
};

function neutralFor(kind: string, f: Fact<unknown>): ReadonlySet<string> | null {
  if (f.kind === 'not_applicable') return NEUTRAL[`${kind}:na`] ?? null;
  if (!isDeterminate(f)) return null;
  if (kind === 'exitFee') return NEUTRAL[(f.value as { kind: string }).kind === 'fixed' ? 'exitFee:fixed' : 'exitFee:fraction'] ?? null;
  if (kind === 'effectiveOn' || kind === 'accessEnd' || kind === 'inclusivity' || kind === 'optional') return NEUTRAL[`${kind}:${String(f.value)}`] ?? null;
  return NEUTRAL[kind] ?? null;
}

/** Words of a quote outside the field's neutral allowlist (and the option's own label words). */
export function nonNeutralWords(kind: string, f: Fact<unknown>, quote: string, labelWords: readonly string[] = []): string[] | null {
  const allowed = neutralFor(kind, f);
  if (!allowed) return null;
  const label = new Set(labelWords.map((w) => w.toLowerCase()));
  return tokenize(quote).words.filter((w) => !allowed.has(w) && !label.has(w));
}
/**
 * Plan-name words an option label may contribute. A label is merchant text too: if it has ANY other
 * word ("Annual unless upgraded", "Pay once", "First box") it gets no exemption at all.
 */
const PLAN_NAME_WORDS = W('annual monthly yearly weekly quarterly basic standard premium plus pro plan starter'); // no audience words (family, individual)
function labelWordsOf(offer: Offer | undefined, optionId: string | undefined): string[] {
  const words = offer?.options.find((o) => o.id === optionId)?.label.toLowerCase().match(/\p{L}+/gu) ?? [];
  return words.every((w) => PLAN_NAME_WORDS.has(w)) ? words : [];
}

/**
 * Tokens a quote may also carry because they state ANOTHER typed field of the same fact (or, for a
 * deadline's strictness, the deadline itself): the first charge of a recurrence or series, and the
 * cutoff for inclusivity. Nothing else is tolerated.
 */
export function contextTypedFacts(kind: string, f: Fact<unknown>, offer?: Offer): TypedFacts {
  const c = emptyFacts();
  if (isDeterminate(f) && (kind === 'recurring' || kind === 'fixedCharges')) timeRefInto((f.value as { first: TimeRef }).first, c);
  if (kind === 'inclusivity' && offer && isDeterminate(offer.cancellation.cutoff)) timeRefInto(offer.cancellation.cutoff.value, c);
  return c;
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => {
  const x = new Set(a), y = new Set(b);
  return x.size === y.size && [...x].every((t) => y.has(t));
};
const NUMERIC_KEYS = ['amounts', 'periods', 'spans', 'counts', 'fractions', 'instants'] as const;

/**
 * F30 typed-fact equality, fail closed. (1) The restatement states exactly the fact's typed values
 * in every category (its fixed template words aside). (2) EVERY token of EVERY cited quote is in the
 * fact's expected set or in its context set (another typed field of the same fact); any other
 * figure, period, per-unit price, qualifier, condition ("unless", "for 2 years", "in 7 days") or
 * unreadable text means quote only. (3) Every leftover WORD of every quote is in the field's short
 * neutral allowlist (or the option's own label): anything else, including "unless", "except" and,
 * outside the end-of-period access reading, "or", means quote only. (4) Each expected figure is
 * stated by some quote.
 * Returns null when equal, else a reason code.
 */
export function typedFactMismatch(kind: string, f: Fact<unknown>, quotes: readonly string[], paraphrase: string, offer?: Offer, optionId?: string): string | null {
  const e = expectedTypedFacts(kind, f);
  if (!e) return 'no_extractor';
  const ctx = contextTypedFacts(kind, f, offer);
  const p = typedFactsOf(paraphrase);
  // The template's own fixed words are not data; its figures must equal the fact exactly.
  for (const k of TF_KEYS) if (k !== 'conditions' && !sameSet(p[k], e[k])) return `paraphrase_${k}`;
  const labels = labelWordsOf(offer, optionId);
  for (const t of quotes) {
    const extraWords = nonNeutralWords(kind, f, t, labels);
    if (extraWords === null) return 'no_allowlist';
    if (extraWords.length > 0) return `quote_word:${extraWords[0] ?? ''}`;
  }
  const q = emptyFacts();
  for (const t of quotes) { const x = typedFactsOf(t); for (const k of TF_KEYS) q[k].push(...x[k]); }
  for (const k of TF_KEYS) {
    const allowed = new Set<string>([...e[k], ...ctx[k]]);
    const extra = q[k].find((t: string) => !allowed.has(t));
    if (extra !== undefined) return `quote_extra_${k}`;
  }
  for (const k of NUMERIC_KEYS as readonly TFKey[]) if (e[k].some((t) => !q[k].includes(t))) return `quote_missing_${k}`;
  if (e.bounds.some((t) => !q.bounds.includes(t))) return 'quote_missing_bounds';
  return null;
}

/** Negation words; bound phrases ("no more than", "no later than") are not negations. */
const NEGATION_G = /\b(no|not|never|without|none|non|cannot|can't|won't|doesn't|isn't|aren't|don't|didn't|wasn't|weren't|nothing|neither|nor)\b|n't\b/gi;
const BOUND_PHRASE = /\b(?:no|not) (?:more|longer|later) than\b/gi;
export const negationCount = (s: string): number =>
  (s.replace(/[’]/g, '\'').replace(BOUND_PHRASE, ' ').match(NEGATION_G) ?? []).length;

/**
 * "Renews automatically" only when a cited quote itself says so in these words ("Turn on
 * auto-renew" or "auto-renew available" do not); every cited quote has also passed the neutral-word
 * check before any restatement is shown.
 */
const AUTO = /\brenews? automatically\b|\bauto-?renews\b/i;

/** A not-applicable renewal quote that says "automatic": the restatement keeps that word. */
const NA_AUTO = /\bautomatic(?:ally)?\b|\bauto-?renew/i;
/** "Today"/"now" in a due-now quote; otherwise the restatement says "at purchase". */
const TODAY = /\b(?:today|now)\b/i;

const INCLUDE = /\b(?:includ\w*|inclusive)\b/i;
const INCLUDE_NEGATION = /\b(?:not|no|excluding|except|plus|extra)\b|n't\b|\+/i;
/** Items named in one sentence; "delivery fee" / "shipping fee" are that item, not generic fees. */
function itemsIn(sentence: string): Set<string> {
  let t = sentence.toLowerCase();
  const out = new Set<string>();
  t = t.replace(/\b(delivery|shipping)\s+fees?\b/g, (_m, item: string) => { out.add(item); return ' '; });
  if (/\b(?:tax|taxes|vat)\b/.test(t)) out.add('tax');
  if (/\bshipping\b/.test(t)) out.add('shipping');
  if (/\bdelivery\b/.test(t)) out.add('delivery');
  if (/\bfees?\b/.test(t)) out.add('fees');
  return out;
}

/**
 * "… are included in the shown price", naming only items that a sentence states AS INCLUDED (the
 * sentence says include/included/inclusive), in a fixed order. null (quote only) when no sentence
 * says so, when an include-sentence also carries a negation or "plus"/"extra", or when any other
 * sentence names an item (it may be extra: "Prices include tax. Delivery fees").
 */
function includedSentence(quotes: readonly string[]): string | null {
  const included = new Set<string>();
  for (const sentence of quotes.flatMap((q) => q.replace(/[’]/g, '\'').split(/[.;!?\n]+/))) {
    const items = itemsIn(sentence);
    if (!INCLUDE.test(sentence)) { if (items.size > 0) return null; continue; }
    if (INCLUDE_NEGATION.test(sentence)) return null;
    for (const i of items) included.add(i);
  }
  const names = ['tax', 'shipping', 'delivery', 'fees'].filter((n) => included.has(n));
  if (names.length === 0) return null;
  const list = joinAnd(names);
  const plural = names.length > 1 || names[0] === 'fees';
  return `${capitalise(list)} ${plural ? 'are' : 'is'} included in the shown price.`;
}

/**
 * Self-contradiction: the same verb both negated and affirmed across the cited quotes ("No renewal:
 * this plan renews", "There is no renewal, renews the plan"). A negation word negates only the
 * nearest following form, within 3 words in the same sentence; later forms count as affirmed.
 */
const CONTRA_STEMS = ['renew', 'charg', 'bill', 'cancel', 'includ', 'refund', 'apply', 'appl'];
export function selfContradicts(quotes: readonly string[]): boolean {
  const polarity = new Map<string, Set<boolean>>();
  for (const q of quotes) {
    for (const sentence of q.replace(/[’]/g, '\'').toLowerCase().split(/[.;:!?]+/)) {
      const words = sentence.match(/\p{L}+(?:'\p{L}+)?/gu) ?? [];
      // A negation applies only to the NEAREST following stem, within 3 words; it is then used up.
      let negAt = -1;
      words.forEach((w, i) => {
        if (negationCount(w) > 0) { negAt = i; return; }
        const stem = CONTRA_STEMS.find((s) => w.startsWith(s));
        if (!stem) return;
        const neg = negAt >= 0 && i - negAt <= 3;
        negAt = -1;
        const set = polarity.get(stem) ?? new Set<boolean>();
        set.add(neg);
        polarity.set(stem, set);
      });
    }
  }
  return [...polarity.values()].some((s) => s.size > 1);
}

function paraphraseOf(kind: string, f: Fact<unknown>, quotes: readonly string[]): string | null {
  if (f.kind === 'not_applicable') {
    switch (kind) {
      case 'recurring': return quotes.some((q) => NA_AUTO.test(q)) ? 'Does not renew automatically.' : 'Does not renew.';
      case 'fixedCharges': return 'No mandatory follow-on charges.';
      case 'extraFees': return includedSentence(quotes);
      case 'minimumTermPeriods': return 'No minimum term.';
      case 'exitFee': return 'No fee for leaving early.';
      case 'dueNow': return quotes.some((q) => TODAY.test(q)) ? 'Nothing is charged today.' : 'Nothing is due at purchase.';
      default: return null;
    }
  }
  if (!isDeterminate(f)) return null;
  const v = f.value as never;
  switch (kind) {
    case 'dueNow': return quotes.some((q) => TODAY.test(q)) ? `Charged today: ${fmtMoney(v)}.` : `Due at purchase: ${fmtMoney(v)}.`;
    case 'extraFees': return `Extra mandatory fees: ${fmtMoney(v)}.`;
    case 'quantity': return `Includes ${String(v)} unit${v === 1 ? '' : 's'}.`;
    case 'recurring': {
      const r = f.value as { amount: Money; period: Parameters<typeof fmtPeriod>[0] };
      return quotes.some((q) => AUTO.test(q)) ? `Renews automatically at ${fmtMoney(r.amount)} ${fmtPeriod(r.period)}.` : `Recurring charge: ${fmtMoney(r.amount)} ${fmtPeriod(r.period)}.`;
    }
    case 'fixedCharges': { const c = f.value as { amount: Money; count: number; period: Parameters<typeof fmtPeriod>[0] }; return `${c.count} more mandatory charge${c.count === 1 ? '' : 's'} of ${fmtMoney(c.amount)}, ${fmtPeriod(c.period)}.`; }
    case 'minimumTermPeriods': return `Minimum term: ${String(v)} billing periods.`;
    case 'exitFee': { const e = f.value as { kind: 'fixed'; amount: Money } | { kind: 'remaining_fraction'; num: number; den: number }; return e.kind === 'fixed' ? `Fee for leaving early: ${fmtMoney(e.amount)}.` : `Fee for leaving early: ${e.num}/${e.den} of the remaining charges in the minimum term.`; }
    case 'processing': { const p = f.value as { maxSec: string; maxClosed: boolean }; return `A cancellation can take up to ${fmtSeconds(p.maxSec)} to process.`; }
    case 'cutoff': return `Deadline to cancel: ${fmtTimeRef(f.value as TimeRef)}.`;
    case 'effectiveOn': case 'inclusivity': case 'accessEnd': { const p = readingPhrase(kind, f.value); return p ? `${capitalise(p)}.` : null; }
    case 'amount': return `Add-on price: ${fmtMoney(v)}.`;
    case 'optional': return f.value === true ? 'You can remove this add-on.' : f.value === false ? 'This add-on is required.' : null;
    default: return null;
  }
}

/** Deterministic restatement with doubt checks: negation parity (no double negatives) and exact, fail-closed typed-fact equality with the fact and every cited quote. */
export function plainLanguageView(offer: Offer, optionId?: string): PlainItem[] {
  const opt = optionId ?? offer.selectedOptionId;
  const items: PlainItem[] = [];
  for (const d of fieldDescriptors(offer)) {
    if (d.id.startsWith('option:') && !d.id.startsWith(`option:${opt}.`)) continue;
    // WP3 (F30): add-on terms are listed too — restated only under the same fail-closed checks,
    // otherwise shown as written (never silently dropped).
    const kind = fieldKindOf(d.id);
    const quotes = refsOf(d.fact);
    if (quotes.length === 0) {
      if (d.fact.kind === 'unknown') items.push({ key: d.id, topic: capitalise(fieldLabel(d.id, offer)), quotes, paraphrase: null, doubt: isHiddenNextToCited(d.fact) ? (isUnreadContent(d.fact) ? UNREAD_CONTENT_COPY : HIDDEN_NEXT_TO_CITED_COPY) : isStatedNotChecked(d.fact) ? STATED_NOT_CHECKED_COPY : isAbsenceNotConfirmed(d.fact) ? ABSENCE_NOT_CONFIRMED_COPY : 'Not stated on the page.' });
      continue;
    }
    const texts = quotes.map((q) => q.quote);
    let para = paraphraseOf(kind, d.fact, texts);
    let doubt: string | null = null;
    if (d.fact.kind === 'alternatives') doubt = 'The wording allows more than one reading, so only the original text is shown.';
    else if (d.fact.kind === 'conflict') doubt = 'The page says different things here, so only the original text is shown.';
    else if (para === null) doubt = 'Shown as written.';
    else if (selfContradicts(texts)) doubt = 'The quoted text both says and denies this, so only the original text is shown.';
    else {
      const qNeg = texts.map(negationCount);
      const pNeg = negationCount(para);
      if (qNeg.some((n) => n > 1) || pNeg > 1) doubt = 'The wording uses more than one negative, so only the original text is shown.';
      else if (qNeg.some((n) => n === 1) !== (pNeg === 1)) doubt = 'Our restatement could flip the meaning, so only the original text is shown.';
      else if (typedFactMismatch(kind, d.fact, texts, para, offer, d.id.startsWith('option:') ? opt : undefined) !== null) doubt = 'The quoted text says more than, or something different from, what we can restate exactly, so only the original text is shown.';
    }
    if (doubt) para = null;
    items.push({ key: d.id, topic: capitalise(fieldLabel(d.id, offer)), quotes, paraphrase: para, doubt });
  }
  return items;
}

// ── Before you pay (F35) ──────────────────────────────────────────────────────────────────────

export type BeforeYouPayView = {
  statements: string[];
  /** Null when stale or unavailable: no totals from an outdated or missing check. */
  cost: string | null;
  unknowns: string[];
  stale: boolean;
  staleText: string | null;
};

/**
 * Statement 3 when no checked exit window exists. The page's deadline is when cancellation must
 * take effect; it is never presented as the time to request by unless cancelling counts on request.
 */
function exitStatement(offer: Offer, mandatoryFollowOn: boolean, noRenewal: boolean): string {
  if (mandatoryFollowOn) return 'The follow-on charges are mandatory; cancelling isn’t modeled as avoiding them.';
  if (noRenewal) return 'Nothing renews, so there’s nothing to cancel, as the page shows it.';
  const c = offer.cancellation;
  const cut = isDeterminate(c.cutoff) ? fmtTimeRef(c.cutoff.value) : null;
  const proc = isDeterminate(c.processing) ? fmtSeconds(c.processing.value.maxSec) : null;
  if (!cut) return 'How and when to cancel isn’t stated clearly on the page.';
  if (isDeterminate(c.effectiveOn) && c.effectiveOn.value === 'request') return `To get out: cancelling counts when you request it, and the page’s deadline is ${cut}.`;
  if (isDeterminate(c.effectiveOn) && c.effectiveOn.value === 'completion') {
    return `The page’s deadline (${cut}) is when cancellation must take effect; it only takes effect once processed${proc ? `, which can take up to ${proc}` : ', and the processing time isn’t stated'}. Request well before it.`;
  }
  return `The page’s deadline is ${cut}, but it isn’t clear whether cancelling counts when you request it or only once processed${proc ? ` (processing can take up to ${proc})` : ''}, so the time you must request by isn’t known.`;
}

export function beforeYouPayView(args: { total: TrueTotal; offer: Offer; decision?: EngineDecision | null; exitPlan?: EngineDecision | null; stale?: boolean; unavailable?: boolean }): BeforeYouPayView {
  const { total: t, offer, decision, exitPlan } = args;
  if (args.unavailable === true || decision?.state === 'UNAVAILABLE') {
    return { statements: [], cost: null, unknowns: [], stale: false, staleText: 'We couldn’t check this page right now, so no summary is shown.' };
  }
  if (args.stale === true || decision?.state === 'STALE') {
    return { statements: [], cost: null, unknowns: [], stale: true, staleText: 'The page changed since this summary was made. Check the page again before paying.' };
  }
  const opt = optionOf(offer, t.optionId);
  const dueNowHidden = opt !== undefined && (isHiddenNextToCited(opt.dueNow) || isHiddenNextToCited(opt.extraFees) || offer.addOns.some((a) => a.initiallySelected && isHiddenNextToCited(a.amount)));
  const s1 = t.dueNow ? `Today you pay ${fmtMoney(t.dueNow)}.`
    : dueNowHidden ? `Can’t rely on today’s charge: ${pageWhy(opt?.dueNow)}.`
      : 'Today’s charge is unknown: part of it isn’t stated on the page.';
  let s2: string;
  const rec = opt?.recurring;
  const fx = opt?.fixedCharges;
  if (rec && isDeterminate(rec)) s2 = `Then it renews automatically at ${fmtMoney(rec.value.amount)} ${fmtPeriod(rec.value.period)}, first ${fmtTimeRef(rec.value.first)}, unless cancellation takes effect in time.`;
  else if (fx && isDeterminate(fx)) s2 = `You also commit to ${fx.value.count} more charge${fx.value.count === 1 ? '' : 's'} of ${fmtMoney(fx.value.amount)}, ${fmtPeriod(fx.value.period)}.`;
  else if (rec?.kind === 'not_applicable') s2 = 'It doesn’t renew.';
  else if (isHiddenNextToCited(rec)) s2 = `Can’t rely on whether it renews: ${pageWhy(rec)}.`;
  else s2 = 'Whether it renews isn’t stated clearly on the page.';
  const latest = latestRequestOf(exitPlan, undefined, { minutes: true });
  let s3: string;
  if (latest) s3 = latest.text;
  else {
    s3 = exitStatement(offer, fx !== undefined && isDeterminate(fx), rec?.kind === 'not_applicable');
  }
  const fromDecision = decision ? unknownFields(decision) : [];
  const costHidden = anyHidden([...t.unknowns, ...fromDecision], offer);
  return {
    statements: [s1, s2, s3],
    cost: t.projectedToHorizon ? `${fmtMoney(t.projectedToHorizon)} if you don’t cancel, up to ${fmtInstantUTC(t.horizon.to)}.`
      : t.projectedRange ? `${fmtMoney(t.projectedRange.min)} to ${fmtMoney(t.projectedRange.max)} if you don’t cancel, up to ${fmtInstantUTC(t.horizon.to)}.`
        // ADR-0010 hidden/unread branch first; WP3 (F31): never "Known minimum: unknown" in either branch.
        : costHidden ? (t.minimumCommitted ? `Unknown — can’t rely on some charges: ${pageWhy(firstHidden([...t.unknowns, ...fromDecision], offer))}. Known minimum: ${fmtMoney(t.minimumCommitted)}.`
          : `Unknown — can’t rely on some charges: ${pageWhy(firstHidden([...t.unknowns, ...fromDecision], offer))}. No total or minimum is shown.`)
          : t.minimumCommitted ? `Unknown — some charges aren’t stated clearly. Known minimum: ${fmtMoney(t.minimumCommitted)}.`
            : 'Unknown — some charges aren’t stated clearly. No total or minimum is shown.',
    unknowns: uniq(uniq([...t.unknowns, ...fromDecision]).sort().map((f) => fieldLabel(f, offer))),
    stale: false,
    staleText: null,
  };
}

// ── Expectations vs terms (F15) ───────────────────────────────────────────────────────────────

/**
 * Where a row's evidence comes from (F15/F25): 'page' — every ref resolves to page/merchant evidence;
 * 'user_report' — every ref is the user's own note; 'mixed' — both; 'unchecked' — some ref cannot be
 * resolved in this capture (or no registry was given); 'none' — the row cites no evidence.
 */
export type ExpectationBasis = 'page' | 'user_report' | 'mixed' | 'unchecked' | 'none';
export type ExpectationRow = {
  key: ConstraintId; requirement: string; status: 'consistent' | 'mismatch' | 'uncertain'; word: string; text: string;
  basis: ExpectationBasis;
  /** The engine's exact refs for this row only (never invented); rendered through EvidenceQuote. */
  quotes: QuoteRef[];
};

function basisOf(refs: readonly EvidenceRef[], registry?: ReadonlyMap<string, Evidence>): ExpectationBasis {
  if (refs.length === 0) return 'none';
  let page = 0, user = 0;
  for (const r of refs) {
    const ev = registry?.get(r.evidenceId);
    if (!ev) return 'unchecked';
    if (ev.sourceKind === 'user_report' || ev.captureMethod === 'user_report') user++; else page++;
  }
  return user === 0 ? 'page' : page === 0 ? 'user_report' : 'mixed';
}

const EXPECTATION_LEAD: Readonly<Record<ExpectationBasis, string>> = {
  page: 'The terms',
  user_report: 'Based on what you reported, the terms',
  mixed: 'Based on the page and what you reported, the terms',
  unchecked: 'We couldn’t check where some of the text behind this comes from. As modeled, the terms',
  none: 'As modeled, the terms',
};

/**
 * Only requirements the user actually set; never attributes intent to the merchant or the user.
 * F15: each row carries its own evidence, and says whose words it rests on — "the terms" alone only
 * when every ref resolves to the page; a user's own note is never presented as the merchant's.
 */
export function expectationsView(checks: readonly ExpectationCheck[], intent: Intent, state: DecisionState, registry?: ReadonlyMap<string, Evidence>): ExpectationRow[] {
  if (state === 'STALE' || state === 'UNAVAILABLE') return [];
  const set: Record<ConstraintId, boolean> = {
    currency: true, max_total: intent.maxTotal !== undefined, recurrence: true, quantity: intent.quantity !== undefined,
    access: intent.accessUntil !== undefined, max_exit_fee: intent.maxExitFee !== undefined,
  };
  return checks.filter((c) => set[c.constraintId]).map((c) => {
    const label = CONSTRAINT_LABELS[c.constraintId];
    const word = c.status === 'consistent' ? 'Consistent' : c.status === 'mismatch' ? 'Mismatch' : 'Unclear';
    const refs = c.refs ?? [];
    const basis = basisOf(refs, registry);
    const lead = EXPECTATION_LEAD[basis];
    const text = c.status === 'consistent' ? `${lead} are consistent with ${label} in every modeled case.`
      : c.status === 'mismatch' ? `${lead} conflict with ${label}.`
        : basis === 'page' || basis === 'none' ? `Whether ${label} holds depends on terms that are unclear or unresolved.`
          : `${lead.replace(/,? the terms$/, '.').replace(/ As modeled\.$/, '')} Whether ${label} holds depends on terms that are unclear or unresolved.`;
    return { key: c.constraintId, requirement: capitalise(label), status: c.status, word, text, basis, quotes: dedupeQuotes(refs.map((r) => ({ ...r, field: null, fieldLabel: null }))) };
  });
}

// ── Per-witness rows, ranked by consequence (F01) ─────────────────────────────────────────────

/**
 * The charge a witness's consequence involves, for ranking only: `unknown` is never 0 (it gates
 * any assurance and ranks first among rows of the same certainty), `none` is a non-monetary
 * conflict (quantity, currency, access, or no in-horizon charge).
 */
export type WitnessCharge = { kind: 'known'; money: Money } | { kind: 'unknown' } | { kind: 'none' };

export type WitnessRow = {
  key: string;
  constraintId: ConstraintId;
  definite: boolean;
  /** "Conflicts" (definite) or "May conflict" (rests on a reading or an unknown). */
  word: string;
  requirement: string;
  /** What differs from the user's plan in this case (plan edits and any modeled processing time). */
  changed: string;
  /** The consequence, from the same typed template as the conflict summary. */
  consequence: string;
  charge: WitnessCharge;
  /** This case's own evidence only: the quotes behind its charges and the facts its conflict rests on. */
  quotes: QuoteRef[];
  /** Readings and processing times this case assumes — labelled, never presented as the merchant's terms. */
  assumptions: string[];
};

export type WitnessRowsView = { rows: WitnessRow[]; note: string | null };

/** The plain list of what differs between a witness world's plan and the user's plan. */
function planChanges(p: Plan, base: Plan, offer?: Offer): string[] {
  const out: string[] = [];
  if (p.optionId !== base.optionId) out.push(`choosing ${optionLabel(offer, p.optionId)} instead of ${optionLabel(offer, base.optionId)}`);
  const label = (id: string) => offer?.addOns.find((a) => a.id === id)?.label ?? 'an add-on';
  for (const a of [...p.addOnIds].sort()) if (!base.addOnIds.includes(a)) out.push(`adding ${label(a)}`);
  for (const a of [...base.addOnIds].sort()) if (!p.addOnIds.includes(a)) out.push(`removing ${label(a)}`);
  if (p.purchaseAt !== base.purchaseAt) out.push(`buying at ${fmtInstantUTC(p.purchaseAt)}`);
  if (p.cancelRequestAt !== base.cancelRequestAt) {
    out.push(p.cancelRequestAt === null ? 'not cancelling' : base.cancelRequestAt === null ? `cancelling at ${fmtInstantUTC(p.cancelRequestAt)}`
      : `cancelling at ${fmtInstantUTC(p.cancelRequestAt)} instead of ${fmtInstantUTC(base.cancelRequestAt)}`);
  }
  return out;
}

/** Refs of one field as this world reads it: an ambiguous field contributes only its chosen wording reading. */
function worldFieldQuotes(field: string, w: EngineWorld, offer?: Offer): QuoteRef[] {
  const f = factOf(field, offer);
  if (!f) return [];
  let refs: readonly EvidenceRef[];
  if (f.kind === 'alternatives') {
    const cand = f.candidates.find((c) => c.altId === w.interpretation[field]);
    refs = cand && cand.source === 'wording' ? cand.refs : [];
  } else refs = refsOf(f);
  return refs.map((r) => ({ ...r, field, fieldLabel: fieldLabel(field, offer) }));
}

/** Which facts a conflict on `c` rests on, for this world's option. */
function constraintFields(c: ConstraintId, w: EngineWorld): string[] {
  const o = (k: string) => `option:${w.plan.optionId}.${k}`;
  const timing = w.plan.cancelRequestAt === null ? [] : ['cancellation.effectiveOn', 'cancellation.processing', 'cancellation.cutoff', 'cancellation.inclusivity'];
  switch (c) {
    case 'quantity': return [o('quantity')];
    case 'currency': return [o('dueNow'), o('recurring'), o('fixedCharges')];
    case 'access': return ['cancellation.accessEnd', ...timing];
    case 'recurrence': return [o('recurring'), ...timing];
    case 'max_exit_fee': return [o('exitFee'), o('minimumTermPeriods'), ...timing];
    case 'max_total': return [...Object.keys(w.interpretation), ...timing];
  }
}

function witnessCharge(c: ConstraintId, w: EngineWorld): WitnessCharge {
  const sum = (ids: (id: string) => boolean): WitnessCharge => {
    const fs = w.cashflows.filter((x) => ids(x.id));
    if (fs.length === 0) return { kind: 'none' };
    const cur = fs[0]?.amount?.currency;
    if (fs.some((x) => x.amount === null || x.amount.currency !== cur) || cur === undefined) return { kind: 'unknown' };
    return { kind: 'known', money: { currency: cur, minor: fs.reduce((s, x) => s + BigInt(x.amount?.minor ?? '0'), 0n).toString() } };
  };
  switch (c) {
    case 'max_total': return w.total ? { kind: 'known', money: w.total } : { kind: 'unknown' };
    case 'recurrence': return w.uncertainCharges.some((u) => u.id.includes('recurring')) ? { kind: 'unknown' } : sum((id) => id.includes('/recurring#'));
    case 'max_exit_fee':
      return w.exitFee.kind === 'known' ? { kind: 'known', money: w.exitFee.amount } : w.exitFee.kind === 'range' ? { kind: 'known', money: w.exitFee.hi }
        : w.exitFee.kind === 'unknown' ? { kind: 'unknown' } : { kind: 'none' };
    default: return { kind: 'none' };
  }
}

/**
 * Deterministic consequence order (F01): definite before conditional; then the charge involved —
 * unknown first (it is never 0 and could be any size), then known amounts in the intent's currency,
 * largest first (BigInt minor units), then known amounts in another currency (never converted:
 * grouped by currency code, largest first), then non-monetary conflicts; then the engine's
 * minimality metric (fewest edits, then time distance); then constraint id; then world id.
 */
export function compareWitnessRows(a: WitnessRow & { metric: { edits: number; deltaSec: string } }, b: WitnessRow & { metric: { edits: number; deltaSec: string } }, currency: string): number {
  if (a.definite !== b.definite) return a.definite ? -1 : 1;
  const cls = (x: WitnessCharge) => (x.kind === 'unknown' ? 0 : x.kind === 'known' ? (x.money.currency === currency ? 1 : 2) : 3);
  const ca = cls(a.charge), cb = cls(b.charge);
  if (ca !== cb) return ca - cb;
  if (a.charge.kind === 'known' && b.charge.kind === 'known') {
    if (a.charge.money.currency !== b.charge.money.currency) return a.charge.money.currency < b.charge.money.currency ? -1 : 1;
    const d = BigInt(b.charge.money.minor) - BigInt(a.charge.money.minor);
    if (d !== 0n) return d > 0n ? 1 : -1;
  }
  if (a.metric.edits !== b.metric.edits) return a.metric.edits - b.metric.edits;
  const dt = BigInt(a.metric.deltaSec) - BigInt(b.metric.deltaSec);
  if (dt !== 0n) return dt < 0n ? -1 : 1;
  if (a.constraintId !== b.constraintId) return a.constraintId < b.constraintId ? -1 : 1;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

export const WITNESS_NOTE_COMPLETE = 'Each case is the one nearest your plan for that requirement among the cases we modeled — not every possible case. Assumptions are ours, not the merchant’s terms.';
export const WITNESS_NOTE_CAPPED = 'We stopped before modeling every case (a limit was reached), so other cases may differ from these. Assumptions are ours, not the merchant’s terms.';

/**
 * F01: one row per engine witness — the changed condition, the consequence, that case's own
 * evidence and its labelled assumptions — ranked by consequence. Built only from the engine's
 * witnesses and worlds (never invents a case); empty when the decision is stale or unavailable.
 */
export function witnessRowsView(d: EngineDecision, offer?: Offer, intent?: Intent): WitnessRowsView {
  if (d.state === 'STALE' || d.state === 'UNAVAILABLE' || d.witnesses.length === 0) return { rows: [], note: null };
  const byId = new Map(d.worlds.map((w) => [w.worldId, w]));
  const rows: (WitnessRow & { metric: { edits: number; deltaSec: string } })[] = [];
  for (const x of d.witnesses) {
    const w = byId.get(x.worldId);
    if (!w) continue; // never a row for a case the engine did not model
    const base = d.planSearch?.baseline ?? w.plan;
    const changes = planChanges(w.plan, base, offer);
    const delay = w.processingSec !== null && w.processingSec !== '0' ? w.processingSec : null;
    const plan = changes.length > 0 ? capitalise(joinAnd(changes)) : 'Your plan as entered';
    const changed = delay ? `${plan}, if the merchant takes ${fmtSeconds(delay)} to process the cancellation.` : `${plan}.`;
    const assumptions: string[] = [];
    for (const k of Object.keys(w.interpretation).sort()) {
      const alt = w.interpretation[k] ?? '';
      const f = factOf(k, offer);
      const src = f?.kind === 'alternatives' ? f.candidates.find((c) => c.altId === alt)?.source : undefined;
      const how = src === 'wording' ? 'one way the page’s wording can be read' : 'a possibility the page doesn’t rule out';
      assumptions.push(`Assumed: ${readingText(k, alt, offer)} (${how}).`);
    }
    if (delay) assumptions.push(`Assumed: processing takes ${fmtSeconds(delay)} — a modeled time within what the page allows, not a time the merchant promised.`);
    const flowQuotes: QuoteRef[] = w.cashflows
      .filter((c) => x.constraintId === 'max_total' || (x.constraintId === 'recurrence' && c.id.includes('/recurring#')) || (x.constraintId === 'max_exit_fee' && c.id.endsWith('/exit_fee')))
      .flatMap((c) => c.refs.map((r) => ({ ...r, field: null, fieldLabel: c.label.toLowerCase() })));
    const quotes = dedupeQuotes([...constraintFields(x.constraintId, w).flatMap((f) => worldFieldQuotes(f, w, offer)), ...flowQuotes]);
    rows.push({
      key: `${x.constraintId}|${x.worldId}`,
      constraintId: x.constraintId,
      definite: x.definite,
      word: x.definite ? 'Conflicts' : 'May conflict',
      requirement: capitalise(CONSTRAINT_LABELS[x.constraintId]),
      changed,
      consequence: conflictSentence(x.constraintId, w, offer, intent),
      charge: witnessCharge(x.constraintId, w),
      quotes,
      assumptions,
      metric: { edits: x.metric.edits, deltaSec: x.metric.deltaSec },
    });
  }
  const currency = intent?.currency ?? '';
  rows.sort((a, b) => compareWitnessRows(a, b, currency));
  const capped = d.coverage.gaps.some((g) => g.kind === 'cap');
  const strip = (r: (typeof rows)[number]): WitnessRow => ({
    key: r.key, constraintId: r.constraintId, definite: r.definite, word: r.word, requirement: r.requirement, changed: r.changed,
    consequence: r.consequence, charge: r.charge, quotes: r.quotes, assumptions: r.assumptions,
  });
  return { rows: rows.map(strip), note: capped ? WITNESS_NOTE_CAPPED : WITNESS_NOTE_COMPLETE };
}
