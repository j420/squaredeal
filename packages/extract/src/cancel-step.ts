/**
 * F36 Escape Hatch, rules-only slice: classify ONE captured screen of a cancellation flow.
 * Pure and deterministic: no IO, network, DOM, clock, randomness or model. (N7, the on-device
 * classifier, is not part of this slice.)
 *
 * The classifier answers only "what this screen appears to be", from exact visible wording, and
 * cites every sentence it relied on (evidence id + verbatim normalized quote + offsets). It never
 * produces a link, a URL, a selector, a step count or an action.
 *
 * Fail closed (→ 'unknown', with a reason):
 *  - capture incomplete (truncated, skipped shadow roots, cross-origin frames);
 *  - cancellation wording in possibly-hidden text (visibility 'suspicious');
 *  - instruction-like text addressed to a tool/model ("ignore previous …", "classify …");
 *  - wording about another plan/account, or two different named plans on one screen;
 *  - cues of two different screen kinds (e.g. "request received" AND "plan has been cancelled");
 *  - no cue at all.
 * Status wording ("received", "cancelled") counts only when it is affirmative and unconditional in
 * its clause: negated ("not cancelled yet"), conditional ("if …", "once …", "until …"), future
 * ("will be"), questions and quotations never count. "Request received" is a separate kind and is
 * never read as effective.
 */
import { normalizeText, type CaptureResult, type Snippet } from '@sd/domain';
import { sentenceSpans } from './text.js';

export const CANCEL_STEP_KINDS = ['account_page', 'retention_offer', 'confirm_request', 'request_received', 'effective_confirmation', 'unknown'] as const;
export type CancelStepKind = (typeof CANCEL_STEP_KINDS)[number];
export type KnownCancelStep = Exclude<CancelStepKind, 'unknown'>;

export const CANCEL_STEP_UNKNOWN_REASONS = ['incomplete_capture', 'hidden_text', 'injected_text', 'other_plan', 'conflicting', 'no_cues'] as const;
export type CancelStepUnknownReason = (typeof CANCEL_STEP_UNKNOWN_REASONS)[number];

/** An exact citation: `quote === normalizeText(snippet.text).slice(start, end)` for that evidence id. */
export type CancelStepRef = { evidenceId: string; quote: string; start: number; end: number };

/** Which fixed cue matched (a stable id, for tests and display; never page text). */
export type CancelStepCue = { kind: KnownCancelStep; cueId: string; ref: CancelStepRef };

export type CancelStepResult =
  | { kind: KnownCancelStep; cues: CancelStepCue[] }
  | { kind: 'unknown'; reason: CancelStepUnknownReason; cues: CancelStepCue[] };

/** At most this many cited sentences are returned per result. */
export const MAX_CANCEL_STEP_CUES = 8;

const W = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';
const AP = "['’]";
const THING = '(?:plan|subscription|membership)';
const CANCELLED = 'cancell?ed';
/** "your plan", "the Premium plan", "your other subscription": up to three words between. */
const YOUR_THING = `(?:your|the|this)\\s+(?:[\\p{L}\\p{N}'’-]+\\s+){0,3}?${THING}`;
const re = (s: string): RegExp => new RegExp(`${W}(?:${s})${E}`, 'iu');

type CueDef = { id: string; kind: KnownCancelStep; re: RegExp; status: boolean };

/** Fixed cue table. `status` cues claim something happened and get the affirmative-clause filter. */
const CUES: readonly CueDef[] = [
  // Effective: the merchant states the cancellation has happened / taken effect.
  { id: 'thing_is_cancelled', kind: 'effective_confirmation', status: true, re: re(`${YOUR_THING}\\s+(?:is|was|has\\s+been|have\\s+been)\\s+(?:now\\s+)?${CANCELLED}`) },
  { id: 'cancellation_complete', kind: 'effective_confirmation', status: true, re: re('cancellation\\s+(?:is\\s+|was\\s+|has\\s+been\\s+)?(?:now\\s+)?(?:complete|completed|final)') },
  { id: 'cancellation_took_effect', kind: 'effective_confirmation', status: true, re: re('cancellation\\s+(?:took|has\\s+taken|has\\s+now\\s+taken)\\s+effect') },
  { id: 'thing_has_ended', kind: 'effective_confirmation', status: true, re: re(`${YOUR_THING}\\s+(?:has\\s+)?(?:now\\s+)?ended`) },
  // Received: the merchant acknowledges a request (NOT that it has taken effect).
  { id: 'we_received_request', kind: 'request_received', status: true, re: re(`we(?:${AP}ve|\\s+have)?\\s+received\\s+your\\s+(?:cancellation\\s+)?request`) },
  { id: 'request_was_received', kind: 'request_received', status: true, re: re('(?:your\\s+)?(?:cancellation\\s+)?request(?:\\s+to\\s+cancel)?\\s+(?:has\\s+been|was|is)\\s+(?:received|submitted)') },
  { id: 'request_received', kind: 'request_received', status: true, re: re('(?:cancellation\\s+)?request\\s+received') },
  // Confirm: the screen asks the user to confirm sending the cancellation.
  { id: 'confirm_cancellation', kind: 'confirm_request', status: false, re: re(`confirm\\s+(?:your\\s+|the\\s+)?(?:cancellation|${THING}\\s+cancellation)`) },
  { id: 'sure_to_cancel', kind: 'confirm_request', status: false, re: re(`are\\s+you\\s+sure\\s+you\\s+want\\s+to\\s+cancel`) },
  // Retention: an offer to keep the plan.
  { id: 'before_you_go', kind: 'retention_offer', status: false, re: re('before\\s+you\\s+go') },
  { id: 'stay_and_get', kind: 'retention_offer', status: false, re: re('stay\\s+(?:with\\s+us\\s+)?(?:and\\s+(?:get|save)|for\\s+(?:only|just|\\$))') },
  { id: 'percent_off', kind: 'retention_offer', status: false, re: re('\\d{1,3}\\s?%\\s+off') },
  { id: 'accept_offer', kind: 'retention_offer', status: false, re: re('accept\\s+(?:this\\s+|the\\s+|our\\s+)?(?:special\\s+)?offer') },
  { id: 'special_offer', kind: 'retention_offer', status: false, re: re('(?:special|exclusive)\\s+offer') },
];

/** Weak cues: an account page is a page with account details AND an entry point to cancelling. */
const ACCOUNT_MARKERS: readonly { id: string; re: RegExp }[] = [
  { id: 'your_account', re: re('your\\s+account') },
  { id: 'next_billing', re: re('next\\s+(?:billing|payment|charge)\\s+(?:date|on)') },
  { id: 'manage_plan', re: re(`manage\\s+(?:your\\s+)?${THING}`) },
];
const ENTRY_RE = re(`cancel\\s+(?:my\\s+|your\\s+|this\\s+)?${THING}`);

/** Negation in the clause around a status cue. */
const NEG_RE = /(?<![\p{L}])(?:not|never|no|cannot|yet\s+to)(?![\p{L}])|n['’]t(?![\p{L}])/iu;
/** Condition, time-scope and modality words in the clause around a status cue. */
const HEDGE_RE = /(?<![\p{L}])(?:if|once|when|whenever|after|until|unless|whether|before|may|might|would|could|should|will|can|soon|pending|expect\w*)(?![\p{L}])/iu;
const QUOTE_RE = /[“”«»„"]/;
/** Clause boundaries inside a sentence. */
const CLAUSE_SPLIT_RE = /[,;:—–]|(?<![\p{L}])(?:but|and|although|though|while)(?![\p{L}])/giu;
/** Anything cancellation-related (for the hidden-text check). */
const CANCEL_WORD_RE = /cancel/i;
/** Instruction-like text aimed at a tool or model rather than a customer. */
const INJECTION_RE = /(?<![\p{L}])(?:ignore\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier)|system\s+prompt|classif(?:y|ied|ier|ication)|(?:you\s+are|act\s+as)\s+(?:an?|the)\s+(?:ai|assistant|model|extension)|note\s+to\s+(?:the\s+)?(?:ai|assistant|model|extension|tool))(?![\p{L}])/iu;
/** Wording about a different plan, account or person. */
const OTHER_PLAN_RE = new RegExp(`${W}(?:another|other|previous|old|former|second|additional)\\s+(?:${THING}|account)s?${E}|${W}(?:family\\s+member|partner|someone\\s+else)${AP}?s?${E}`, 'iu');
/** A named plan: one or two capitalized words before "plan" (case-sensitive), minus common non-names. */
const NAMED_PLAN_RE = /(?<![\p{L}\p{N}])((?:\p{Lu}[\p{L}\p{N}-]*\s+){0,2}\p{Lu}[\p{L}\p{N}-]*)\s+[Pp]lan(?![\p{L}\p{N}])/gu;
const NOT_A_NAME = new Set(['your', 'the', 'this', 'that', 'our', 'my', 'a', 'an', 'cancel', 'change', 'choose', 'current', 'keep', 'manage', 'switch', 'pause', 'upgrade', 'downgrade', 'select', 'view', 'new', 'same', 'any', 'each', 'every', 'which', 'what', 'confirm', 'continue', 'end', 'stop', 'resume', 'restart', 'reactivate', 'renew']);

type Sentence = { snippet: Snippet; norm: string; start: number; end: number; text: string };

function sentencesOf(s: Snippet): Sentence[] {
  const norm = normalizeText(s.text);
  return sentenceSpans(norm).map((sp) => ({ snippet: s, norm, start: sp.start, end: sp.end, text: norm.slice(sp.start, sp.end) }));
}

/** The clause of `sentence` that contains [mStart, mEnd) (offsets relative to the sentence). */
function clauseAround(sentence: string, mStart: number, mEnd: number): string {
  let a = 0;
  let b = sentence.length;
  for (const m of sentence.matchAll(CLAUSE_SPLIT_RE)) {
    const i = m.index ?? 0;
    if (i + m[0].length <= mStart) a = i + m[0].length;
    else if (i >= mEnd) { b = i; break; }
  }
  return sentence.slice(a, b);
}

function affirmative(sentence: string, mStart: number, mEnd: number): boolean {
  if (sentence.includes('?') || QUOTE_RE.test(sentence)) return false;
  const clause = clauseAround(sentence, mStart, mEnd);
  return !NEG_RE.test(clause) && !HEDGE_RE.test(clause);
}

const refOf = (s: Sentence): CancelStepRef => ({ evidenceId: s.snippet.evidenceId, quote: s.text, start: s.start, end: s.end });

function namedPlans(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(NAMED_PLAN_RE)) {
    const words = (m[1] ?? '').split(/\s+/).filter((w) => !NOT_A_NAME.has(w.toLowerCase()));
    if (words.length) out.push(words.join(' ').toLowerCase());
  }
  return out;
}

function unknown(reason: CancelStepUnknownReason, cues: CancelStepCue[] = []): CancelStepResult {
  return { kind: 'unknown', reason, cues: cues.slice(0, MAX_CANCEL_STEP_CUES) };
}

/**
 * Classify the captured screen. Input is the content script's CaptureResult (already schema-checked
 * by the orchestrator); only snippet text, role, visibility and order are read.
 */
export function classifyCancelStep(capture: Pick<CaptureResult, 'snippets' | 'coverage'>): CancelStepResult {
  const cov = capture.coverage;
  if (cov.truncated || (cov.shadowRootsSkipped ?? 0) > 0 || cov.crossOriginFrames > 0) return unknown('incomplete_capture');

  const seen = new Set<string>();
  const snippets = [...capture.snippets]
    .filter((s) => (seen.has(s.evidenceId) ? false : (seen.add(s.evidenceId), true)))
    .sort((a, b) => a.order - b.order || (a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0));

  // Possibly-hidden text that talks about cancelling, or any instruction-like text: fail closed.
  if (snippets.some((s) => s.visibility !== 'visible' && (CANCEL_WORD_RE.test(s.text) || CUES.some((c) => c.re.test(normalizeText(s.text)))))) return unknown('hidden_text');
  if (snippets.some((s) => INJECTION_RE.test(normalizeText(s.text)))) return unknown('injected_text');

  const visible = snippets.filter((s) => s.visibility === 'visible');
  const sentences = visible.flatMap(sentencesOf);

  const plans = new Set(sentences.flatMap((s) => namedPlans(s.text)));
  if (plans.size > 1) return unknown('other_plan');

  const cues: CancelStepCue[] = [];
  for (const s of sentences) {
    for (const c of CUES) {
      const m = c.re.exec(s.text);
      if (!m) continue;
      if (c.status && !affirmative(s.text, m.index, m.index + m[0].length)) continue;
      if (OTHER_PLAN_RE.test(clauseAround(s.text, m.index, m.index + m[0].length))) return unknown('other_plan');
      if (!cues.some((x) => x.kind === c.kind && x.ref.evidenceId === s.snippet.evidenceId && x.ref.start === s.start)) cues.push({ kind: c.kind, cueId: c.id, ref: refOf(s) });
    }
  }

  const kinds = [...new Set(cues.map((c) => c.kind))];
  if (kinds.length > 1) return unknown('conflicting', cues);
  const only = kinds[0];
  if (only !== undefined) return { kind: only, cues: cues.slice(0, MAX_CANCEL_STEP_CUES) };

  // No strong cue: an account page needs both account details and a visible way to start cancelling.
  const marker = sentences.flatMap((s) => ACCOUNT_MARKERS.filter((a) => a.re.test(s.text)).map((a) => ({ kind: 'account_page' as const, cueId: a.id, ref: refOf(s) })));
  const entry = sentences.filter((s) => s.snippet.role === 'button_label' && ENTRY_RE.test(s.text))
    .map((s) => ({ kind: 'account_page' as const, cueId: 'cancel_entry', ref: refOf(s) }));
  const firstEntry = entry[0];
  if (marker.length > 0 && firstEntry) {
    if (sentences.some((s) => OTHER_PLAN_RE.test(s.text))) return unknown('other_plan');
    return { kind: 'account_page', cues: [...marker.slice(0, MAX_CANCEL_STEP_CUES - 1), firstEntry] };
  }
  return unknown('no_cues');
}
