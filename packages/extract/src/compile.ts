/**
 * Compiler (F25): validated proposal/claims + capture → domain Offer + Evidence registry.
 *
 * Fact mapping:
 *  - one agreed value (≥1 cite)         → observed, refs = every cite (≤8, with exact offsets)
 *  - ≥2 distinct values for one field   → conflict, refs from each side
 *  - no claim                           → unknown { missing: <field> }
 *  - evidenced absence                  → not_applicable with the cite:
 *      one-time purchase wording        → recurring, fixedCharges, minimumTermPeriods, exitFee n/a
 *      no-renewal wording               → recurring n/a only (a fixed series may still exist)
 *      "taxes and delivery included"    → extraFees n/a
 * Timing (calendar units, never converted):
 *  - trialDays n                        → recurring.first = after_purchase { calendar_day n }
 *  - deadline 'before_trial_end' / 'before_renewal' → cutoff = that same TimeRef, inclusivity
 *    'before' (the deadline quote literally says "before"); without deadline wording cutoff and
 *    inclusivity are unknown.
 *  - trialDays n + the page's absolute trial end in the option's scope ("ends on 3 Dec 2026, 17:41
 *    UTC", SP-4) → that instant (cited) for the first renewal and a trial-end cutoff, if it is not later
 *    than capture + n days and less than a day earlier; otherwise conflict. Date-only → relative.
 *  - a fixed series ("2 more boxes at $29.99 each, delivered weekly") needs its cadence in the
 *    cited series wording, or in a cadence statement with series wording in the same option scope
 *    (SP-2; all such statements must agree, each is cited); first charge = one cadence period after
 *    purchase (documented assumption, reported unsupported when the cadence came from another
 *    sentence or the page gives dates), unless the scope lists the series' dates spaced by the cadence
 *    and says each is charged on its ship date (then the first listed series date, absolute);
 *    no cadence → fixedCharges unknown.
 *  - processing "within N hours" → { maxSec: N×3600, maxClosed: true }.
 * optionsComplete is always false: a capture never proves every option was seen (WP3 confirmation
 * review: the positive completeness signal was dropped).
 * Claims are re-checked here (cite + re-derivation); anything failing is dropped, never trusted.
 * Possibly-hidden text in the block of, or next to, a cited snippet downgrades every fact citing it
 * to unknown (ADR-0010): dropping suspicious text never makes a fact more definite.
 */
import {
  EvidenceSchema, addDuration, calendarDays, calendarMonths, epochSec, isDeterminate, money, normalizeText, refsOf,
  type CaptureResult, type Cancellation, type ChargeSeries, type ExitFee, type Duration, type Evidence, type EvidenceRef, type Fact,
  type Instant, type Offer, type OfferAddOn, type OfferOption, type OfferProposal, type Recurrence, type SourceScope, type TimeRef,
} from '@sd/domain';
import { asClaims, distinctValues, valueKey, type ClaimSet, type Claims, type OptionClaims } from './claims.js';
import {
  deriveAbsence, deriveAddOnAppliesTo, deriveProcessingMaxHours, deriveTrialEndInstant, deriveZone, hasUnparsedRecurrence, type Absence, type Cadence, deriveSeriesCadence, isOneTimePurchaseQuote, sameValue,
  SERIES_CONTEXT_RE, chargedOnShipDate, instantsIn, stripSeriesCadence,
  type FieldId, type FieldValue, type Period,
} from './derive.js';
import { checkCite, groundValue, indexCapture, type CaptureIndex } from './evidence-index.js';
import { rulesClaims } from './rules.js';
import { ADDON_NAMES, BENIGN_SENTENCES, PLAN_LABELS } from './absence-allowlist.js';
import { buildScopes } from './scope.js';
import { HIDDEN_NEXT_TO_CITED, HIDDEN_NEXT_TO_CITED_REASON, PAGE_TEXT_NOT_READ, UNREAD_CONTENT_REASON, degradeAllFacts, hiddenTextCount, unreadContentCount } from './hidden-adjacency.js';
import { candidateQuotes, clauseContext, hasForeignCurrency, lc, moneyTokens, qualifierReason } from './text.js';
import type { Rejection } from './validate.js';

export type CompileContext = { now: Instant; merchantKey: string; zone: 'UTC' };
export type CompileResult = { offer: Offer; evidence: Evidence[]; unsupported: string[]; dropped: Rejection[] };

const MAX_REFS = 8;

/** Evidence keeps the origin only (data minimisation); the path stays in the capture. */
function originOf(url: string): string {
  try { const o = new URL(url).origin; return o === 'null' ? '' : o; } catch { return ''; }
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const usd = (amountText: string) => {
  const m = moneyTokens(`$${amountText}`).amounts[0];
  if (!m) throw new RangeError('unparseable validated amount');
  return money('USD', m.minor);
};

function refOf(c: { evidenceId: string; quote: string }, idx: CaptureIndex): EvidenceRef {
  const norm = idx.byId.get(c.evidenceId)?.norm ?? '';
  const start = norm.indexOf(c.quote);
  return start >= 0 ? { evidenceId: c.evidenceId, quote: c.quote, start, end: start + c.quote.length } : { evidenceId: c.evidenceId, quote: c.quote };
}

function refsOfClaims(idx: CaptureIndex, ...lists: Claims<FieldValue>[]): EvidenceRef[] {
  const out: EvidenceRef[] = [];
  const seen = new Set<string>();
  for (const c of lists.flat()) {
    const k = `${c.cite.evidenceId}\u0000${c.cite.quote}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(refOf(c.cite, idx));
  }
  return out.slice(0, MAX_REFS);
}

/** Conflict refs: first cite of each distinct value first (so every side is represented), then the rest. */
function conflictRefs(idx: CaptureIndex, cs: Claims<FieldValue>): EvidenceRef[] {
  const firsts = new Map<string, Claims<FieldValue>[number]>();
  for (const c of cs) if (!firsts.has(valueKey(c.value))) firsts.set(valueKey(c.value), c);
  return refsOfClaims(idx, [...firsts.values()], cs);
}

const unknownF = <T>(missing: string, reason = 'not stated on the captured page'): Fact<T> => ({ kind: 'unknown', missing, reason });
const conflictF = <T>(refs: EvidenceRef[], reason = 'captured text states different values'): Fact<T> =>
  (refs.length >= 2 ? { kind: 'conflict', refs, reason } : unknownF<T>('conflict', reason));

function factFrom<V extends FieldValue, T>(idx: CaptureIndex, cs: Claims<V>, missing: string, map: (v: V) => T): Fact<T> {
  const vals = distinctValues(cs);
  if (vals.length === 0) return unknownF(missing);
  if (vals.length > 1) return conflictF(conflictRefs(idx, cs as Claims<FieldValue>));
  return { kind: 'observed', value: map(vals[0] as V), refs: refsOfClaims(idx, cs as Claims<FieldValue>) };
}

/** Defensive re-check of every claim against the capture (cite + re-derivation). */
function recheck<T extends FieldValue>(field: FieldId, cs: Claims<T>, path: string, idx: CaptureIndex, dropped: Rejection[]): Claims<T> {
  return cs.filter((c) => {
    const g = groundValue(field, c.cite, idx);
    if (!g.ok) { dropped.push({ path, reason: g.reason }); return false; }
    if (!sameValue(field, g.value, c.value)) { dropped.push({ path, reason: 'value_not_derivable_from_quote' }); return false; }
    c.cite = g.cite;
    return true;
  });
}

function periodDuration(p: Exclude<Period, 'one_time'>): Recurrence['period'] {
  return p === 'year' ? { unit: 'calendar_year', n: 1 } : p === 'month' ? calendarMonths(1) : calendarDays(7);
}

/** Absolute trial end (SP-4): the TimeRef both the first renewal and a "before the trial ends" cutoff use. */
type TrialEnd = { kind: 'none' } | { kind: 'conflict'; refs: EvidenceRef[]; reason: string } | { kind: 'absolute'; at: Instant; cites: Claims<FieldValue> };
type BuiltOption = { option: OfferOption; trial: Claims<number>; recurringFromTrial: boolean; trialEnd: TrialEnd; absenceSentence: { term: boolean; fee: boolean } };

/** A quote in an option's scope (whole in-scope snippet, or inside its sentence run): verbatim, unique, visible. */
type ScopeQuote = { evidenceId: string; quote: string; norm: string };
function optionQuotes(ids: Iterable<string>, idx: CaptureIndex, inScope: (ev: string, q: string) => boolean): ScopeQuote[] {
  const out: ScopeQuote[] = [];
  for (const ev of new Set(ids)) {
    const e = idx.byId.get(ev);
    if (!e || e.snippet.visibility !== 'visible') continue;
    for (const q of candidateQuotes(e.snippet.text)) {
      const quote = normalizeText(q);
      if (!checkCite({ evidenceId: ev, quote }, idx).ok || !inScope(ev, quote)) continue;
      out.push({ evidenceId: ev, quote, norm: e.norm });
    }
  }
  return out;
}

type SeriesCadence = { cadence: Cadence; extra: Claims<FieldValue>; consumed: { evidenceId: string; quote: string }[] };
/**
 * Cadence for a fixed series (SP-2). In order:
 *  1. stated in the cited series wording itself ("then 2 more boxes …, delivered weekly");
 *  2. else a cadence clause in the series cites' own snippets, or a cadence STATEMENT elsewhere in the
 *     SAME option scope that ties it to the series (a unit or ship/deliver wording: "Boxes ship every
 *     2 weeks", "delivered at two-week intervals"). Every such statement in scope must give the same
 *     cadence (one value; disagreeing statements → 'mixed' → conflict); each statement is cited.
 * Only called when the series count and amount are each one evidenced value. The quotes whose cadence
 * was consumed are returned so their cadence phrase is not also reported as unparsed recurrence.
 */
function seriesCadence(cites: Claims<FieldValue>, scope: readonly ScopeQuote[]): SeriesCadence | 'none' | 'mixed' {
  const fromQuotes = new Map<string, Cadence>();
  const consumedQ: { evidenceId: string; quote: string }[] = [];
  for (const c of cites) { const d = deriveSeriesCadence(c.cite.quote); if (d.ok) { fromQuotes.set(`${d.value.unit}:${d.value.n}`, d.value); consumedQ.push(c.cite); } }
  const seriesEvs = new Set(cites.map((c) => c.cite.evidenceId));
  // Cadence statements in scope: shortest quote per (snippet, cadence value) — one statement per snippet and value.
  const best = new Map<string, { ev: string; q: string; cadence: Cadence }>();
  for (const sq of scope) {
    const d = deriveSeriesCadence(sq.quote);
    if (!d.ok || qualifierReason(sq.norm, sq.quote, false)) continue;
    if (!seriesEvs.has(sq.evidenceId) && !SERIES_CONTEXT_RE.test(lc(sq.quote))) continue;
    const k = `${sq.evidenceId}\u0000${d.value.unit}:${d.value.n}`;
    const cur = best.get(k);
    if (!cur || sq.quote.length < cur.q.length) best.set(k, { ev: sq.evidenceId, q: sq.quote, cadence: d.value });
  }
  const values = new Map<string, Cadence>(fromQuotes);
  for (const b of best.values()) values.set(`${b.cadence.unit}:${b.cadence.n}`, b.cadence);
  // Every cadence the scope states (in the series wording or elsewhere) must agree.
  if (values.size === 0) return 'none';
  if (values.size > 1) return 'mixed';
  const cadence = [...values.values()][0] as Cadence;
  const stmts = [...best.values()];
  const consumed = [...consumedQ, ...stmts.map((b) => ({ evidenceId: b.ev, quote: b.q }))];
  // Cadence stated in the series wording itself: no extra cite needed (and its timing is what the wording says).
  if (fromQuotes.size > 0) return { cadence, extra: [], consumed };
  return { cadence, extra: stmts.map((b) => ({ value: `${b.cadence.n}`, cite: { evidenceId: b.ev, quote: b.q }, source: 'rules' as const })), consumed };
}

/**
 * The series' own charge instants (SP-2), when the option's scope states them: a quote with series
 * wording ("Boxes ship every 2 weeks: 29 Nov …, 13 Dec … and 27 Dec …") listing `count` instants, or
 * `count + 1` (the first box, then the series), spaced exactly by the cadence, AND a statement that
 * each is charged on its ship date. The first series charge is then the page's instant (absolute),
 * not an assumed "one cadence after purchase". Anything else → null (timing stays an assumption).
 */
function seriesSchedule(scope: readonly ScopeQuote[], count: number, period: Duration): { first: Instant; cites: Claims<FieldValue> } | null {
  const charged = scope.filter((sq) => chargedOnShipDate(sq.quote) && !qualifierReason(sq.norm, sq.quote, false));
  if (charged.length === 0 || count < 1) return null;
  const best = new Map<string, { ev: string; q: string }>();
  for (const sq of scope) {
    if (!SERIES_CONTEXT_RE.test(lc(sq.quote)) || qualifierReason(sq.norm, sq.quote, false)) continue;
    const ins = instantsIn(sq.quote);
    if (!ins || (ins.length !== count && ins.length !== count + 1)) continue;
    let spaced = true;
    for (let i = 0; i + 1 < ins.length; i++) if (addDuration(ins[i] as Instant, period, 'UTC') !== ins[i + 1]) spaced = false;
    if (!spaced) continue;
    const first = ins[ins.length - count] as string;
    const cur = best.get(first);
    if (!cur || sq.quote.length < cur.q.length) best.set(first, { ev: sq.evidenceId, q: sq.quote });
  }
  if (best.size !== 1) return null;
  const [first, b] = [...best.entries()][0] as [string, { ev: string; q: string }];
  const shortestCharged = charged.reduce((a, c) => (c.quote.length < a.quote.length ? c : a));
  return {
    first: first as Instant,
    cites: [{ value: first, cite: { evidenceId: b.ev, quote: b.q }, source: 'rules' }, { value: true, cite: { evidenceId: shortestCharged.evidenceId, quote: shortestCharged.quote }, source: 'rules' }],
  };
}

/** The series' cadence when its count and amount are each one evidenced value (else nothing is consumed). */
function seriesFor(o: OptionClaims, scope: readonly ScopeQuote[]): SeriesCadence | 'none' | 'mixed' | null {
  const counts = distinctValues(o.fixedChargeCount);
  const amts = distinctValues(o.fixedChargeAmount);
  if (counts.length !== 1 || amts.length !== 1 || counts[0] === 0) return null;
  return seriesCadence([...o.fixedChargeCount, ...o.fixedChargeAmount] as Claims<FieldValue>, scope);
}

/**
 * Absolute trial end stated in the option's scope (SP-4), checked against the stated trial length:
 * it may not be LATER than capture + N calendar days (that would silently move the renewal and the
 * cutoff later than the stated length allows) nor a day or more earlier (the page then disagrees with
 * itself). Agreement → the page's instant (it is at most the capture-to-page clock lag earlier, the
 * conservative side); disagreement or several stated instants → conflict.
 */
function trialEndOf(trial: Claims<number>, scope: readonly ScopeQuote[], idx: CaptureIndex, capturedAt: Instant): TrialEnd {
  const days = distinctValues(trial);
  if (days.length !== 1) return { kind: 'none' };
  const best = new Map<string, { ev: string; q: string; at: string }>();
  for (const sq of scope) {
    const d = deriveTrialEndInstant(sq.quote);
    if (!d.ok || qualifierReason(sq.norm, sq.quote, false)) continue;
    const k = `${sq.evidenceId}\u0000${d.value}`;
    const cur = best.get(k);
    if (!cur || sq.quote.length < cur.q.length) best.set(k, { ev: sq.evidenceId, q: sq.quote, at: d.value });
  }
  if (best.size === 0) return { kind: 'none' };
  const cites: Claims<FieldValue> = [...best.values()].map((b) => ({ value: b.at, cite: { evidenceId: b.ev, quote: b.q }, source: 'rules' as const }));
  const ats = distinctValues(cites);
  if (ats.length > 1) return { kind: 'conflict', refs: conflictRefs(idx, cites), reason: 'the page states different trial end times' };
  const at = ats[0] as Instant;
  const rel = epochSec(addDuration(capturedAt, calendarDays(days[0] as number), 'UTC'));
  const abs = epochSec(at);
  if (abs > rel || abs <= rel - 86_400n) {
    return { kind: 'conflict', refs: refsOfClaims(idx, cites, trial as Claims<FieldValue>), reason: 'the stated trial end does not match the stated trial length' };
  }
  return { kind: 'absolute', at, cites };
}

/**
 * F10 scoped, evidenced rules for a stated minimum term and an "X% of the remaining charges" exit
 * fee (finite wording, digits only, option scope only, hedged / negated / scoped / other-conditional
 * wording skipped):
 *  - "12-month minimum term", "minimum term of 12 months", "Minimum term: 12 months" (also years).
 *    Converted to billing periods only when the option's recurrence is determinate and the units
 *    divide exactly (months ↔ monthly, years ↔ yearly, 12·k months ↔ yearly); else unknown.
 *  - "… an exit fee of 50% of the remaining monthly charges" → remaining_fraction 50/100 (reduced),
 *    rounding not evidenced (the engine then uses a floor..ceil range). The fee is observed only
 *    when the same sentence ties it to the minimum term ("if you cancel before the minimum term
 *    ends", "during the minimum term"); a fee with any other or no stated trigger stays unknown.
 *  - several sentences stating different values → conflict.
 */
const TERM_RES: readonly [RegExp, 'month' | 'year'][] = [
  [/\b(\d{1,2})[- ]month minimum (?:term|commitment|contract)\b/, 'month'],
  [/\bminimum (?:term|commitment|contract)(?: of|:| is)? (\d{1,2}) months?\b/, 'month'],
  [/\b(\d)[- ]year minimum (?:term|commitment|contract)\b/, 'year'],
  [/\bminimum (?:term|commitment|contract)(?: of|:| is)? (\d) years?\b/, 'year'],
];
const FEE_RE = /\b(?:exit|cancellation|early[- ](?:exit|termination|cancellation)|termination) fee (?:of|equal to|is) (\d{1,3})% of (?:the |your )?remaining (?:monthly |yearly |annual )?(?:charges|payments)\b/;
/** "Cancelling early costs 50% of the remaining monthly charges": "early" is read as "before the minimum term ends" ONLY when the same option scope states a minimum term. */
const FEE_EARLY_RE = /\b(?:cancell?ing|if you cancel|when you cancel) early,? (?:costs|you pay|will cost) (\d{1,3})% of (?:the |your )?remaining (?:monthly |yearly |annual )?(?:charges|payments)\b/;
export const MIN_TERM_TRIGGER_RE = /\b(?:if|when) you cancel (?:before|during|within) (?:the end of )?(?:the|your) minimum (?:term|commitment|contract)(?: ends)?\b|\b(?:before|during|within) (?:the end of )?(?:the|your) minimum (?:term|commitment|contract)(?: ends)?\b/;
const HEDGE_RE = /\b(?:may|might|could|up to|at our discretion|typically|usually|generally|approximately|about)\b/;
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

type TermClaim = { value: string; cite: { evidenceId: string; quote: string } };
function shortestPerValue(xs: { ev: string; q: string; v: string }[]): TermClaim[] {
  const best = new Map<string, { ev: string; q: string; v: string }>();
  for (const x of xs) { const k = `${x.ev}\u0000${x.v}`; const cur = best.get(k); if (!cur || x.q.length < cur.q.length) best.set(k, x); }
  return [...best.values()].map((b) => ({ value: b.v, cite: { evidenceId: b.ev, quote: b.q } }));
}

/**
 * `untiedFee`: fee wording that is hedged, qualified or not tied to the minimum term (it may apply outside it).
 * `feeSentences` / `termSentences`: keys (evidenceId + NUL + sentence) of the accepted statements.
 * Round 4: whatever this reads is recorded as stated-but-not-checked (unknown) by compileOffer; only a
 * conflict, or a conflict with an evidenced absence, survives as such. Never used for a definite total.
 */
export type TermFacts = {
  minimumTermPeriods: Fact<number> | null; exitFee: Fact<ExitFee> | null; untiedFee: boolean; feeSentences: Set<string>; termSentences: Set<string>;
};

/** Minimum-term and exit-fee facts from the option's own scope (null = no such wording found). */
/** The whole sentence around a quote in its snippet (bounded by . ! ? only, so ";" / "," cannot hide a rider). */
function sentenceAround(norm: string, quote: string): string {
  const at = norm.indexOf(quote);
  if (at < 0) return quote.replace(/[.!?]+$/, '');
  // Sentence ends: . ! ? followed by whitespace or the end ("$20.00" and "3.5" never split a sentence).
  let start = 0;
  for (const m of norm.matchAll(/[.!?]+(?=\s|$)/g)) {
    const end = (m.index ?? 0) + m[0].length;
    if (end > at) return norm.slice(start, m.index).trim();
    start = end;
  }
  return norm.slice(start).trim().replace(/[.!?]+$/, '');
}

/**
 * WP3 review (blocking 1 and 3): finite allowlist of the exact accepted sentence shapes. Every word of
 * the sentence must be in the list (or the option's own label), numbers must be exactly the stated
 * value, and any currency sign, comparator or rider ("whichever is greater", "plus a $25 fee", "with a
 * minimum fee", "plus applicable taxes", "New customers have …", "… or a 12-month …") rejects it.
 */
const TERM_WORDS = new Set('the this your our plan membership subscription has have is a an of with minimum term commitment contract month months year years there it its'.split(' '));
const FEE_WORDS = new Set('if when you cancel cancelling canceling before during within the end of your our minimum term commitment contract ends an a early exit cancellation termination fee is charged applies apply due will be pay payable equal to remaining monthly yearly annual charges payments in costs cost left'.split(' '));
function sentenceShapeOk(sentence: string, allowed: ReadonlySet<string>, label: ReadonlySet<string>, numbers: ReadonlySet<string>): boolean {
  const t = lc(sentence);
  if (/[$€£¥₹]|\b(?:usd|eur|gbp|inr|jpy)\b/.test(t)) return false;
  const nums = t.match(/\d+(?:[.,]\d+)?/g) ?? [];
  if (nums.some((n) => !numbers.has(n))) return false;
  const words = t.replace(/\d+(?:[.,]\d+)?/g, ' ').replace(/%/g, ' ').match(/[a-z]+/g) ?? [];
  return words.every((w) => allowed.has(w) || label.has(w));
}
/**
 * The fee sentence minus its trigger and its matched fee span may contain only connective words:
 * "…50% of the remaining monthly charges, you pay the remaining monthly charges" (a second fee in
 * allowlisted words) is rejected.
 */
const FEE_RESIDUAL_WORDS = new Set('you pay an a the is charged applies apply due will be in of minimum term then payable early'.split(' '));
function feeResidualOk(sentence: string, matched: string): boolean {
  const rest = sentence.replace(matched, ' ').replace(new RegExp(MIN_TERM_TRIGGER_RE.source, 'g'), ' ').replace(/\b(?:if|when) you cancel early\b/g, ' ');
  return (rest.match(/[a-z]+/g) ?? []).every((w) => FEE_RESIDUAL_WORDS.has(w));
}

/** Any other fee with an amount stated in the option's scope may apply on cancellation: the fee is open. */
const OTHER_FEE_RE = /^(?=[^.!?]*\b(?:cancel\w*|exit|early|leav\w*|terminat\w*|quit\w*)\b)(?:[^.!?]*\b(?:admin(?:istration|istrative)?|processing|handling|service|cancellation|exit|termination|early[- ]\w+) (?:fee|charge)\b[^.!?]*[$€£]\s?\d|[^.!?]*[$€£]\s?\d[^.!?]*\b(?:admin(?:istration|istrative)?|processing|handling|cancellation|exit|termination) (?:fee|charge)\b)/;

export function termFacts(scope: readonly ScopeQuote[], idx: CaptureIndex, recurring: Fact<Recurrence>, labelText = ''): TermFacts {
  const terms: { ev: string; q: string; v: string }[] = [];
  const fees: { ev: string; q: string; v: string }[] = [];
  const earlyFees: { ev: string; q: string; v: string }[] = [];
  let untiedFee = false;
  const rejectedTerms = new Set<string>();
  const feeSentences = new Set<string>();
  const termSentences = new Set<string>();
  let otherFee = false;
  const label = new Set(lc(labelText).match(/[a-z]+/g) ?? []);
  for (const sq of scope) {
    const t = lc(sq.quote);
    const sentence = sentenceAround(sq.norm, sq.quote);
    if (OTHER_FEE_RE.test(lc(sentence))) { untiedFee = true; otherFee = true; }
    const f = FEE_RE.exec(t);
    if (f) {
      const pct = Number(f[1]);
      const around = lc(sentence);
      // Anything but a clean, unhedged fee tied to the minimum term, in an allowed sentence shape, is an open fee.
      if (pct < 1 || pct > 100 || HEDGE_RE.test(around) || !MIN_TERM_TRIGGER_RE.test(around)
        || qualifierReason(sq.norm, sq.quote, false, false, false, MIN_TERM_TRIGGER_RE)
        || !sentenceShapeOk(sentence, FEE_WORDS, label, new Set([String(pct)])) || !feeResidualOk(around, f[0])) untiedFee = true;
      else { const g = gcd(pct, 100); fees.push({ ev: sq.evidenceId, q: sq.quote, v: `${pct / g}/${100 / g}` }); feeSentences.add(`${sq.evidenceId}\u0000${sentence}`); }
    }
    const fe = f ? null : FEE_EARLY_RE.exec(t);
    if (fe) {
      const pct = Number(fe[1]);
      const around = lc(sentence);
      const EARLY = /\b(?:if|when) you cancel early\b/;
      if (pct < 1 || pct > 100 || HEDGE_RE.test(around) || qualifierReason(sq.norm, sq.quote, false, false, false, EARLY)
        || !sentenceShapeOk(sentence, FEE_WORDS, label, new Set([String(pct)])) || !feeResidualOk(around, fe[0])) untiedFee = true;
      else { const g = gcd(pct, 100); earlyFees.push({ ev: sq.evidenceId, q: sq.quote, v: `${pct / g}/${100 / g}` }); feeSentences.add(`${sq.evidenceId}\u0000${sentence}`); }
    }
    if (/\bno minimum\b|\bwithout (?:a )?minimum\b/.test(t)) continue;
    // Every term value in the sentence (matchAll): two values in one sentence ("24-month … or a 12-month …") → conflict.
    const found: { n: number; unit: 'month' | 'year' }[] = [];
    for (const [re, unit] of TERM_RES) {
      for (const m of lc(sentence).matchAll(new RegExp(re.source, 'g'))) {
        found.push({ n: Number(m[1]), unit });
      }
    }
    if (found.length === 0) continue;
    const ownHit = TERM_RES.some(([re]) => re.test(t));
    if (!ownHit) continue;
    const values = new Set(found.map((x) => `${x.n}:${x.unit}`));
    if (HEDGE_RE.test(lc(sentence)) || qualifierReason(sq.norm, sq.quote, false)
      || !sentenceShapeOk(sentence, TERM_WORDS, label, new Set(found.map((x) => String(x.n))))) { for (const v of values) rejectedTerms.add(v); continue; }
    for (const v of values) if (Number(v.split(':')[0]) >= 1) terms.push({ ev: sq.evidenceId, q: sq.quote, v });
    termSentences.add(`${sq.evidenceId}\u0000${sentence}`);
  }
  // "early" is tied to the minimum term only when this scope states one; otherwise the fee is open.
  if (earlyFees.length > 0) { if (terms.length > 0) fees.push(...earlyFees); else untiedFee = true; }
  const termClaims = shortestPerValue(terms);
  const feeClaims = shortestPerValue(fees);
  const refs = (cs: TermClaim[]): EvidenceRef[] => cs.map((c) => refOf(c.cite, idx)).slice(0, MAX_REFS);

  let minimumTermPeriods: Fact<number> | null = null;
  const tv = [...new Set(termClaims.map((c) => c.value))];
  // A term statement in a rejected shape (audience-scoped, alternatives, riders) keeps the term open,
  // unless it only restates the same value as a clean statement (e.g. "$20.00/month, 12-month minimum term").
  const termOpen = rejectedTerms.size > 0 && (tv.length === 0 || [...rejectedTerms].some((v) => !tv.includes(v)));
  if (termOpen && tv.length <= 1) minimumTermPeriods = unknownF('minimumTermPeriods', 'a minimum term is stated with a condition, audience or alternative that is not modelled');
  else if (tv.length > 1) minimumTermPeriods = conflictF(refs(termClaims), 'the page states different minimum terms');
  else if (tv.length === 1) {
    const [nStr, unit] = (tv[0] as string).split(':') as [string, 'month' | 'year'];
    const n = Number(nStr);
    const per = isDeterminate(recurring) ? recurring.value.period : null;
    let periods: number | null = null;
    if (per && per.unit === 'calendar_month' && per.n === 1) periods = unit === 'month' ? n : n * 12;
    else if (per && per.unit === 'calendar_year' && per.n === 1) periods = unit === 'year' ? n : n % 12 === 0 ? n / 12 : null;
    minimumTermPeriods = periods === null
      ? unknownF('minimumTermPeriods', 'the minimum term is not stated in whole billing periods of a known recurrence')
      : { kind: 'observed', value: periods, refs: refs(termClaims) };
  }

  let exitFee: Fact<ExitFee> | null = null;
  const fv = [...new Set(feeClaims.map((c) => c.value))];
  // Another fee with an amount in the option's scope may be charged on cancellation too: never definite.
  if (otherFee) exitFee = unknownF('exitFee', 'another cancellation-related fee is stated next to it');
  else if (fv.length > 1) exitFee = conflictF(refs(feeClaims), 'the page states different exit fees');
  else if (fv.length === 1) {
    const [num, den] = (fv[0] as string).split('/').map(Number) as [number, number];
    exitFee = { kind: 'observed', value: { kind: 'remaining_fraction', num, den }, refs: refs(feeClaims) };
  } else if (untiedFee) exitFee = unknownF('exitFee', 'an exit fee is stated without a definite trigger tied to the minimum term');
  return { minimumTermPeriods, exitFee, untiedFee, feeSentences, termSentences };
}

/**
 * WP3 confirmation review (integrator decision 2/3): scope-wide fail-closed guards. A remaining-fraction
 * fee or a minimum term is definite only when NO other sentence in the option's scope carries a signal
 * that could change it. Exempt: the accepted fee/term sentences themselves and the sentences the
 * deterministic rules already read as this option's price, schedule, total or cancellation terms.
 *  - fee: the accepted sentence states the fraction exactly once and its period word ("monthly",
 *    "yearly"/"annual") matches the plan's cadence; no other sentence has an amount, a percentage, a
 *    digit, a number word, a cost word (cost, pay, charge, fee, plus, also, extra, in addition, double)
 *    or a footnote marker; and no "no cancellation fee" style statement sits next to fee wording.
 *  - term: no other sentence speaks of a term, commitment, contract, minimum or "at least" with a
 *    number or a duration word.
 */
const FEE_MENTION_RE = /\b(?:fee|fees|cost|costs|penalty)\b[^.!?]*\b(?:cancel\w*|early|terminat\w*|leav\w*)\b|\b(?:cancel\w*|early|terminat\w*|leav\w*)\b[^.!?]*\b(?:fee|fees|cost|costs|penalty)\b/;
const NO_FEE_RE = /\bno (?:cancellation|exit|early[- ](?:exit|termination|cancellation)|termination) fee\b|\bthere is no (?:cancellation |exit |termination )?fee\b/;

/** Reason recorded when the rules read a minimum term or exit fee from the page (round-4 decision). */
export const STATED_NOT_CHECKED = 'stated on the page but not checked: a term or fee read from page text is never used for a definite total';

/**
 * WP3 round 7 (B1, integrator decision — a CLOSED rule): an evidenced "no minimum term" /
 * "no cancellation fee" stays not_applicable only if EVERY visible in-scope sentence is one of:
 *  (a) the absence sentence itself, exactly;
 *  (b') a whole sentence matching a closed template (isRestatement) whose every slot equals an
 *       accepted value; a template with an amount never counts under a cancellation / fees heading;
 *  (c) an exact whole-sentence entry of the reviewed BENIGN_SENTENCES allowlist.
 * Whether a rule cited the sentence is irrelevant. Any other sentence, whatever its words, leaves the
 * absence unconfirmed (ABSENCE_NOT_CONFIRMED): an unknown sentence can only remove assurance.
 */
export const ABSENCE_NOT_CONFIRMED = 'absence not confirmed: other text on the page was not checked against it';
/** Accepted values a whole-sentence restatement may repeat (each slot is bound to an accepted fact). */
export type AcceptedPlan = { label: string; minor: string; unit: 'month' | 'year' };
export type AcceptedValues = { plans: readonly AcceptedPlan[]; processingHours: ReadonlySet<number>; dueNow: ReadonlySet<string>; addOnsAll: readonly { label: string; minor: string }[]; addOns: readonly { label: string; minor: string }[]; trialDays: ReadonlySet<number>; instantsMin: ReadonlySet<number>; instantsDay: ReadonlySet<number>; labels: readonly string[] };
const stripEnd = (t: string) => t.trim().replace(/[.!?]+$/, '').trim();
const reEsc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DATE = String.raw`((?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) )?\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}(?:, \d{2}:\d{2} UTC)?)`;
const MONEY = String.raw`\$(\d{1,6}\.\d{2})`;
/**
 * A strict date — "Fri 4 Dec 2026, 18:07 UTC" (equal to an accepted instant to the minute) or
 * "[Fri ]4 Dec 2026" (equal to an accepted instant's UTC day) — with the weekday checked if given.
 */
function acceptedDate(d: string | undefined, acc: AcceptedValues): boolean {
  const m = /^(?:(\w{3}) )?(\d{1,2}) (\w{3}) (\d{4})(?:, (\d{2}):(\d{2}) UTC)?$/.exec(d ?? '');
  if (!m) return false;
  const mon = MON.indexOf(m[3] as string);
  if (mon < 0) return false;
  const day = Date.UTC(Number(m[4]), mon, Number(m[2]));
  const dt = new Date(day);
  if (dt.getUTCDate() !== Number(m[2]) || (m[1] !== undefined && DOW[dt.getUTCDay()] !== m[1])) return false;
  if (m[5] === undefined) return acc.instantsDay.has(Math.floor(day / 86_400_000));
  return acc.instantsMin.has(Math.floor((day + (Number(m[5]) * 60 + Number(m[6])) * 60_000) / 60_000));
}
function wellFormedDate(d: string | undefined): boolean {
  const m = /^(?:(\w{3}) )?(\d{1,2}) (\w{3}) (\d{4})(?:, (\d{2}):(\d{2}) UTC)?$/.exec(d ?? '');
  if (!m) return false;
  const mon = MON.indexOf(m[3] as string);
  const dt = new Date(Date.UTC(Number(m[4]), mon, Number(m[2])));
  return mon >= 0 && dt.getUTCDate() === Number(m[2]) && (m[1] === undefined || DOW[dt.getUTCDay()] === m[1]) && (m[5] === undefined || (Number(m[5]) < 24 && Number(m[6]) < 60));
}
const planOf = (acc: AcceptedValues, amount: string | undefined, unit: string | undefined, label?: string): boolean => {
  const a = moneyTokens(`$${amount ?? ''}`).amounts;
  return a.length === 1 && !!a[0] && acc.plans.some((p) => p.minor === a[0]?.minor && p.unit === unit && (label === undefined || (PLAN_LABELS.has(label) && (p.label === label || p.label.endsWith(` ${label}`)))));
};
/**
 * Closed whole-sentence restatement templates (round 6, rule (b)). Every slot must equal an accepted
 * value: the amount and period of ONE accepted plan (and that plan's label where named), an accepted
 * trial length, and dates equal to an accepted instant. Nothing else in the sentence may vary.
 */
/**
 * Closed whole-sentence templates (round 7, rule (b')). Every slot must equal an accepted value: the
 * amount and period of ONE accepted plan (and that plan's label where named), an accepted trial length,
 * the accepted processing bound, and dates equal to an accepted instant. Nothing else in the sentence
 * may vary. `allowMoney` is false for a snippet under a cancellation / fees heading: a price restatement
 * there never counts.
 */
export function isRestatement(sentence: string, acc: AcceptedValues, allowMoney = true): boolean {
  const t = sentence.trim();
  // A label on its own: a single-word plan label of an accepted plan ("Annual"), or an add-on label of the
  // exact form "Add <name> — $X/(month|year)" with X that add-on's accepted amount and a plain-word name.
  // Labels come from the page, so any other label text is NOT accepted (a rider can sit in a label).
  if (PLAN_LABELS.has(t) && acc.plans.some((p) => p.label === t)) return true;
  // ---- templates without an amount ----
  let m = /^(?:Start with an? )?(\d{1,3})-day free trial\.?$/u.exec(t);
  if (m) return acc.trialDays.has(Number(m[1]));
  m = new RegExp(String.raw`^(?:Free trial: )?(\d{1,3}) days, ends ${DATE}$`, 'u').exec(t);
  if (m) return acc.trialDays.has(Number(m[1])) && acceptedDate(m[2], acc);
  m = new RegExp(String.raw`^Your free (\d{1,3})-day trial (?:ends|finishes) on ${DATE}\.?$`, 'u').exec(t);
  if (m) return acc.trialDays.has(Number(m[1])) && acceptedDate(m[2], acc);
  // The demo store's processing-bound wordings (scenarios.ts PROCESSING w1, promise pages): N = the accepted bound.
  m = /^(?:Cancellation requests are processed within|We handle each cancellation request in no more than) (\d{1,4}) hours\.$|^Cancellation requests may take up to (\d{1,4}) hours to process\.$/u.exec(t);
  if (m) return acc.processingHours.has(Number(m[1] ?? m[2]));
  // "Order date: <date>" is the store clock's display, not a term: any well-formed date in exactly this frame
  // (binding it to the capture minute made the outcome depend on how long a capture took).
  m = new RegExp(String.raw`^Order date: ${DATE}$`, 'u').exec(t);
  if (m) return wellFormedDate(m[1]);
  // The store's add-on hint: only when an accepted recurring (each-charge) add-on is on the page.
  m = /^Billed today and every (month|year) until removed\.$/u.exec(t);
  if (m) return acc.addOns.length > 0;
  if (!allowMoney) return false;
  // Add-on label "Add <name> — $X/(month|year)": the name must be a reviewed ADDON_NAMES entry and X that add-on's amount.
  {
    const am = /^Add (.+) — \$(\d{1,6}\.\d{2})\/(?:month|year)$/u.exec(t);
    if (am) { const minor = moneyTokens(`$${am[2] ?? ''}`).amounts[0]?.minor; return ADDON_NAMES.has(am[1] ?? '') && acc.addOnsAll.some((a) => a.label === t && a.minor === minor); }
  }
  // ---- templates with an amount (never under a cancellation / fees heading) ----
  // A plan may be named by its full label or a whole-word suffix of it ("your Basic plan" for "… Basic").
  const suffixes = (l: string): string[] => { const w = l.split(' '); return w.map((_, k) => w.slice(k).join(' ')); };
  const L = acc.plans.flatMap((p) => suffixes(p.label)).filter((l) => PLAN_LABELS.has(l)).map(reEsc).join('|') || '(?!)';
  m = new RegExp(String.raw`^(?:(${L}): )?${MONEY}(?:/| per )(month|year)\.?$`, 'u').exec(t);
  if (m) return planOf(acc, m[2], m[3], m[1]);
  m = new RegExp(String.raw`^(\d{1,3})-day free trial, then ${MONEY}/(month|year)$`, 'u').exec(t);
  if (m) return acc.trialDays.has(Number(m[1])) && planOf(acc, m[2], m[3]);
  m = new RegExp(String.raw`^(?:After the trial: )?${MONEY} per (month|year), first charge ${DATE}$`, 'u').exec(t);
  if (m) return planOf(acc, m[1], m[2]) && acceptedDate(m[3], acc);
  m = new RegExp(String.raw`^Unless you cancel before then, your (${L}) plan renews automatically: you will be charged ${MONEY} on ${DATE} and every (month|year) after that(?: \(next: ${DATE}\))?\.$`, 'u').exec(t);
  if (m) return planOf(acc, m[2], m[4], m[1]) && acceptedDate(m[3], acc) && (m[5] === undefined || acceptedDate(m[5], acc));
  // The demo store's own same-meaning paraphrase of that renewal sentence (scenarios.ts, paraphrase preset).
  m = new RegExp(String.raw`^If you have not cancelled before then, the (${L}) plan starts on its own: ${MONEY} is charged on ${DATE} and again each (month|year)(?: \(next: ${DATE}\))?\.$`, 'u').exec(t);
  if (m) return planOf(acc, m[2], m[4], m[1]) && acceptedDate(m[3], acc) && (m[5] === undefined || acceptedDate(m[5], acc));
  // Due-now restatement: "Due today[:] $X" / "$X today" with X an accepted due-now amount.
  m = /^(?:Due today:? \$(\d{1,6}\.\d{2})|\$(\d{1,6}\.\d{2}) today)$/u.exec(t);
  if (m) { const minor = moneyTokens(`$${m[1] ?? m[2] ?? ''}`).amounts[0]?.minor; return minor !== undefined && acc.dueNow.has(minor); }
  // Summary line "<name>: $X today": a plan label with an accepted due now, or an accepted add-on "Add <name> — $X/…".
  m = /^(.+): \$(\d{1,6}\.\d{2}) today$/u.exec(t);
  if (m) {
    const minor = moneyTokens(`$${m[2] ?? ''}`).amounts[0]?.minor;
    if (minor !== undefined && PLAN_LABELS.has(m[1] ?? '') && acc.plans.some((p) => p.label === m?.[1]) && acc.dueNow.has(minor)) return true;
    return ADDON_NAMES.has(m[1] ?? '') && acc.addOnsAll.some((a) => a.minor === minor && new RegExp(String.raw`^Add ${reEsc(m?.[1] ?? '')} — \$${reEsc(m?.[2] ?? '')}/(?:month|year)$`, 'u').test(a.label));
  }
  // Price list: every item "<label> $X per (month|year)" must be ONE accepted plan or add-on price.
  m = /^Prices are in US dollars \(USD\): (.+)\.$/u.exec(t);
  if (m) return (m[1] ?? '').split('; ').every((item) => {
    const im = /^(.+) \$(\d{1,6}\.\d{2}) per (month|year)$/u.exec(item);
    if (!im) return false;
    const minor = moneyTokens(`$${im[2] ?? ''}`).amounts[0]?.minor;
    return (PLAN_LABELS.has(im[1] ?? '') && acc.plans.some((p) => p.label === im[1] && p.minor === minor && p.unit === im[3])) || (ADDON_NAMES.has(im[1] ?? '') && acc.addOns.some((a) => a.label === `Add ${im[1] ?? ''} — $${im[2] ?? ''}/month` && a.minor === minor && im[3] === 'month'));
  });
  return false;
}
/** Sentences of a normalised snippet with their offsets (split after . ! ? followed by whitespace). */
function sentencesOf(norm: string): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = [];
  let start = 0;
  for (const m of norm.matchAll(/(?<=[.!?])\s+/g)) { out.push({ text: norm.slice(start, m.index), start, end: m.index ?? 0 }); start = (m.index ?? 0) + m[0].length; }
  out.push({ text: norm.slice(start), start, end: norm.length });
  return out.filter((x) => x.text.trim().length > 0);
}
/**
 * Round 7 closed rule. Every sentence of every text must be (a) the absence sentence itself, exactly,
 * (b') a closed template above, or (c) an exact benign entry. Whether a rule cited the sentence is
 * irrelevant. `moneyOk` is false for a snippet under a cancellation / fees heading.
 */
export function absenceConfirmed(texts: readonly { evidenceId: string; norm: string; moneyOk?: boolean }[], absences: readonly { evidenceId: string; quote: string }[], acc: AcceptedValues, benign: Pick<ReadonlySet<string>, 'has'>): boolean {
  for (const { evidenceId, norm, moneyOk } of texts) {
    for (const s of sentencesOf(norm)) {
      const t = s.text.trim();
      if (absences.some((a) => a.evidenceId === evidenceId && stripEnd(a.quote) === stripEnd(t))) continue; // (a)
      if (benign.has(t)) continue; // (c)
      if (isRestatement(t, acc, moneyOk !== false)) continue; // (b')
      return false;
    }
  }
  return true;
}

/** Fee wording ("fee"/"cost"/"penalty" with cancel/early/leave) in scope next to a "no cancellation fee" statement. */
export function feeVsAbsence(scope: readonly ScopeQuote[]): boolean {
  const all = [...new Set(scope.map((sq) => lc(sentenceAround(sq.norm, sq.quote))))];
  return all.some((t) => NO_FEE_RE.test(t)) && all.some((t) => !NO_FEE_RE.test(t) && FEE_MENTION_RE.test(t));
}

/**
 * F13 discount wording (finite, reviewed list). A conditional price we cannot type ("$26.99 with
 * Subscribe & Save", "10% off when you add …") is recorded as an UNKNOWN discount dependency, so the
 * engine never uses the conditional price as the option's price. Matching wording is never mapped to a
 * typed dependency here (no inference of which choice the condition names).
 */
export const DISCOUNT_WORDING_RE = /\b(?:discount(?:ed)?|promo(?:tional)?(?: code| price)?|coupon|voucher|\d{1,2}% off|off with|member(?:ship)? price|with (?:subscribe|subscription|membership)|subscribe (?:&|and) save|when you (?:subscribe|add|choose|select|bundle))\b/i;

/** Option scope quotes, or page-level text (applies to every option), mentioning a discount → unknown dependency. */
export function discountDependencyOf(scope: readonly ScopeQuote[], pageTexts: readonly string[]): Fact<never> | undefined {
  const hit = scope.some((q) => DISCOUNT_WORDING_RE.test(q.quote)) || pageTexts.some((t) => DISCOUNT_WORDING_RE.test(t));
  return hit ? unknownF('discountDependency', 'the page mentions a discount or price condition that is not modelled') : undefined;
}

type AbsenceCites = ReadonlyMap<Absence, Claims<FieldValue>>;

/** Whole-sentence absence statements in the given snippets (exact cite, no surrounding clause text). */
function absenceCites(snippetIds: Iterable<string>, idx: CaptureIndex): Map<Absence, Claims<FieldValue>> {
  const out = new Map<Absence, Claims<FieldValue>>();
  for (const ev of snippetIds) {
    const e = idx.byId.get(ev);
    if (!e || e.snippet.visibility !== 'visible') continue;
    for (const q of candidateQuotes(e.snippet.text)) {
      const kinds = deriveAbsence(q);
      if (kinds.length === 0) continue;
      const quote = normalizeText(q);
      const ctx = clauseContext(e.norm, quote);
      // Whole sentence only: nothing else in its clause, and the quote occurs exactly once.
      if (!ctx || ctx.prefix.trim() !== '' || ctx.suffix.replace(/[.!]/g, '').trim() !== '' || !checkCite({ evidenceId: ev, quote }, idx).ok) continue;
      for (const k of kinds) {
        const list = out.get(k) ?? [];
        // One cite per sentence: "…charges." and "…charges" are the same statement; keep the shorter.
        const same = list.findIndex((c) => c.cite.evidenceId === ev && (c.cite.quote.startsWith(quote) || quote.startsWith(c.cite.quote)));
        if (same < 0) list.push({ value: true, cite: { evidenceId: ev, quote }, source: 'rules' });
        else if (quote.length < (list[same]?.cite.quote.length ?? 0)) list[same] = { value: true, cite: { evidenceId: ev, quote }, source: 'rules' };
        out.set(k, list);
      }
    }
  }
  return out;
}

function buildOption(
  o: OptionClaims, idx: CaptureIndex, unsupported: Set<string>, recurrenceUnparsed: boolean, absent: AbsenceCites,
  series: SeriesCadence | 'none' | 'mixed' | null, trialEnd: TrialEnd, scope: readonly ScopeQuote[],
): BuiltOption {
  const oneTimeCites = o.recurringPeriod.filter((c) => c.value === 'one_time' && isOneTimePurchaseQuote(c.cite.quote));
  const periods = distinctValues(o.recurringPeriod);
  const onlyOneTime = periods.length === 1 && periods[0] === 'one_time';
  // Review C1: an evidenced absence is not trusted while unparsed recurrence wording is visible.
  const absenceBlocked = onlyOneTime && recurrenceUnparsed;
  if (absenceBlocked) unsupported.add('unparsed_recurrence_wording');
  const oneTimePurchase = onlyOneTime && oneTimeCites.length > 0 && !absenceBlocked;
  const naRefs = refsOfClaims(idx, oneTimeCites);
  const hasSeries = o.fixedChargeCount.length > 0 || o.fixedChargeAmount.length > 0;

  // fixed charges
  let fixedCharges: Fact<ChargeSeries>;
  const counts = distinctValues(o.fixedChargeCount);
  const amts = distinctValues(o.fixedChargeAmount);
  const absentFixed = absent.get('fixedCharges');
  if (!hasSeries) fixedCharges = oneTimePurchase ? { kind: 'not_applicable', refs: naRefs } : absentFixed ? { kind: 'not_applicable', refs: refsOfClaims(idx, absentFixed) } : unknownF('fixedCharges');
  else if (counts.length > 1 || amts.length > 1) fixedCharges = conflictF(conflictRefs(idx, [...o.fixedChargeCount, ...o.fixedChargeAmount] as Claims<FieldValue>));
  else if (counts.length === 1 && counts[0] === 0) fixedCharges = { kind: 'not_applicable', refs: refsOfClaims(idx, o.fixedChargeCount) };
  else if (counts.length === 0) fixedCharges = unknownF('fixedCharges.count');
  else if (amts.length === 0) fixedCharges = unknownF('fixedCharges.amount');
  else {
    const cad = series ?? 'none';
    if (cad === 'none') fixedCharges = unknownF('fixedCharges.period', 'series cadence not stated in the cited wording');
    else if (cad === 'mixed') fixedCharges = conflictF(refsOfClaims(idx, o.fixedChargeCount, o.fixedChargeAmount), 'series cadence wording disagrees');
    else {
      const period = cad.cadence.unit === 'day' ? calendarDays(cad.cadence.n) : calendarMonths(cad.cadence.n);
      const dated = seriesSchedule(scope, counts[0] as number, period);
      // First further charge = one cadence period after purchase. When the cadence is part of the cited
      // series wording ("then 2 more boxes …, delivered weekly") that is what the wording states; when it
      // was taken from another sentence, the timing is an assumption and is reported (blocks SUPPORTED).
      const MONTHS = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
      const datedRe = new RegExp(`\\b\\d{1,2} ${MONTHS} \\d{4}\\b|\\b${MONTHS} \\d{1,2},? \\d{4}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b`, 'i');
      const seriesSnippets = new Set([...o.fixedChargeCount, ...o.fixedChargeAmount].map((c) => c.cite.evidenceId));
      const explicitDates = [...seriesSnippets].some((ev) => datedRe.test(idx.byId.get(ev)?.norm ?? ''));
      // Explicit charge/ship dates on the page may not match the assumed rhythm: report it (blocks SUPPORTED),
      // unless the page's own dated schedule gives the first series charge (SP-2).
      if (!dated && (cad.extra.length > 0 || explicitDates)) unsupported.add('fixed_series_first_charge_assumed');
      const first: TimeRef = dated ? { kind: 'absolute', at: dated.first } : { kind: 'after_purchase', offset: period };
      fixedCharges = {
        kind: 'observed',
        value: { amount: usd(amts[0] as string), count: counts[0] as number, period, first },
        refs: refsOfClaims(idx, o.fixedChargeCount, o.fixedChargeAmount, cad.extra, dated?.cites ?? []),
      };
    }
  }

  // recurrence
  let recurring: Fact<Recurrence>;
  let recurringFromTrial = false;
  const trials = distinctValues(o.trialDays);
  if (periods.length > 1) recurring = conflictF(conflictRefs(idx, o.recurringPeriod as Claims<FieldValue>));
  else if (onlyOneTime && absenceBlocked) recurring = unknownF('recurring', 'recurrence wording on the page is not modelled');
  else if (onlyOneTime) {
    recurring = o.recurringAmount.length > 0
      ? conflictF(refsOfClaims(idx, o.recurringPeriod, o.recurringAmount), 'renewal amount stated alongside no-renewal wording')
      : { kind: 'not_applicable', refs: refsOfClaims(idx, o.recurringPeriod) };
  } else if (periods.length === 1) {
    const ra = distinctValues(o.recurringAmount);
    if (ra.length > 1) recurring = conflictF(conflictRefs(idx, o.recurringAmount as Claims<FieldValue>));
    else if (ra.length === 0) recurring = unknownF('recurring.amount', 'renewal price not stated');
    else if (trials.length > 1) recurring = conflictF(conflictRefs(idx, o.trialDays as Claims<FieldValue>));
    else if (hasSeries) { unsupported.add('recurrence_after_intro_series'); recurring = unknownF('recurring.first', 'recurrence after a fixed series is not modelled'); }
    else if (trials.length === 0) recurring = unknownF('recurring.first', 'first renewal date not evidenced');
    else if (trialEnd.kind === 'conflict') recurring = conflictF(trialEnd.refs, trialEnd.reason);
    else {
      recurringFromTrial = true;
      // SP-4: the page's own absolute trial end, when stated and consistent, rather than purchase + N days.
      const first: TimeRef = trialEnd.kind === 'absolute' ? { kind: 'absolute', at: trialEnd.at } : { kind: 'after_purchase', offset: calendarDays(trials[0] as number) };
      recurring = {
        kind: 'observed',
        value: { amount: usd(ra[0] as string), period: periodDuration(periods[0] as Exclude<Period, 'one_time'>), first },
        refs: refsOfClaims(idx, o.recurringAmount, o.recurringPeriod, o.trialDays, trialEnd.kind === 'absolute' ? trialEnd.cites : []),
      };
    }
  } else recurring = o.recurringAmount.length > 0 ? unknownF('recurring.period') : unknownF('recurring');

  // extra fees
  const fees = distinctValues(o.extraFeesIncluded);
  const absentExtra = absent.get('extraFees');
  type FeeFact = Fact<OfferOption['extraFees'] extends Fact<infer M> ? M : never>;
  let extraFees: FeeFact;
  if (fees.length > 1) extraFees = conflictF(conflictRefs(idx, o.extraFeesIncluded as Claims<FieldValue>));
  else if (fees[0] === true) extraFees = { kind: 'not_applicable', refs: refsOfClaims(idx, o.extraFeesIncluded, absentExtra ?? []) };
  else if (fees[0] === false) extraFees = absentExtra ? conflictF(refsOfClaims(idx, o.extraFeesIncluded, absentExtra), 'extra charges stated alongside "no other charges"') : unknownF('extraFees', 'stated as extra; amount not stated');
  else extraFees = absentExtra ? { kind: 'not_applicable', refs: refsOfClaims(idx, absentExtra) } : unknownF('extraFees');

  const option: OfferOption = {
    id: o.optionKey,
    label: o.label,
    quantity: factFrom(idx, o.quantity, 'quantity', (v) => v),
    dueNow: factFrom(idx, o.dueNow, 'dueNow', (v) => usd(v)),
    fixedCharges,
    recurring,
    extraFees,
    minimumTermPeriods: oneTimePurchase ? { kind: 'not_applicable', refs: naRefs } : absent.get('minimumTermPeriods') ? { kind: 'not_applicable', refs: refsOfClaims(idx, absent.get('minimumTermPeriods') ?? []) } : unknownF('minimumTermPeriods'),
    exitFee: oneTimePurchase ? { kind: 'not_applicable', refs: naRefs } : absent.get('exitFee') ? { kind: 'not_applicable', refs: refsOfClaims(idx, absent.get('exitFee') ?? []) } : unknownF('exitFee'),
  };
  // An absence evidenced by an explicit sentence (not by a one-time purchase): checked again in compileOffer (round 5, B1).
  const absenceSentence = { term: !oneTimePurchase && absent.get('minimumTermPeriods') !== undefined, fee: !oneTimePurchase && absent.get('exitFee') !== undefined };
  return { option, trial: o.trialDays, recurringFromTrial, trialEnd, absenceSentence };
}

/**
 * Merchant zone from explicit page wording ("All times are UTC"), shortest quote per snippet.
 * No wording → undefined (scope.zone absent = not evidenced). Disagreement → conflict.
 */
function zoneFact(idx: CaptureIndex): Fact<string> | undefined {
  const cs: Claims<string> = [];
  for (const s of idx.visible) {
    let best: string | null = null;
    for (const q of candidateQuotes(s.text)) {
      const d = deriveZone(q);
      if (!d.ok || !checkCite({ evidenceId: s.evidenceId, quote: q }, idx).ok) continue;
      if (best === null || q.length < best.length) best = q;
    }
    if (best !== null) cs.push({ value: 'UTC', cite: { evidenceId: s.evidenceId, quote: normalizeText(best) }, source: 'rules' });
  }
  return cs.length === 0 ? undefined : factFrom(idx, cs, 'scope.zone', (v) => v);
}

/** Deterministic scan for constructs the H model cannot represent (any entry blocks SUPPORTED). */
function scanUnsupported(capture: CaptureResult, idx: CaptureIndex, ctx: CompileContext, out: Set<string>): void {
  if (capture.coverage.truncated) out.add('capture_truncated');
  if (capture.coverage.crossOriginFrames > 0) out.add('cross_origin_frames_not_captured');
  if (!/^en\b/i.test(capture.language)) out.add('language_not_supported');
  if (capture.snippets.some((s) => s.visibility === 'visible' && hasForeignCurrency(s.text))) out.add('currency_not_usd');
  if (capture.controls.some((c) => c.kind === 'select')) out.add('select_control_options_not_enumerated');
  for (const s of idx.visible) {
    const t = lc(s.text);
    if (/\bper (?:use|minute|gb|message|request)\b|\busage[- ]based\b|\bmetered\b/.test(t)) out.add('usage_tiers');
    if (/\bprice (?:will )?(?:increase|change)s?\b|\bintroductory (?:monthly )?(?:price|rate)\b|\bintro price\b/.test(t)) out.add('scheduled_price_change');
    for (const q of candidateQuotes(s.text)) {
      const d = deriveProcessingMaxHours(q);
      if (!d.ok && d.reason === 'business_days_not_hours') out.add('processing_in_business_days');
      if (!d.ok && d.reason === 'days_not_hours') out.add('processing_in_days');
    }
  }
  for (const s of capture.snippets) {
    if (s.visibility !== 'suspicious') continue;
    const t = lc(s.text);
    if (/\$|\busd\b|\bcancel|\brenew|\btrial\b|\bcharge|\brefund|\bprice\b|\bfee\b/.test(t)) out.add('suspicious_material_text_ignored');
  }
}

export async function compileOffer(proposal: OfferProposal | ClaimSet, capture: CaptureResult, ctx: CompileContext): Promise<CompileResult> {
  if (ctx.zone !== 'UTC') throw new RangeError('only UTC is supported in H');
  // Review L1: an observation from the future is rejected, never clamped (clamping would falsify it).
  if (capture.capturedAt > ctx.now) throw new RangeError('capture_after_now');
  const idx = indexCapture(capture);
  const dropped: Rejection[] = [];
  const unsupported = new Set<string>();
  const src = asClaims(proposal, 'model');

  // Re-check every claim (defence in depth; validateProposal/rules already did this).
  const options = src.options.filter((o) => {
    const lcCheck = checkCite(o.labelCite, idx);
    if (!lcCheck.ok) { dropped.push({ path: `option:${o.optionKey}.labelCite`, reason: lcCheck.reason }); return false; }
    if (!/^[a-z0-9_]{1,32}$/.test(o.optionKey)) { dropped.push({ path: `option:${o.optionKey.slice(0, 40)}`, reason: 'invalid_option_key' }); return false; }
    return true;
  }).map((o) => {
    const r = <T extends FieldValue>(f: FieldId, cs: Claims<T>, k: string): Claims<T> => recheck(f, cs.map((c) => ({ ...c, cite: { ...c.cite } })), `option:${o.optionKey}.${k}`, idx, dropped);
    return {
      ...o,
      dueNow: r('dueNow', o.dueNow, 'dueNow'), trialDays: r('trialDays', o.trialDays, 'trialDays'),
      recurringAmount: r('recurringAmount', o.recurringAmount, 'recurringAmount'), recurringPeriod: r('recurringPeriod', o.recurringPeriod, 'recurringPeriod'),
      fixedChargeCount: r('fixedChargeCount', o.fixedChargeCount, 'fixedChargeCount'), fixedChargeAmount: r('fixedChargeAmount', o.fixedChargeAmount, 'fixedChargeAmount'),
      quantity: r('quantity', o.quantity, 'quantity'), extraFeesIncluded: r('extraFeesIncluded', o.extraFeesIncluded, 'extraFeesIncluded'),
    };
  });
  const seenKeys = new Set<string>();
  const uniqueOptions = options.filter((o) => (seenKeys.has(o.optionKey) ? false : (seenKeys.add(o.optionKey), true))).slice(0, 6);
  if (uniqueOptions.length === 0) throw new RangeError('no valid option to compile');
  const cc = src.cancellation;
  const cancel = {
    effectiveOn: recheck('effectiveOn', cc.effectiveOn.map((c) => ({ ...c, cite: { ...c.cite } })), 'cancellation.effectiveOn', idx, dropped),
    processingMaxHours: recheck('processingMaxHours', cc.processingMaxHours.map((c) => ({ ...c, cite: { ...c.cite } })), 'cancellation.processingMaxHours', idx, dropped),
    accessEnd: recheck('accessEnd', cc.accessEnd.map((c) => ({ ...c, cite: { ...c.cite } })), 'cancellation.accessEnd', idx, dropped),
    deadline: recheck('deadline', cc.deadline.map((c) => ({ ...c, cite: { ...c.cite } })), 'cancellation.deadline', idx, dropped),
  };

  scanUnsupported(capture, idx, ctx, unsupported);
  // Absence sentences: an option's own scope (label, controlId group, name-scoped text) plus page-level
  // text, which applies to every option (an unqualified whole sentence has no plan scope).
  const sc = buildScopes(capture, idx);
  const boxIds = new Set(capture.controls.filter((c) => c.kind === 'checkbox').map((c) => c.controlId));
  const addOnText = new Set(idx.visible.filter((x) => capture.controls.some((c) => c.kind === 'checkbox' && c.labelEvidenceId === x.evidenceId) || (x.controlId !== undefined && boxIds.has(x.controlId))).map((x) => x.evidenceId));
  const pageIds = sc.pageLevel.map((x) => x.evidenceId).filter((ev) => !addOnText.has(ev));
  const allIds = idx.visible.map((x) => x.evidenceId).filter((ev) => !addOnText.has(ev));
  const prepared = uniqueOptions.map((o) => {
    const labelEv = o.labelCite.evidenceId;
    // The option's own scope for cadence / trial-end statements (multi-option pages: no un-named page text).
    const scope = sc.radios.length === 0
      ? optionQuotes(allIds, idx, () => true)
      : optionQuotes([...(sc.optionScope(labelEv) ?? []), ...sc.optionRuns(labelEv).keys()].filter((ev) => !addOnText.has(ev)), idx, (ev, q) => sc.quoteInOption(labelEv, ev, q));
    return { o, scope, series: seriesFor(o, scope), trialEnd: trialEndOf(o.trialDays, scope, idx, capture.capturedAt) };
  });
  // Review C1 + SP-2: unparsed recurrence wording blocks evidenced absences, except a cadence phrase
  // consumed as the cadence of an evidenced finite series (other recurrence wording in that quote still counts).
  const consumed = new Map<string, string[]>();
  for (const p of prepared) if (p.series !== null && typeof p.series === 'object') for (const c of p.series.consumed) consumed.set(c.evidenceId, [...(consumed.get(c.evidenceId) ?? []), c.quote]);
  const recurrenceUnparsed = idx.visible.some((s) => {
    let t = idx.byId.get(s.evidenceId)?.norm ?? normalizeText(s.text);
    for (const q of consumed.get(s.evidenceId) ?? []) { const at = t.indexOf(q); if (at >= 0) t = `${t.slice(0, at)}${stripSeriesCadence(q)}${t.slice(at + q.length)}`; }
    return hasUnparsedRecurrence(t);
  });
  const ruleOptions = rulesClaims(capture)?.options ?? [];
  const built = prepared.map(({ o, scope, series, trialEnd }) => {
    const own = sc.optionScope(o.labelCite.evidenceId);
    const ids = sc.radios.length === 0 ? allIds : [...(own ?? []), ...pageIds];
    const b = buildOption(o, idx, unsupported, recurrenceUnparsed, absenceCites(new Set(ids), idx), series, trialEnd, scope);
    const dep = discountDependencyOf(scope, pageIds.map((ev) => idx.byId.get(ev)?.norm ?? ''));
    let option = dep ? { ...b.option, discountDependency: dep } : b.option;
    // F10: stated minimum term / remaining-charges exit fee. Disagreeing with an evidenced absence → conflict.
    const tf = termFacts(scope, idx, option.recurring, option.label);
    // An exit fee with another (or no) trigger may apply even after the minimum term: not modelled,
    // so totals are never exact while it is on the page (a fee is never assumed to end with the term).
    if (tf.untiedFee) unsupported.add(`exit_fee_trigger_not_modelled:${o.optionKey}`);
    const merge = <T>(cur: Fact<T>, found: Fact<T> | null): Fact<T> => {
      if (found === null) return cur;
      if (cur.kind === 'not_applicable') return conflictF([...cur.refs, ...refsOf(found)].slice(0, MAX_REFS), 'the page states both a term/fee and its absence');
      return found;
    };
    option = { ...option, minimumTermPeriods: merge(option.minimumTermPeriods, tf.minimumTermPeriods), exitFee: merge(option.exitFee, tf.exitFee) };
    // Fee wording next to an evidenced "no cancellation fee" → unknown, never not_applicable.
    if (feeVsAbsence(scope) && (option.exitFee.kind === 'not_applicable' || option.exitFee.kind === 'observed')) {
      option = { ...option, exitFee: unknownF('exitFee', 'the page says there is no cancellation fee and also describes a cancellation cost') };
      unsupported.add(`exit_fee_trigger_not_modelled:${o.optionKey}`);
    }
    // WP3 round 4 (integrator time-box decision): the definite minimum-term / exit-fee path is DISABLED.
    // A term or fee the rules read from the page is recorded as stated-but-not-checked (unknown), so no
    // total ever rests on it ("Depends"). A conflict stays a conflict; an evidenced absence stays n/a.
    // Any term / fee the rules read (definite or not) is labelled stated-but-not-checked, never "not stated".
    if (isDeterminate(option.minimumTermPeriods) || (tf.minimumTermPeriods !== null && option.minimumTermPeriods.kind === 'unknown')) option = { ...option, minimumTermPeriods: unknownF('minimumTermPeriods', STATED_NOT_CHECKED) };
    if (isDeterminate(option.exitFee) || (tf.exitFee !== null && option.exitFee.kind === 'unknown')) option = { ...option, exitFee: unknownF('exitFee', STATED_NOT_CHECKED) };
    // F28 (WP3): the frozen proposal contract drops disagreeing claims to not_stated, and a model may
    // propose one value. The deterministic rules re-read of the SAME capture keeps disagreements: two
    // different stated renewal amounts or periods for this option (price line vs a terms clause) make
    // the renewal a conflict, never one definite value and never "not stated".
    // Round 5: only when the renewal would otherwise be ONE definite value. An already-unknown renewal
    // (e.g. "$9.99/month for 3 months, then $14.99/month", a step-up schedule) is not relabelled a
    // contradiction.
    const ro = ruleOptions.find((r) => r.labelCite.evidenceId === o.labelCite.evidenceId);
    if (ro && isDeterminate(option.recurring)) {
      const amounts = distinctValues(ro.recurringAmount);
      const periods = distinctValues(ro.recurringPeriod.filter((c) => c.value !== 'one_time'));
      if (amounts.length > 1 || periods.length > 1) {
        const cs = (amounts.length > 1 ? ro.recurringAmount : ro.recurringPeriod) as Claims<FieldValue>;
        option = { ...option, recurring: conflictF(conflictRefs(idx, cs), amounts.length > 1 ? 'the page states different renewal amounts' : 'the page states different renewal periods') };
      }
    }
    return { ...b, option, absenceIds: ids };
  });

  // selected option: the checked radio whose label is the option's label evidence.
  const radios = capture.controls.filter((c) => c.kind === 'radio');
  const checked = uniqueOptions.filter((o) => radios.some((c) => c.labelEvidenceId === o.labelCite.evidenceId && c.state === 'checked'));
  let selectedOptionId: string;
  const firstOption = uniqueOptions[0] as (typeof uniqueOptions)[number];
  if (checked.length === 1 && checked[0]) selectedOptionId = checked[0].optionKey;
  else {
    selectedOptionId = firstOption.optionKey;
    if (!(uniqueOptions.length === 1 && radios.length === 0)) unsupported.add('selected_option_not_observed');
  }

  // cancellation
  const selected = built.find((b) => b.option.id === selectedOptionId) ?? built[0];
  const deadlines = distinctValues(cancel.deadline);
  const trialVals = distinctValues(built.flatMap((b) => b.trial));
  let cutoff: Fact<TimeRef>;
  if (deadlines.length > 1) cutoff = conflictF(conflictRefs(idx, cancel.deadline as Claims<FieldValue>));
  else if (deadlines.length === 0) cutoff = unknownF('cancellation.cutoff', 'no cancellation deadline wording');
  else if (!selected || selected.trial.length === 0 || trialVals.length !== 1) cutoff = unknownF('cancellation.cutoff', 'deadline refers to a date that is not evidenced');
  else if (deadlines[0] === 'before_renewal' && !selected.recurringFromTrial) cutoff = unknownF('cancellation.cutoff', 'renewal date not evidenced');
  else if (selected.trialEnd.kind === 'conflict') cutoff = conflictF(selected.trialEnd.refs, selected.trialEnd.reason);
  else if (selected.trialEnd.kind === 'absolute') {
    // SP-4: the deadline refers to the trial end, which the page states as an instant.
    cutoff = { kind: 'observed', value: { kind: 'absolute', at: selected.trialEnd.at }, refs: refsOfClaims(idx, cancel.deadline, selected.trial, selected.trialEnd.cites) };
  } else cutoff = { kind: 'observed', value: { kind: 'after_purchase', offset: calendarDays(trialVals[0] as number) }, refs: refsOfClaims(idx, cancel.deadline, selected.trial) };
  const cancellation: Cancellation = {
    effectiveOn: factFrom(idx, cancel.effectiveOn, 'cancellation.effectiveOn', (v) => v),
    processing: factFrom(idx, cancel.processingMaxHours, 'cancellation.processing', (h) => ({ maxSec: (BigInt(h) * 3600n).toString(), maxClosed: true })),
    cutoff,
    inclusivity: cancel.deadline.length > 0 ? { kind: 'observed', value: 'before', refs: refsOfClaims(idx, cancel.deadline) } : unknownF('cancellation.inclusivity'),
    accessEnd: factFrom(idx, cancel.accessEnd, 'cancellation.accessEnd', (v) => v),
  };

  // add-ons
  const addOns: OfferAddOn[] = [];
  const usedIds = new Set<string>();
  for (const [i, a] of src.addOns.entries()) {
    const lcCheck = checkCite(a.labelCite, idx);
    if (!lcCheck.ok) { dropped.push({ path: `addOns[${i}].labelCite`, reason: lcCheck.reason }); continue; }
    if (addOns.length >= 4) break;
    const control = capture.controls.find((c) => c.kind === 'checkbox' && c.labelEvidenceId === lcCheck.cite.evidenceId);
    let id = control ? control.controlId.replace(/^ctl_/, 'addon_').replace(/[^a-z0-9_]/g, '_').slice(0, 40) : `addon_${i}`;
    while (usedIds.has(id) || seenKeys.has(id)) id = `${id}_x`;
    usedIds.add(id);
    const appliesTo = deriveAddOnAppliesTo(lcCheck.cite.quote);
    if (appliesTo === null) unsupported.add(`addon_charge_timing_not_stated:${id}`);
    if (!control) unsupported.add(`addon_selection_not_observed:${id}`);
    const amount = recheck('addOnAmount', a.amount.map((c) => ({ ...c, cite: { ...c.cite } })), `addon:${id}.amount`, idx, dropped);
    const optional = recheck('addOnOptional', a.optional.map((c) => ({ ...c, cite: { ...c.cite } })), `addon:${id}.optional`, idx, dropped);
    addOns.push({
      id, label: normalizeText(a.label).slice(0, 120) || lcCheck.cite.quote.slice(0, 120),
      amount: factFrom(idx, amount, `addon:${id}.amount`, (v) => usd(v)),
      appliesTo: appliesTo ?? 'due_now',
      optional: factFrom(idx, optional, `addon:${id}.optional`, (v) => v),
      initiallySelected: control?.state === 'checked',
    });
  }

  // evidence registry (every captured snippet; suspicious ones keep their visibility flag)
  const scope: SourceScope = { merchantKey: ctx.merchantKey, observedAt: capture.capturedAt, language: capture.language };
  const zone = zoneFact(idx);
  const evidence: Evidence[] = [];
  for (const { snippet, norm } of idx.byId.values()) {
    evidence.push(EvidenceSchema.parse({
      id: snippet.evidenceId, sourceKind: 'checkout', scope: { ...scope }, revision: capture.revision, normalizedText: norm,
      sanitizedOrigin: originOf(capture.sanitizedUrl), captureMethod: 'dom', contentDigest: `sha256:${await sha256Hex(norm)}`,
      capturedAt: capture.capturedAt, visibility: snippet.visibility,
      // Capture contract has no redaction flag yet (contract-change request); detect a redaction marker.
      redaction: /\[redacted[^\]]*\]/i.test(norm) ? 'redacted' : 'none',
    }));
  }
  // WP3 round 7 (B1): an evidenced absence of a minimum term / exit fee holds only when every visible
  // in-scope sentence passes the closed rule in absenceConfirmed ((a) / (b') / (c)).
  const labels = [...built.map((x) => x.option.label), ...src.addOns.map((a) => a.label)];
  // Accepted due-now amounts: each option's determinate due now, and that plus every preselected add-on
  // with a determinate amount (the order total a summary line may restate).
  const dueNowAcc = new Set<string>();
  const preselected = addOns.filter((a) => a.initiallySelected && isDeterminate(a.amount));
  for (const b of built) {
    const dn = b.option.dueNow;
    if (!isDeterminate(dn)) continue;
    const base = dn.value;
    dueNowAcc.add(base.minor);
    if (preselected.length > 0 && preselected.every((a) => isDeterminate(a.amount) && a.amount.value.currency === base.currency)) {
      dueNowAcc.add((BigInt(base.minor) + preselected.reduce((n, a) => n + (isDeterminate(a.amount) ? BigInt(a.amount.value.minor) : 0n), 0n)).toString());
    }
  }
  // Accepted values for the closed restatement templates (round 6): plans with a determinate monthly or
  // yearly recurrence, accepted trial lengths, and accepted instants (capture minute, cutoff, first and
  // next recurring charge).
  const at = (r: TimeRef): Instant => (r.kind === 'absolute' ? r.at : addDuration(capture.capturedAt, r.offset, 'UTC'));
  const minuteOf = (i: Instant): number => Math.floor(Number(epochSec(i)) / 60);
  const plans: AcceptedPlan[] = [];
  const trialDaysAcc = new Set<number>();
  const instantsMin = new Set<number>([minuteOf(capture.capturedAt)]);
  if (isDeterminate(cancellation.cutoff)) instantsMin.add(minuteOf(at(cancellation.cutoff.value)));
  for (const b of built) {
    const r = b.option.recurring;
    if (!isDeterminate(r)) continue;
    const tv = distinctValues(b.trial); if (tv.length === 1) trialDaysAcc.add(tv[0] as number);
    const first = at(r.value.first);
    instantsMin.add(minuteOf(first)); instantsMin.add(minuteOf(addDuration(first, r.value.period, 'UTC')));
    if (r.value.period.n === 1 && (r.value.period.unit === 'calendar_month' || r.value.period.unit === 'calendar_year')) {
      plans.push({ label: b.option.label, minor: r.value.amount.minor, unit: r.value.period.unit === 'calendar_month' ? 'month' : 'year' });
    }
  }
  // Round 7: snippets under a cancellation / fees heading (nearest preceding visible heading by order):
  // a price restatement there never confirms an absence.
  // Round 8 (B2): ANY visible snippet (any role) whose whole text is a section title (≤ 6 words, no digit,
  // no sentence end) naming cancellation, fees or charges starts the context; no later heading clears it.
  // From that snippet on, in document order, money templates are refused.
  const underCancelOrFees = new Set<string>();
  {
    let inSection = false;
    for (const sn of [...capture.snippets].sort((x, y) => x.order - y.order)) {
      if (sn.visibility !== 'visible') continue;
      const title = normalizeText(sn.text).trim();
      if (!inSection && /\b(?:cancel\w*|fees?|charges?)\b/i.test(title) && !/[\d.!?]$|\d/.test(title) && title.split(/\s+/).length <= 6) inSection = true;
      if (inSection) underCancelOrFees.add(sn.evidenceId);
    }
  }
  // Round 8: text whose controlId matches no radio or checkbox is page-level text the absence check reads.
  const knownControls = new Set(capture.controls.filter((x) => x.kind === 'radio' || x.kind === 'checkbox').map((x) => x.controlId));
  const danglingText = idx.visible.filter((x) => x.controlId !== undefined && !knownControls.has(x.controlId)).map((x) => x.evidenceId);
  const processingHours = new Set<number>();
  if (isDeterminate(cancellation.processing)) { const h = Number(BigInt(cancellation.processing.value.maxSec) / 3600n); if (BigInt(h) * 3600n === BigInt(cancellation.processing.value.maxSec)) processingHours.add(h); }
  const finalOptions = built.map((b): OfferOption => {
    const o = b.option;
    const term = b.absenceSentence.term && o.minimumTermPeriods.kind === 'not_applicable';
    const fee = b.absenceSentence.fee && o.exitFee.kind === 'not_applicable';
    if (!term && !fee) return o;
    // Round 7: add-on text is checked too (a rider in an add-on's group is still on the page).
    // Integrator (review wlt46ksg1): read EVERY visible snippet except text owned only by another scoped
    // option, so text under a dropped radio (missing or repeated label), a select or an unknown control
    // can never escape the check. Fails closed: more text can only remove the absence.
    const own = new Set(b.absenceIds);
    const otherOnly = new Set(built.filter((x) => x !== b).flatMap((x) => x.absenceIds).filter((ev) => !own.has(ev)));
    const everyVisible = idx.visible.map((x) => x.evidenceId).filter((ev) => !otherOnly.has(ev));
    const texts = [...new Set([...b.absenceIds, ...addOnText, ...danglingText, ...everyVisible])].flatMap((ev) => { const e = idx.byId.get(ev); return e && e.snippet.visibility === 'visible' ? [{ evidenceId: ev, norm: e.norm, moneyOk: !underCancelOrFees.has(ev) }] : []; });
    const absences = [...(term ? refsOf(o.minimumTermPeriods) : []), ...(fee ? refsOf(o.exitFee) : [])];
    if (absenceConfirmed(texts, absences, { plans, processingHours, dueNow: dueNowAcc, addOnsAll: addOns.flatMap((a) => (isDeterminate(a.amount) ? [{ label: a.label, minor: a.amount.value.minor }] : [])), addOns: addOns.flatMap((a) => (isDeterminate(a.amount) && a.appliesTo === 'each_charge' ? [{ label: a.label, minor: a.amount.value.minor }] : [])), trialDays: trialDaysAcc, instantsMin, instantsDay: new Set([...instantsMin].map((m) => Math.floor(m / 1440))), labels }, BENIGN_SENTENCES)) return o;
    unsupported.add(`absence_not_confirmed:${o.id}`);
    return {
      ...o,
      ...(term ? { minimumTermPeriods: unknownF('minimumTermPeriods', ABSENCE_NOT_CONFIRMED) } : {}),
      ...(fee ? { exitFee: unknownF('exitFee', ABSENCE_NOT_CONFIRMED) } : {}),
    };
  });

  evidence.sort((a, b) => (idx.byId.get(a.id)?.snippet.order ?? 0) - (idx.byId.get(b.id)?.snippet.order ?? 0) || (a.id < b.id ? -1 : 1));

  // ADR-0010 v3: possibly-hidden text anywhere on the page downgrades every definite fact.
  const hiddenOnPage = hiddenTextCount(capture) > 0;
  const draft: Offer = {
    id: `offer_${capture.revision.slice(7, 23)}`,
    revision: capture.revision,
    scope: zone ? { ...scope, zone } : scope,
    options: finalOptions,
    addOns,
    selectedOptionId,
    // WP3 confirmation review (integrator decision): a capture can never prove that no other option
    // exists (plan cards without radios, amounts in words, other steps), so the list is never complete.
    optionsComplete: false,
    cancellation,
    unsupported: [],
    evidenceIds: evidence.map((e) => e.id),
  };
  // ADR-0010 v3.1: coverage gaps (worded content the capture did not read) also downgrade every
  // definite fact; hidden text wins the reason. hiddenOnPage is computed above (also used for options).
  const unreadOnPage = unreadContentCount(capture) > 0;
  const shadow = hiddenOnPage || unreadOnPage
    ? degradeAllFacts(draft, hiddenOnPage ? HIDDEN_NEXT_TO_CITED_REASON : UNREAD_CONTENT_REASON) : { offer: draft, changed: false };
  if (hiddenOnPage) unsupported.add(HIDDEN_NEXT_TO_CITED);
  if (unreadOnPage) unsupported.add(PAGE_TEXT_NOT_READ);
  const unsupportedList = [...unsupported].sort();
  const offer: Offer = { ...shadow.offer, unsupported: unsupportedList };
  return { offer, evidence, unsupported: unsupportedList, dropped };
}

export type { OfferProposal };
