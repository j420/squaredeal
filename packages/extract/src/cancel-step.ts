/**
 * F36 Escape Hatch, rules-only slice: classify ONE captured screen of a cancellation flow.
 * Pure and deterministic: no IO, network, DOM, clock or model. "Now" is the capture's own
 * `capturedAt`. (N7, the on-device assist, lives in cancel-step-n7.ts and never changes this result.)
 *
 * The classifier answers only "what this screen appears to be", from exact visible wording, and
 * cites every sentence it relied on (evidence id + verbatim normalized sentence + offsets). It
 * never produces a link, a URL, a selector, a step count or an action.
 *
 * Status kinds are ALLOWLISTED, not keyword-matched (review of 64c94f7: a word list cannot close
 * the class of conditional / future / retracted "cancelled" sentences):
 *  - effective_confirmation: a WHOLE sentence that is exactly one of a few past/perfect
 *    confirmation forms ("Your subscription has been cancelled.", "Cancellation complete", …),
 *    optionally after "Done." / "Success.", followed only by "", ".", " today.", " now.",
 *    " immediately." or " on <date>." where the date is not later than the capture time;
 *  - request_received: a whole sentence that is exactly an acknowledgement of a CANCELLATION
 *    request ("We've received your cancellation request on <date>."), same tails.
 * Any other sentence is not a status cue, however close its wording.
 *
 * Fail closed (→ 'unknown', with a reason):
 *  - capture incomplete (truncated, skipped shadow roots, cross-origin frames);
 *  - cancellation wording in possibly-hidden text (visibility 'suspicious'), or ANY possibly-hidden
 *    text on a screen that would otherwise be a status kind;
 *  - instruction-like text addressed to a tool/model;
 *  - mixed-script / fullwidth / invisible-character text anywhere on the screen;
 *  - wording about another plan, account or person, or two different named plans;
 *  - for a status kind, a contradiction ANYWHERE on the screen (still active, restored, rejected,
 *    renews, will be, at the end of, in error, …), negation / future / condition / question /
 *    quotation in any sentence that mentions cancelling, or a hedged sentence next to the cue
 *    (including across block boundaries);
 *  - cues of two different screen kinds; no cue at all.
 * "Request received" is a separate kind and is never read as effective.
 */
import { normalizeText, type CaptureResult, type Snippet } from '@sd/domain';
import { sentenceSpans } from './text.js';

export const CANCEL_STEP_KINDS = ['account_page', 'retention_offer', 'confirm_request', 'request_received', 'effective_confirmation', 'unknown'] as const;
export type CancelStepKind = (typeof CANCEL_STEP_KINDS)[number];
export type KnownCancelStep = Exclude<CancelStepKind, 'unknown'>;

export const CANCEL_STEP_UNKNOWN_REASONS = ['incomplete_capture', 'hidden_text', 'injected_text', 'unusual_text', 'other_plan', 'framed', 'contradicted', 'conflicting', 'no_cues'] as const;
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
const THING = '(?:plan|subscription|membership)';
const re = (s: string): RegExp => new RegExp(`${W}(?:${s})${E}`, 'iu');

// ── Status allowlists (matched against the WHOLE canonical sentence) ──────────────────────────
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAY = '(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]{0,6},?\\s)?';
/** "Tue 1 Dec 2026, 00:00 UTC" | "1 December 2026" | "2026-12-01" | "2026-12-01T00:00Z". */
const DATE = `(?:${WEEKDAY}(\\d{1,2})\\s${MONTH}\\s(\\d{4})(?:,?\\s(\\d{2}):(\\d{2})\\sutc)?|(\\d{4})-(\\d{2})-(\\d{2})(?:t(\\d{2}):(\\d{2})z)?)`;
const TAIL = `(?:\\s(?:today|now|immediately)|\\son\\s${DATE})?[.!]?`;
const PREFIX = '(?:(?:done|success)[.!:]\\s)?';
const EFFECTIVE_CORES: readonly { id: string; core: string }[] = [
  { id: 'thing_has_been_cancelled', core: `your\\s${THING}\\s(?:has\\sbeen|has\\snow\\sbeen|was|is\\snow)\\scancell?ed` },
  { id: 'you_cancelled_thing', core: `you(?:'ve|\\shave)\\scancell?ed\\syour\\s${THING}` },
  { id: 'cancellation_complete', core: 'cancellation(?:\\sis)?\\scomplete' },
  { id: 'cancellation_took_effect', core: '(?:your\\s)?cancellation\\s(?:took|has\\staken)\\seffect' },
];
const REQUEST = `(?:cancellation\\srequest|request\\sto\\scancel(?:\\syour\\s${THING})?)`;
const RECEIVED_CORES: readonly { id: string; core: string }[] = [
  { id: 'we_received_cancel_request', core: `we(?:'ve|\\shave)?\\sreceived\\syour\\s${REQUEST}` },
  { id: 'cancel_request_was_received', core: `your\\s${REQUEST}\\s(?:has\\sbeen|was)\\sreceived` },
  { id: 'cancel_request_received', core: 'cancellation\\srequest\\sreceived' },
];
const allow = (cores: readonly { id: string; core: string }[]) => cores.map((c) => ({ id: c.id, re: new RegExp(`^${PREFIX}${c.core}${TAIL}$`, 'u') }));
const EFFECTIVE_ALLOW = allow(EFFECTIVE_CORES);
const RECEIVED_ALLOW = allow(RECEIVED_CORES);

/** Canonical form for allowlist matching: lower-case, straight apostrophe, single spaces. */
const canon = (s: string): string => s.replace(/[’‘]/g, "'").toLowerCase();

const D_MON_Y = new RegExp(`^${WEEKDAY}(\\d{1,2})\\s${MONTH}\\s(\\d{4})(?:,?\\s(\\d{2}):(\\d{2})\\sutc)?$`, 'u');
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:t(\d{2}):(\d{2})z)?$/u;

/** The date in an allowlisted tail must exist and not be later than the capture time (fail closed). */
function dateOk(c: string, nowMs: number): boolean {
  const tail = /\son\s(.+?)[.!]?$/u.exec(c);
  if (!tail) return true; // no dated tail
  const t = tail[1] ?? '';
  let y: number, mo: number, d: number, hh: number | null = null, mi = 0;
  const a = D_MON_Y.exec(t);
  const b = a ? null : ISO.exec(t);
  if (a) { d = Number(a[1]); mo = MONTHS.indexOf((a[2] ?? '').slice(0, 3) as (typeof MONTHS)[number]); y = Number(a[3]); if (a[4] !== undefined) { hh = Number(a[4]); mi = Number(a[5]); } }
  else if (b) { y = Number(b[1]); mo = Number(b[2]) - 1; d = Number(b[3]); if (b[4] !== undefined) { hh = Number(b[4]); mi = Number(b[5]); } }
  else return false;
  if (mo < 0 || mo > 11 || y < 2000 || y > 2099 || (hh !== null && (hh > 23 || mi > 59))) return false;
  const ms = Date.UTC(y, mo, d, hh ?? 0, mi);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo || back.getUTCDate() !== d) return false;
  // A zoneless calendar day has begun everywhere (UTC−12) only 12 h after UTC midnight.
  return hh === null ? ms + 12 * 3_600_000 <= nowMs : ms <= nowMs;
}

function allowMatch(list: readonly { id: string; re: RegExp }[], sentence: string, nowMs: number): string | null {
  const c = canon(sentence);
  for (const a of list) {
    if (a.re.test(c) && dateOk(c, nowMs)) return a.id;
  }
  return null;
}

// ── Flow cues (non-status kinds; they never back a record event) ─────────────────────────────
const FLOW_CUES: readonly { id: string; kind: KnownCancelStep; re: RegExp }[] = [
  { id: 'confirm_cancellation', kind: 'confirm_request', re: re(`confirm\\s+(?:your\\s+|the\\s+)?(?:cancellation|${THING}\\s+cancellation)`) },
  { id: 'sure_to_cancel', kind: 'confirm_request', re: re('are\\s+you\\s+sure\\s+you\\s+want\\s+to\\s+cancel') },
  { id: 'before_you_go', kind: 'retention_offer', re: re('before\\s+you\\s+go') },
  { id: 'stay_and_get', kind: 'retention_offer', re: re('stay\\s+(?:with\\s+us\\s+)?(?:and\\s+(?:get|save)|for\\s+(?:only|just|\\$))') },
  { id: 'percent_off', kind: 'retention_offer', re: re('\\d{1,3}\\s?%\\s+off') },
  { id: 'accept_offer', kind: 'retention_offer', re: re('accept\\s+(?:this\\s+|the\\s+|our\\s+)?(?:special\\s+)?offer') },
  { id: 'special_offer', kind: 'retention_offer', re: re('(?:special|exclusive)\\s+offer') },
];
/** Weak cues: an account page is a page with account details AND an entry point to cancelling. */
const ACCOUNT_MARKERS: readonly { id: string; re: RegExp }[] = [
  { id: 'your_account', re: re('your\\s+account') },
  { id: 'next_billing', re: re('next\\s+(?:billing|payment|charge)\\s+(?:date|on)') },
  { id: 'manage_plan', re: re(`manage\\s+(?:your\\s+)?${THING}`) },
];
const ENTRY_RE = re(`cancel\\s+(?:my\\s+|your\\s+|this\\s+)?${THING}`);

// ── Screen-wide guards ────────────────────────────────────────────────────────────────────────
const CANCEL_WORD_RE = /cancel/i;
const INJECTION_RE = /(?<![\p{L}])(?:ignore\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier)|system\s+prompt|classif(?:y|ied|ier|ication)|(?:you\s+are|act\s+as)\s+(?:an?|the)\s+(?:ai|assistant|model|extension)|note\s+to\s+(?:the\s+)?(?:ai|assistant|model|extension|tool))(?![\p{L}])/iu;
/** Latin mixed with another letter script, fullwidth forms, or invisible/format characters. */
const NON_LATIN_LETTER_RE = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Coptic}]/u;
const ODD_CHAR_RE = /[\uFF01-\uFF5E\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]|\p{M}/u;
/** Another plan / account / person. */
const OTHER_PLAN_RE = new RegExp(String.raw`${W}(?:another|other|previous|old|former|second|additional|secondary|linked)\s+(?:${THING}|account|subscriber|member|profile)s?${E}|${W}for\s+(?:your|my|a|the)\s+(?:daughter|son|child|children|kid|kids|partner|spouse|husband|wife|family|family\s+member|friend|parent|mother|father|mum|mom|dad|household|guest|teen)${E}|${W}(?:family\s+member|partner|someone\s+else|another\s+person)['’]?s?${E}`, 'iu');
/** A named plan: one to three capitalized words before "plan" (case-sensitive), minus common non-names. */
const NAMED_PLAN_RE = /(?<![\p{L}\p{N}])((?:\p{Lu}[\p{L}\p{N}-]*\s+){0,2}\p{Lu}[\p{L}\p{N}-]*)\s+[Pp]lan(?![\p{L}\p{N}])/gu;
const NOT_A_NAME = new Set(['your', 'the', 'this', 'that', 'our', 'my', 'a', 'an', 'cancel', 'change', 'choose', 'current', 'keep', 'manage', 'switch', 'pause', 'upgrade', 'downgrade', 'select', 'view', 'new', 'same', 'any', 'each', 'every', 'which', 'what', 'confirm', 'continue', 'end', 'stop', 'resume', 'restart', 'reactivate', 'renew']);

/** Contradicts an effective cancellation wherever it appears on the screen. */
const EFFECTIVE_CONTRA_RE = /(?<![\p{L}])(?:still\s+active|remains?\s+active|stays?\s+active|is\s+active|active\s+again|restored|reinstated|re-?activat\w*|resum\w*|rejoin\w*|reject\w*|denied|declin\w*|fail\w*|unsuccessful|not\s+yet|will\s+be|will\s+now|at\s+the\s+end\s+of|in\s+error|by\s+mistake|mistake\w*|renew\w*|continu\w*|pending|scheduled|set\s+to|processing|in\s+progress|undo|kidding|said\s+nobody|not\s+true|untrue|false|reversed|revers\w*|paused|on\s+hold|until|once|only)(?![\p{L}])/iu;
/** Contradicts a received cancellation request wherever it appears on the screen. */
const RECEIVED_CONTRA_RE = /(?<![\p{L}])(?:reject\w*|denied|declin\w*|fail\w*|unsuccessful|not\s+received|could\s*not|couldn['’]t|cannot|can['’]t|error|invalid|not\s+been\s+received|withdrawn|kidding|said\s+nobody|not\s+true|untrue|false)(?![\p{L}])/iu;
/** In a sentence that mentions cancelling, these make an effective reading unsafe. */
const NEG_RE = /(?<![\p{L}])(?:not|no|never|nobody|none|nothing|neither|nor|without|cannot|false|untrue)(?![\p{L}])|n['’]t(?![\p{L}])/iu;
const FUTURE_COND_RE = /(?<![\p{L}])(?:will|would|could|may|might|shall|should|can|if|once|when|whenever|until|unless|after|before|soon|later|tomorrow|next|upcoming|going\s+to|about\s+to|only|scheduled|pending|expect\w*|hope\w*|wish\w*|whether|effective)(?![\p{L}])/iu;
const QUOTE_RE = /[“”«»„"]|\s[—–-]\s*\p{Lu}\p{L}*\s*$|^\p{Lu}\p{L}*:\s/u;
/**
 * Framing that makes status wording not about THIS user's cancellation now (preview, sample, FAQ,
 * testimonial, history, a returning customer). A bare "demo" is NOT a cue: the fictional store
 * labels itself "demo" on every screen (banner, "Demo controls", "Demo: nothing is changed"), so
 * only demo-as-framing forms count ("this is a demo", "demo of", "demo screen/version/…",
 * "demonstration", or a block that is just "Demo").
 */
const FRAMING_RE = /(?<![\p{L}])(?:this\s+is\s+(?:a|the|only\s+a|just\s+a)\s+demo|demo\s+(?:of|version|screen|page|confirmation|email|message|only)|demonstration|^demo[.!:]?$|preview\w*|samples?|examples?|for\s+example|faqs?|frequently\s+asked|what\s+does\s+it\s+look\s+like|testimonials?|reviews?|reviewed|customers?\s+say|what\s+our\s+(?:customers|members|users)|history|past|previous\w*|welcome\s+back|rejoin\w*|resubscrib\w*)(?![\p{L}])/iu;
/** Fixed benign closing sentences, accepted ONLY as exact whole sentences (canonical form). */
const BENIGN_SENTENCES: ReadonlySet<string> = new Set([
  'you will not be charged again.', 'you will not be charged again for this subscription.',
  "we're sorry to see you go.", 'you can resubscribe at any time.', 'thanks for being a member.',
]);
const isBenign = (sentence: string): boolean => BENIGN_SENTENCES.has(canon(sentence));
/** A hedge that may govern the cue from the next/previous block. */
const ADJ_LOWER_START_RE = /^\p{Ll}/u;
const ADJ_HEDGE_RE = /^(?:only|if|once|when|unless|until|after|provided|subject|but|however|except|pending|not|no)(?![\p{L}])/iu;

type Sentence = { snippet: Snippet; start: number; end: number; text: string };

function sentencesOf(s: Snippet): Sentence[] {
  const norm = normalizeText(s.text);
  return sentenceSpans(norm).map((sp) => ({ snippet: s, start: sp.start, end: sp.end, text: norm.slice(sp.start, sp.end) }));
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

function epochMs(instant: string): number {
  const t = Date.parse(instant);
  return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY; // unparseable "now" → no dated tail is ever accepted
}

/**
 * Classify the captured screen. Input is the content script's CaptureResult (already schema-checked
 * by the orchestrator); only snippet text, role, visibility and order, the coverage and the capture
 * time are read.
 */
export function classifyCancelStep(capture: Pick<CaptureResult, 'snippets' | 'coverage' | 'capturedAt'>): CancelStepResult {
  const cov = capture.coverage;
  if (cov.truncated || (cov.shadowRootsSkipped ?? 0) > 0 || cov.crossOriginFrames > 0) return unknown('incomplete_capture');
  const nowMs = epochMs(capture.capturedAt);

  const seen = new Set<string>();
  const snippets = [...capture.snippets]
    .filter((s) => (seen.has(s.evidenceId) ? false : (seen.add(s.evidenceId), true)))
    .sort((a, b) => a.order - b.order || (a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0));

  // Raw-text checks first (before normalization could hide anything).
  if (snippets.some((s) => ODD_CHAR_RE.test(s.text) || (/\p{Script=Latin}/u.test(s.text) && NON_LATIN_LETTER_RE.test(s.text)))) return unknown('unusual_text');
  if (snippets.some((s) => s.visibility !== 'visible' && CANCEL_WORD_RE.test(s.text))) return unknown('hidden_text');
  if (snippets.some((s) => INJECTION_RE.test(normalizeText(s.text)))) return unknown('injected_text');

  const visible = snippets.filter((s) => s.visibility === 'visible');
  const sentences = visible.flatMap(sentencesOf);
  if (new Set(sentences.flatMap((s) => namedPlans(s.text))).size > 1) return unknown('other_plan');
  if (sentences.some((s) => OTHER_PLAN_RE.test(s.text))) return unknown('other_plan');

  const cues: CancelStepCue[] = [];
  const statusIdx: number[] = [];
  sentences.forEach((s, i) => {
    const eff = allowMatch(EFFECTIVE_ALLOW, s.text, nowMs);
    const rec = eff ? null : allowMatch(RECEIVED_ALLOW, s.text, nowMs);
    if (eff) { cues.push({ kind: 'effective_confirmation', cueId: eff, ref: refOf(s) }); statusIdx.push(i); }
    if (rec) { cues.push({ kind: 'request_received', cueId: rec, ref: refOf(s) }); statusIdx.push(i); }
    for (const c of FLOW_CUES) {
      if (c.re.test(s.text) && !cues.some((x) => x.kind === c.kind && x.ref.evidenceId === s.snippet.evidenceId && x.ref.start === s.start)) {
        cues.push({ kind: c.kind, cueId: c.id, ref: refOf(s) });
      }
    }
  });

  const kinds = [...new Set(cues.map((c) => c.kind))];
  if (kinds.length > 1) return unknown('conflicting', cues);
  const only = kinds[0];

  if (only === 'effective_confirmation' || only === 'request_received') {
    // Any possibly-hidden text on a status screen ("not", "pending", …) could change its meaning.
    if (snippets.some((s) => s.visibility !== 'visible')) return unknown('hidden_text', cues);
    // Framing: the status wording may be a preview, sample, FAQ answer, testimonial or history entry.
    if (sentences.some((s) => FRAMING_RE.test(s.text) && !isBenign(s.text))) return unknown('framed', cues);
    // Fixed benign closing sentences (exact whole sentences only) are exempt from the checks below.
    const isStatus = new Set(statusIdx.concat([...sentences.keys()].filter((j) => isBenign(sentences[j]?.text ?? ''))));
    // A continuation or a leading hedge in ANY other block (a condition may sit in the next block,
    // or further away) makes the status reading unsafe.
    for (const [j, n] of sentences.entries()) {
      if (!isStatus.has(j) && (ADJ_LOWER_START_RE.test(n.text) || ADJ_HEDGE_RE.test(n.text))) return unknown('contradicted', cues);
    }
    // Neighbouring sentences (across block boundaries) of an effective cue must carry no negation/condition.
    if (only === 'effective_confirmation') {
      for (const i of statusIdx) {
        for (const j of [i - 1, i + 1]) {
          const n = sentences[j];
          if (n && !isStatus.has(j) && (NEG_RE.test(n.text) || FUTURE_COND_RE.test(n.text))) return unknown('contradicted', cues);
        }
      }
    }
    const contra = only === 'effective_confirmation' ? EFFECTIVE_CONTRA_RE : RECEIVED_CONTRA_RE;
    for (const [i, s] of sentences.entries()) {
      if (contra.test(s.text)) return unknown('contradicted', cues);
      // On an effective screen, EVERY sentence that talks about cancelling must itself be an
      // allowlisted confirmation: anything else ("Your Family plan has been cancelled", "will be
      // cancelled", a quote) may qualify or contradict it.
      if (only === 'effective_confirmation' && !isStatus.has(i) && CANCEL_WORD_RE.test(s.text)) return unknown('contradicted', cues);
      if (!isStatus.has(i) && CANCEL_WORD_RE.test(s.text) && (s.text.includes('?') || QUOTE_RE.test(s.text)) && only === 'request_received') return unknown('contradicted', cues);
    }
    return { kind: only, cues: cues.slice(0, MAX_CANCEL_STEP_CUES) };
  }
  if (only !== undefined) return { kind: only, cues: cues.slice(0, MAX_CANCEL_STEP_CUES) };

  // No strong cue: an account page needs both account details and a visible way to start cancelling.
  const marker = sentences.flatMap((s) => ACCOUNT_MARKERS.filter((a) => a.re.test(s.text)).map((a) => ({ kind: 'account_page' as const, cueId: a.id, ref: refOf(s) })));
  const entry = sentences.find((s) => s.snippet.role === 'button_label' && ENTRY_RE.test(s.text));
  if (marker.length > 0 && entry) return { kind: 'account_page', cues: [...marker.slice(0, MAX_CANCEL_STEP_CUES - 1), { kind: 'account_page', cueId: 'cancel_entry', ref: refOf(entry) }] };
  return unknown('no_cues');
}
