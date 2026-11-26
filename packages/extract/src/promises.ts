/**
 * F03 promise extraction (F25 evidence → promise). Deterministic, no model: a promise is extracted
 * only from an exact phrase in visible captured text, with an exact quote (verbatim sentence and
 * offsets that pass domain `checkRef`). Paraphrases are not extracted. Negated, hedged, scoped or
 * questioning wording is skipped (fail closed: no promise, so no promise test). Extraction never
 * changes any offer fact: "cancel anytime" says nothing about when cancelling takes effect, about
 * processing time or about fees, which the engine evaluates from their own evidence.
 */
import { checkRef, type Evidence, type EvidenceRef } from '@sd/domain';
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

export type PromiseSkipReason = 'hidden' | 'user_note' | 'negated' | 'hedged' | 'question' | 'too_long';
export type PromiseSkip = { evidenceId: string; reason: PromiseSkipReason };

export type PromiseExtraction = { promises: ExtractedPromise[]; skipped: PromiseSkip[] };

const PHRASE_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${CANCEL_ANYTIME_PHRASES.map((p) => p.replace(/ /g, '\\s')).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
/** Negation in the clause around the phrase ("cannot cancel anytime", "cancel anytime is not possible"). */
const NEG_RE = /(?<![\p{L}])(?:not|never|no|cannot|unable|nor)(?![\p{L}])|n['’]t(?![\p{L}])/iu;
/** Hedges, conditions and scope anywhere in the sentence ("except…", "unless…", "subject to…", "for UK customers"). */
const HEDGE_RE = new RegExp([
  String.raw`\b(?:except|excepting|excluding|unless|otherwise|however|but|only|if|provided|subject\s+to|restrictions?|conditions?|limitations?|exclusions?|may\s+apply|terms\s+apply|certain|some\s+plans?)\b`,
  String.raw`\bfor\s+(?:[a-z0-9-]+\s+){0,4}(?:customers|members|users|orders|residents|subscribers|accounts|students)\b`,
  String.raw`\bon\s+the\s+(?:[a-z0-9-]+\s+){1,3}plan\b`,
  String.raw`\*|†|‡`,
].join('|'), 'i');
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

/**
 * Promises in the given evidence, in evidence order then text order. Only visible page evidence is
 * read (never possibly-hidden text and never the user's own notes).
 */
export function extractPromises(evidence: readonly Evidence[]): PromiseExtraction {
  const registry = new Map(evidence.map((e) => [e.id, e]));
  const promises: ExtractedPromise[] = [];
  const skipped: PromiseSkip[] = [];
  for (const ev of evidence) {
    const text = ev.normalizedText;
    const spans = sentenceSpans(text);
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
      if (ev.visibility !== 'visible') { skip('hidden'); continue; }
      if (ev.captureMethod === 'user_report' || ev.sourceKind === 'user_report') { skip('user_note'); continue; }
      const sentence = text.slice(sp.start, sp.end);
      const a = at - sp.start;
      const b = a + m[0].length;
      if (sentence.trimEnd().endsWith('?') || /^(?:can|could|may|do|does|is|are)\s+(?:i|you|we|members?|customers?)\b/i.test(sentence)) { skip('question'); continue; }
      if (NEG_RE.test(clauseAround(sentence, a, b))) { skip('negated'); continue; }
      if (HEDGE_RE.test(sentence)) { skip('hedged'); continue; }
      if (sentence.length > MAX_QUOTE) { skip('too_long'); continue; }
      const ref = { evidenceId: ev.id, quote: sentence, start: sp.start, end: sp.end };
      if (!checkRef(ref, registry).ok) continue; // defensive: never emit a quote that does not validate
      promises.push({ id: `${ev.id}#${n++}`, kind: 'cancel_anytime', ref, phrase: m[0] });
    }
  }
  return { promises, skipped };
}
