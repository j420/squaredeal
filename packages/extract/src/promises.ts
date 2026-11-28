/**
 * F03 promise extraction (F25 evidence → promise). Deterministic, no model: a promise is extracted
 * only from an exact phrase in visible captured text, with an exact quote (verbatim sentence and
 * offsets that pass domain `checkRef`). Paraphrases are not extracted. Extraction never changes any
 * offer fact: "cancel anytime" says nothing about when cancelling takes effect, about processing
 * time or about fees, which the engine evaluates from their own evidence.
 *
 * Fail closed (no promise → no promise test) when the wording is:
 *  - negated in its clause, or hedged / conditioned / time- or audience-scoped in its sentence;
 *  - a question, a quotation, a review or a testimonial;
 *  - attributed to another checkout control (another plan's radio, an add-on, a select), or not
 *    attributed to any control while the page offers several plans (same option model as rules.ts:
 *    one option per radio, a single implicit option without radios);
 *  - under a nearest preceding heading/notice that scopes it to an audience or region, or that
 *    introduces reviews;
 *  - page-level (not tied to a control) on a page where any heading, notice or other label —
 *    anywhere, before or after — scopes to an audience/region or introduces reviews, or on a page
 *    without radios that shows two or more distinct recurring prices (plan cards);
 *  - in possibly-hidden text, in a snippet with possibly-hidden text in its block or next to it
 *    (ADR-0010), or in the user's own notes.
 */
import { checkRef, normalizeText, type CaptureResult, type Evidence, type EvidenceRef, type Snippet } from '@sd/domain';
import { sentenceSpans } from './text.js';
import { shadowedEvidence } from './hidden-adjacency.js';

/** Closed set of promise kinds (mirrors @sd/engine PROMISE_KINDS; extract may not import engine). */
export const PROMISE_PHRASE_KINDS = ['cancel_anytime'] as const;
export type PromisePhraseKind = (typeof PROMISE_PHRASE_KINDS)[number];

/**
 * Exact phrases (finite, reviewed list), longest first so the widest match wins. Matched
 * case-insensitively on whole words. WP3 variants: "cancel any time", "cancel at anytime",
 * "cancel whenever you like/want", "cancel whenever" (e.g. "No commitment, cancel whenever").
 */
export const CANCEL_ANYTIME_PHRASES = [
  'you can cancel whenever you like', 'you can cancel whenever you want', 'you can cancel at any time',
  'cancel whenever you like', 'cancel whenever you want', 'cancel at any time', 'cancel at anytime', 'cancel any time', 'cancel anytime', 'cancel whenever',
] as const;

/**
 * Fail closed on unknown qualifier tokens next to the promise (WP3, F03): every other word of the
 * promise's sentence must be in this finite neutral list (see NEUTRAL_PHRASE_RE for "no commitment"). Anything else ("Platinum holders can
 * cancel anytime", "Cancel anytime in Quebec", "cancel whenever, Ontario") may scope the promise to
 * an audience, region or review we do not recognise, so no promise is extracted.
 */
export const PROMISE_NEUTRAL_WORDS: ReadonlySet<string> = new Set([
  'you', 'can', 'and', 'also', 'simply', 'easily', 'just', 'still', 'so', 'then',
  'online', 'in', 'from', 'via', 'through', 'with', 'on', 'your', 'the', 'a', 'our', 'one', 'click', 'clicks', 'few', 'tap', 'taps',
  'account', 'settings', 'page', 'app', 'website', 'profile', 'dashboard', 'seconds', 'minutes', 'yourself', 'self-service',
  'of', 'at', 'here', 'below',
]);
/**
 * Round 5: "no", "commitment", "contract", "required", "needed" are neutral ONLY inside the exact
 * phrases "no commitment(s)/contract(s) (required|needed)" and "without (a|any) commitment/contract";
 * these phrases are removed before the token check, so "contract required" or "with a contract" stays a
 * qualifier. A number is neutral only as a count of clicks/taps/seconds/minutes ("in 2 clicks") or a
 * page/step number ("page 2"), never as a date or deadline ("by the 15").
 */
const NEUTRAL_PHRASE_RE = /(?<![\p{L}\p{N}])(?:no\s+(?:commitments?|contracts?)(?:\s+(?:required|needed))?|without\s+(?:a\s+|any\s+)?(?:commitments?|contracts?))(?![\p{L}\p{N}])/giu;
const COUNT_UNIT = new Set(['click', 'clicks', 'tap', 'taps', 'seconds', 'minutes']);
const allNeutral = (words: readonly string[]): boolean =>
  words.every((w, i) => PROMISE_NEUTRAL_WORDS.has(w) || (/^\d{1,3}$/.test(w) && (COUNT_UNIT.has(words[i + 1] ?? '') || ['page', 'step'].includes(words[i - 1] ?? ''))));

export type ExtractedPromise = {
  /** Deterministic id: evidence id + ordinal of the promise within it. */
  id: string;
  kind: PromisePhraseKind;
  /** The sentence that contains the phrase, verbatim from the evidence's normalized text, with offsets. */
  ref: EvidenceRef & { start: number; end: number };
  /** The phrase as it appears on the page. */
  phrase: string;
};

export type PromiseSkipReason = 'hidden' | 'user_note' | 'negated' | 'hedged' | 'question' | 'quoted' | 'other_scope' | 'unscoped' | 'too_long' | 'unknown_qualifier';
export type PromiseSkip = { evidenceId: string; reason: PromiseSkipReason };

export type PromiseExtraction = { promises: ExtractedPromise[]; skipped: PromiseSkip[] };

const PHRASE_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${CANCEL_ANYTIME_PHRASES.map((p) => p.replace(/ /g, '\\s')).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
/** Negation in the clause around the phrase ("cannot cancel anytime", "cancel anytime is not possible"). */
const NEG_RE = /(?<![\p{L}])(?:not|never|no|cannot|unable|nor)(?![\p{L}])|n['’]t(?![\p{L}])/iu;

const NUM_WORD = '(?:\\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|thirty|sixty|ninety)';
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const AUDIENCE = '(?:customers|members|users|orders|residents|subscribers|accounts|students|businesses)';
/** People a term can be limited to, as a bare noun ("UK residents"); "accounts"/"orders" scope only after "for". */
const PEOPLE = '(?:customers|members|users|residents|subscribers|students|businesses)';
/** Audience / region / plan scope (sentence and nearest preceding heading or notice). */
const SCOPE_RE = new RegExp([
  String.raw`\bfor\s+(?:[a-z0-9-]+\s+){0,4}${AUDIENCE}\b`,
  String.raw`\bon\s+the\s+(?:[a-z0-9-]+\s+){1,3}plan\b`,
  String.raw`\b(?:[a-z0-9-]+\s+){0,2}${PEOPLE}\b`,
  // Qualified accounts/orders ("Business accounts only", "accounts opened after …") without the store banner's "no real accounts".
  String.raw`\b(?:business|enterprise|corporate|team|family|student|new|existing|personal|premium|education|nonprofit)\s+(?:accounts?|orders?)\b`,
  String.raw`\b(?:accounts?|orders?)\s+(?:only|opened|placed|created|registered|made|shipped|delivered|in|from|outside|within|based)\b`,
  String.raw`\b(?:united kingdom|united states|canada|australia|new zealand|ireland|europe|european union|germany|france|india|japan)\b`,
].join('|'), 'i');
/** Region abbreviations are case-sensitive ("US", never the pronoun "us"). */
const REGION_ABBR_RE = /\b(?:UK|EU|EEA|US|USA)\b/;
/** Hedges, conditions and time scope anywhere in the sentence. */
const HEDGE_RE = new RegExp([
  String.raw`\b(?:except\w*|exclud\w*|unless|otherwise|however|but|only|if|provided|subject\s+to|restrictions?|conditions?|limitations?|exclusions?|may\s+apply|terms\s+apply|certain|some\s+plans?)\b`,
  String.raw`\b(?:within|after|during|in|for)\s+the\s+first\s+${NUM_WORD}\s+(?:days?|weeks?|months?|years?|billing\s+(?:periods?|cycles?))\b`,
  String.raw`\bduring\s+(?:your|the)\s+(?:free\s+)?(?:trial|minimum\s+term|first|initial|intro\w*)`,
  String.raw`\bbefore\s+(?:\d{1,2}(?:st|nd|rd|th)?\s+${MONTH}|${MONTH}\s+\d{1,2}|\d{1,4}[-/.]\d|the\s+(?:end|trial|renewal|next|billing|first)|your\s+(?:trial|renewal|next|billing|first|plan|subscription|membership))`,
  String.raw`\*|†|‡`,
].join('|'), 'i');
/** Quotations, reviews and testimonials. */
const QUOTE_MARK_RE = /[“”«»„"]/;
const REVIEW_RE = /\b(?:customers?|members?|users?|subscribers?|people|reviewers?|everyone)\s+(?:are\s+)?(?:say|says|saying|said|love|loves|tell|told|agree)\b|\b(?:reviews?|testimonials?|rated|verified\s+(?:buyer|customer|purchase))\b|★|☆/i;
/** Headings that introduce reviews ("What people are saying", "What our customers say", "Happy members"). */
const REVIEW_HEADING_RE = /\bwhat\s+(?:our\s+)?(?:customers|members|users|people|subscribers)\b|\b(?:happy|satisfied)\s+(?:customers|members|users|subscribers)\b/i;
/** "… — Jamie, verified customer" / "– J. Doe" at the end of a snippet. */
const ATTRIBUTION_RE = /(?:^|\s)[—–-]{1,2}\s*[A-Z][a-z]+(?:\s+[A-Z][a-z.]*)?\.?\s*(?:,[^.!?]*)?$/;

const CLAUSE_BOUNDARY = /[,;:—–()]|\s-\s/;
const MAX_QUOTE = 600;

/** The clause (bounded by , ; : — – parentheses or a spaced hyphen) around [a, b) inside `sentence`. */
function clauseAround(sentence: string, a: number, b: number): string {
  let s = a;
  while (s > 0 && !CLAUSE_BOUNDARY.test(sentence[s - 1] ?? '')) s--;
  let e = b;
  while (e < sentence.length && !CLAUSE_BOUNDARY.test(sentence[e] ?? '')) e++;
  return `${sentence.slice(s, a)} ${sentence.slice(b, e)}`;
}

const scoped = (t: string): boolean => SCOPE_RE.test(t) || REGION_ABBR_RE.test(t);
const reviewish = (t: string): boolean => REVIEW_RE.test(t) || REVIEW_HEADING_RE.test(t);

/** "$9.99 per month", "$14.99/month", "$119.88 a year": recurring price amounts in a text. */
const RECURRING_PRICE_RE = /\$\s?(\d[\d,]*(?:\.\d{1,2})?)\s*(?:\/\s*|per\s+|a\s+|an\s+|every\s+|each\s+)(?:month|mo|year|yr|week|wk|day)\b/gi;

/** Snippet-level scope check: which checkout control the text belongs to, and what scopes the page. */
type Scope = { reason: PromiseSkipReason | null };
function scopeOf(s: Snippet, capture: CaptureResult, byOrder: readonly Snippet[]): Scope {
  const radios = capture.controls.filter((c) => c.kind === 'radio');
  const checked = radios.filter((c) => c.state === 'checked');
  const selected = radios.length === 0 ? null : checked.length === 1 ? (checked[0]?.controlId ?? null) : '';
  const controlOf = (x: Snippet): string | undefined => x.controlId ?? capture.controls.find((c) => c.labelEvidenceId === x.evidenceId)?.controlId;
  const ctl = controlOf(s);
  if (ctl !== undefined) {
    // Attributed text counts only for the selected plan's own radio (add-ons and selects are other scopes).
    if (selected === null || ctl !== selected) return { reason: 'other_scope' };
  } else if (radios.length > 1) {
    return { reason: 'unscoped' };
  }
  // Nearest preceding heading or notice (document order).
  const i = byOrder.findIndex((x) => x.evidenceId === s.evidenceId);
  for (let k = i - 1; k >= 0; k--) {
    const h = byOrder[k];
    if (!h || (h.role !== 'heading' && h.role !== 'notice')) continue;
    const t = normalizeText(h.text);
    if (reviewish(t)) return { reason: 'quoted' };
    if (scoped(t)) return { reason: 'hedged' };
    break;
  }
  // Fail closed if anything on the page — a heading, notice or other label, before or after the
  // text, at any level — scopes the page to an audience or region or introduces reviews: the promise
  // may not apply to this user. This holds for the selected plan's own card text too. Control labels
  // are not consulted here, so a plan merely named after a region ("UK Basic") is not a notice.
  for (const x of byOrder) {
    // Every non-label snippet, including the promise's own snippet (its other sentences), is consulted.
    if (x.role === 'control_label' || x.role === 'button_label') continue;
    const t = normalizeText(x.text);
    if (scoped(t) || reviewish(t)) return { reason: 'unscoped' };
  }
  if (ctl === undefined) {
    // Plan cards without radios: two or more distinct recurring prices outside add-on controls mean
    // the page offers several plans, and page-level text cannot be tied to one of them.
    if (radios.length === 0) {
      const prices = new Set<string>();
      for (const x of byOrder) {
        const c = controlOf(x);
        if (c !== undefined && capture.controls.some((k) => k.controlId === c && k.kind !== 'radio')) continue;
        for (const m of normalizeText(x.text).matchAll(RECURRING_PRICE_RE)) prices.add((m[1] ?? '').replace(/,/g, ''));
      }
      if (prices.size >= 2) return { reason: 'unscoped' };
    }
  }
  return { reason: null };
}

/**
 * Promises in the captured page, in evidence order then text order. `evidence` is the compiled
 * registry for the same capture: every quote is taken from, and validated against, its normalized
 * text. Only visible page evidence is read (never possibly-hidden text and never the user's notes).
 */
export function extractPromises(capture: CaptureResult, evidence: readonly Evidence[]): PromiseExtraction {
  const registry = new Map(evidence.map((e) => [e.id, e]));
  const snippets = new Map(capture.snippets.map((s) => [s.evidenceId, s]));
  const shadowed = shadowedEvidence(capture); // ADR-0010 v3: every visible snippet when the page holds counted hidden text
  const byOrder = [...capture.snippets].sort((a, b) => a.order - b.order || (a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0));
  const promises: ExtractedPromise[] = [];
  const skipped: PromiseSkip[] = [];
  for (const ev of evidence) {
    const text = ev.normalizedText;
    const spans = sentenceSpans(text);
    const snippet = snippets.get(ev.id);
    let n = 0;
    const seen = new Set<string>();
    for (const m of text.matchAll(PHRASE_RE)) {
      const at = m.index;
      const sp = spans.find((x) => x.start <= at && at < x.end);
      if (!sp) continue;
      const key = `${sp.start}:${sp.end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const skip = (reason: PromiseSkipReason): void => { skipped.push({ evidenceId: ev.id, reason }); };
      if (ev.visibility !== 'visible' || snippet?.visibility === 'suspicious' || shadowed.has(ev.id)) { skip('hidden'); continue; }
      if (ev.captureMethod === 'user_report' || ev.sourceKind === 'user_report') { skip('user_note'); continue; }
      // Evidence without a captured snippet has no provable page scope: fail closed.
      if (!snippet) { skip('unscoped'); continue; }
      const sentence = text.slice(sp.start, sp.end);
      const a = at - sp.start;
      const b = a + m[0].length;
      if (sentence.trimEnd().endsWith('?') || /^(?:can|could|may|do|does|is|are)\s+(?:i|you|we|members?|customers?)\b/i.test(sentence)) { skip('question'); continue; }
      if (QUOTE_MARK_RE.test(sentence) || REVIEW_RE.test(text) || ATTRIBUTION_RE.test(text)) { skip('quoted'); continue; }
      if (NEG_RE.test(clauseAround(sentence, a, b))) { skip('negated'); continue; }
      if (HEDGE_RE.test(sentence) || scoped(sentence)) { skip('hedged'); continue; }
      const sc = scopeOf(snippet, capture, byOrder);
      if (sc.reason) { skip(sc.reason); continue; }
      // Whole sentence, not only the clause: "Cancel whenever, Ontario." puts the qualifier after a comma.
      const otherWords = `${sentence.slice(0, a)} ${sentence.slice(b)}`.toLowerCase().replace(NEUTRAL_PHRASE_RE, ' ').match(/[\p{L}\p{N}'’-]+/gu) ?? [];
      if (!allNeutral(otherWords)) { skip('unknown_qualifier'); continue; }
      if (sentence.length > MAX_QUOTE) { skip('too_long'); continue; }
      const ref = { evidenceId: ev.id, quote: sentence, start: sp.start, end: sp.end };
      if (!checkRef(ref, registry).ok) continue; // defensive: never emit a quote that does not validate
      promises.push({ id: `${ev.id}#${n++}`, kind: 'cancel_anytime', ref, phrase: m[0] });
    }
  }
  return { promises, skipped };
}
