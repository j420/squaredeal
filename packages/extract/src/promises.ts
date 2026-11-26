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
 *  - in possibly-hidden text or in the user's own notes.
 */
import { checkRef, normalizeText, type CaptureResult, type Evidence, type EvidenceRef, type Snippet } from '@sd/domain';
import { sentenceSpans } from './text.js';

/** Closed set of promise kinds (mirrors @sd/engine PROMISE_KINDS; extract may not import engine). */
export const PROMISE_PHRASE_KINDS = ['cancel_anytime'] as const;
export type PromisePhraseKind = (typeof PROMISE_PHRASE_KINDS)[number];

/** Exact phrases, longest first so the widest match wins. Matched case-insensitively on whole words. */
export const CANCEL_ANYTIME_PHRASES = ['you can cancel at any time', 'cancel at any time', 'cancel anytime'] as const;

export type ExtractedPromise = {
  /** Deterministic id: evidence id + ordinal of the promise within it. */
  id: string;
  kind: PromisePhraseKind;
  /** The sentence that contains the phrase, verbatim from the evidence's normalized text, with offsets. */
  ref: EvidenceRef & { start: number; end: number };
  /** The phrase as it appears on the page. */
  phrase: string;
};

export type PromiseSkipReason = 'hidden' | 'user_note' | 'negated' | 'hedged' | 'question' | 'quoted' | 'other_scope' | 'unscoped' | 'too_long';
export type PromiseSkip = { evidenceId: string; reason: PromiseSkipReason };

export type PromiseExtraction = { promises: ExtractedPromise[]; skipped: PromiseSkip[] };

const PHRASE_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${CANCEL_ANYTIME_PHRASES.map((p) => p.replace(/ /g, '\\s')).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
/** Negation in the clause around the phrase ("cannot cancel anytime", "cancel anytime is not possible"). */
const NEG_RE = /(?<![\p{L}])(?:not|never|no|cannot|unable|nor)(?![\p{L}])|n['’]t(?![\p{L}])/iu;

const NUM_WORD = '(?:\\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|thirty|sixty|ninety)';
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const AUDIENCE = '(?:customers|members|users|orders|residents|subscribers|accounts|students|businesses)';
/** Audience / region / plan scope (sentence and nearest preceding heading or notice). */
const SCOPE_RE = new RegExp([
  String.raw`\bfor\s+(?:[a-z0-9-]+\s+){0,4}${AUDIENCE}\b`,
  String.raw`\bon\s+the\s+(?:[a-z0-9-]+\s+){1,3}plan\b`,
  String.raw`\b(?:[a-z0-9-]+\s+){0,2}${AUDIENCE}\b`,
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
const REVIEW_RE = /\b(?:customers?|members?|users?|subscribers?|people|reviewers?|everyone)\s+(?:say|said|love|loves|tell|told|agree)\b|\b(?:reviews?|testimonials?|rated|verified\s+(?:buyer|customer|purchase))\b|★|☆/i;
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

/** Snippet-level scope check: which checkout control the text belongs to, and what heads it. */
type Scope = { reason: PromiseSkipReason | null };
function scopeOf(s: Snippet, capture: CaptureResult, byOrder: readonly Snippet[]): Scope {
  const radios = capture.controls.filter((c) => c.kind === 'radio');
  const checked = radios.filter((c) => c.state === 'checked');
  const selected = radios.length === 0 ? null : checked.length === 1 ? (checked[0]?.controlId ?? null) : '';
  const ctl = s.controlId ?? capture.controls.find((c) => c.labelEvidenceId === s.evidenceId)?.controlId;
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
    if (REVIEW_RE.test(t) || /\bwhat\s+(?:our\s+)?(?:customers|members|users)\b/i.test(t)) return { reason: 'quoted' };
    if (scoped(t)) return { reason: 'hedged' };
    break;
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
      if (ev.visibility !== 'visible' || snippet?.visibility === 'suspicious') { skip('hidden'); continue; }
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
      if (sentence.length > MAX_QUOTE) { skip('too_long'); continue; }
      const ref = { evidenceId: ev.id, quote: sentence, start: sp.start, end: sp.end };
      if (!checkRef(ref, registry).ok) continue; // defensive: never emit a quote that does not validate
      promises.push({ id: `${ev.id}#${n++}`, kind: 'cancel_anytime', ref, phrase: m[0] });
    }
  }
  return { promises, skipped };
}
