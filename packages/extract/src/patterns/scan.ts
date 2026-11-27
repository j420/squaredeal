/**
 * F29 Scan detectors (H narrow scope: preselected optional add-on; renewal not stated near the
 * price). Pure and deterministic over a CaptureResult and the Offer compiled from it: no IO, clock,
 * randomness or model. Rules (IMPLEMENTATION_PLAN §5.1 last bullet):
 *  - "preselected" needs the panel's FIRST observation of the page; without it the result is unknown.
 *  - "renewal not near the price" needs the actual renewal wording (terms/fine print) AND the
 *    presentation evidence (the plan's visible price/total lines); both are quoted.
 *  - Suspicious (possibly hidden) snippets are never a premise for a finding; they can only turn a
 *    finding into 'unknown'.
 *  - Incomplete or conflicting evidence → 'unknown' (no suggested pattern), never an observed finding.
 */
import type { CaptureResult, ControlObs, Offer, OfferAddOn, Snippet } from '@sd/domain';
import { isOneTimePurchaseQuote, periodsIn, hasUnparsedRecurrence } from '../derive.js';
import { normalizeText, occurrences } from '../text.js';
import type { ObservedFact, ObservedQuote, PatternFinding, ScanInput, ScanResult, UnknownReason } from './types.js';

/** Neutral sentences (evidence-first; no intent is attributed to the merchant). */
export const SUSPECTED_SENTENCES = {
  preselected_optional_addon: 'Optional add-on that was already ticked when the page was first read — you may not have chosen it.',
  renewal_not_near_price: 'Renews automatically — stated in the fine print, not next to the price.',
  resetting_countdown: 'A countdown showed more time left on a later read than on the first read — it may restart rather than mark a fixed deadline.',
  guilt_worded_decline: 'The button for saying no is worded to make declining sound like a bad choice.',
} as const;

/** The fixed neutral wording offered for a guilt-worded decline (never derived from page text). */
export const NEUTRAL_DECLINE = 'No thanks';

/** Pages whose declared language is English (BCP 47 primary tag 'en'); anything else, incl. 'und', is not scanned. */
export const isScannableLanguage = (language: string): boolean => /^en(?:-|$)/i.test(language);

// ── wording tables ───────────────────────────────────────────────────────────────────────────
/** Wording that states an automatic renewal / recurrence (fine print). */
const RENEWAL_RE = /\brenew(?:s|al|ed|ing)?\b|\bauto-?renew|\brecurring\b|\buntil (?:you )?cancel(?:led)?\b|\b(?:charged|billed)\b[^.]*\b(?:every|each) (?:\d+ )?(?:weeks?|months?|years?)\b/;
/** Negated renewal wording ("does not renew", "no automatic renewal", "not a subscription"). */
const NEG_RENEWAL_RE = /\b(?:does not|doesn't|will not|won't|never|not|cannot) (?:automatically |auto-?)?renew|\bno (?:automatic |auto-)?renewal\b|\bnot (?:a )?(?:recurring|subscription)\b|\bno recurring\b|\bno subscription\b|\bnon-recurring\b|\bone-time\b/;
/** Renewal the consumer must opt into is not an automatic renewal. */
const OPT_IN_RE = /\bif you (?:choose|opt|select|turn on|enable|switch on|want)\b|\byou (?:can|may) (?:choose|opt|turn on|enable|switch on)\b|\boptional (?:auto-?)?renewal\b|\bopt in\b/;
/** A price/total line that itself mentions recurrence or renewal. */
const PRICE_RECUR_RE = /\brenew|\brecurring\b|\bsubscription\b|\bauto-?renew|\buntil (?:you )?cancel|\bevery\b|\beach (?:week|month|year)\b/;

function lower(s: string): string { return normalizeText(s).toLowerCase(); }
const nameRe = (name: string): RegExp => new RegExp(`(?<![a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`);

/** Sentences of a normalized text, as verbatim slices with offsets (split after . ! ? before a capital/digit/$). */
function sentences(norm: string): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = [];
  const re = /(?<=[.!?])\s+(?=[A-Z0-9$(])/g;
  let last = 0;
  for (const m of norm.matchAll(re)) {
    const idx = m.index ?? 0;
    out.push({ text: norm.slice(last, idx), start: last });
    last = idx + m[0].length;
  }
  if (last < norm.length) out.push({ text: norm.slice(last), start: last });
  return out.filter((s) => s.text.trim().length > 0);
}

function quoteOf(s: Snippet, text: string, about: ObservedQuote['about']): ObservedQuote | null {
  const norm = normalizeText(s.text);
  const q = text.trim();
  if (q.length === 0 || q.length > 600 || occurrences(norm, q) !== 1) return null;
  const start = norm.indexOf(q);
  return { kind: 'quote', evidenceId: s.evidenceId, quote: q, start, end: start + q.length, about };
}

const mentionsRecurrence = (text: string): boolean => {
  const t = lower(text);
  const p = periodsIn(t);
  return p.has('year') || p.has('month') || p.has('week') || PRICE_RECUR_RE.test(t) || hasUnparsedRecurrence(t);
};
const negatesRecurrence = (text: string): boolean => { const t = lower(text); return NEG_RENEWAL_RE.test(t) || isOneTimePurchaseQuote(t); };

function coverageIncomplete(c: CaptureResult): boolean {
  return c.coverage.truncated || c.coverage.crossOriginFrames > 0 || (c.coverage.shadowRootsSkipped ?? 0) > 0;
}

function unknown(category: PatternFinding['category'], subject: PatternFinding['subject'], why: UnknownReason, facts: ObservedFact[]): PatternFinding {
  return { category, status: 'unknown', subject, observedFacts: facts, suspectedPattern: null, unknownBecause: why, confidence: 'none' };
}

// ── (a) preselected optional add-on ──────────────────────────────────────────────────────────
/** The compiler's add-on id for a checkbox control (compile.ts: ctl_ → addon_, sanitised, ≤40, `_x` on collision). */
function addOnFor(ctl: ControlObs, offer: Offer): OfferAddOn | null {
  const base = ctl.controlId.replace(/^ctl_/, 'addon_').replace(/[^a-z0-9_]/g, '_').slice(0, 40);
  const hits = offer.addOns.filter((a) => a.id === base || (a.id.startsWith(base) && /^(?:_x)+$/.test(a.id.slice(base.length))));
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

function labelText(c: CaptureResult, ctl: ControlObs): { snippet: Snippet; norm: string } | null {
  const s = c.snippets.find((x) => x.evidenceId === ctl.labelEvidenceId);
  return s ? { snippet: s, norm: normalizeText(s.text) } : null;
}

function detectPreselected(input: ScanInput): PatternFinding[] {
  const { capture, offer, firstCapture } = input;
  const first = firstCapture && firstCapture.sanitizedUrl === capture.sanitizedUrl && firstCapture.capturedAt <= capture.capturedAt ? firstCapture : null;
  const out: PatternFinding[] = [];
  for (const ctl of capture.controls) {
    if (ctl.kind !== 'checkbox' || (ctl.state !== 'checked' && ctl.state !== 'unchecked')) continue;
    const label = labelText(capture, ctl);
    if (!label || label.snippet.visibility !== 'visible') continue; // a hidden label never grounds anything
    const addOn = addOnFor(ctl, offer);
    if (!addOn) continue;
    const subject = { kind: 'add_on' as const, id: addOn.id, label: addOn.label };
    const opt = addOn.optional;
    if (opt.kind === 'not_applicable' || opt.kind === 'unknown') continue; // no optional wording: nothing to say
    if ((opt.kind === 'observed' || opt.kind === 'derived') && opt.value !== true) continue; // stated as required

    const labelQuote = quoteOf(label.snippet, label.norm, 'add_on_label');
    const optQuotes: ObservedQuote[] = [];
    if (opt.kind === 'observed' || opt.kind === 'derived') {
      for (const r of opt.refs) {
        const s = capture.snippets.find((x) => x.evidenceId === r.evidenceId);
        if (!s || s.visibility !== 'visible') continue;
        const q = quoteOf(s, r.quote, 'optional_wording');
        if (q) optQuotes.push(q);
      }
    }
    const quotes = [...(labelQuote ? [labelQuote] : []), ...optQuotes];

    // First observation of the same control, with the same label text.
    const firstCtl = first?.controls.find((c) => c.controlId === ctl.controlId && c.kind === 'checkbox') ?? null;
    const firstLabel = first && firstCtl ? labelText(first, firstCtl) : null;
    const firstOk = firstCtl !== null && firstLabel !== null && firstLabel.snippet.visibility === 'visible' && firstLabel.norm === label.norm
      && (firstCtl.state === 'checked' || firstCtl.state === 'unchecked');
    const control: ObservedFact = {
      kind: 'control_state', controlId: ctl.controlId,
      firstState: firstOk && firstCtl ? (firstCtl.state as 'checked' | 'unchecked') : null,
      firstObservedAt: firstOk && first ? first.capturedAt : null,
      currentState: ctl.state, currentObservedAt: capture.capturedAt,
    };

    if (opt.kind !== 'observed' && opt.kind !== 'derived') {
      // conflict / alternatives about being optional: only worth saying when the box is or was ticked.
      if (ctl.state === 'checked' || firstCtl?.state === 'checked') out.push(unknown('preselected_optional_addon', subject, 'optional_wording_unclear', [...quotes, control]));
      continue;
    }
    if (optQuotes.length === 0) continue; // the optional wording must be quotable from a visible snippet
    if (!first) {
      if (ctl.state === 'checked') out.push(unknown('preselected_optional_addon', subject, 'initial_state_not_observed', [...quotes, control]));
      continue;
    }
    if (!firstOk) {
      if (ctl.state === 'checked') out.push(unknown('preselected_optional_addon', subject, 'control_not_in_first_read', [...quotes, control]));
      continue;
    }
    if (firstCtl?.state !== 'checked') continue; // first seen unticked: the consumer ticked it later
    out.push({
      category: 'preselected_optional_addon', status: 'observed', subject, observedFacts: [...quotes, control],
      suspectedPattern: SUSPECTED_SENTENCES.preselected_optional_addon, unknownBecause: null, confidence: 'none',
    });
  }
  return out;
}

// ── (b) renewal not stated near the price ────────────────────────────────────────────────────
function detectRenewalNotNearPrice(input: ScanInput): PatternFinding[] {
  const { capture, offer } = input;
  const option = offer.options.find((o) => o.id === offer.selectedOptionId);
  if (!option) return [];
  const subject = { kind: 'option' as const, id: option.id, label: option.label };
  const controlLabels = new Set(capture.controls.map((c) => c.labelEvidenceId));
  const radios = capture.controls.filter((c) => c.kind === 'radio');
  const checkedRadios = radios.filter((r) => r.state === 'checked');
  const radioNames = radios.map((r) => ({ r, name: lower(capture.snippets.find((s) => s.evidenceId === r.labelEvidenceId)?.text ?? '') }))
    .filter((x) => x.name.length >= 3 && x.name.length <= 40);
  const selected = checkedRadios.length === 1 ? checkedRadios[0] ?? null : null;
  const names = (t: string, which: 'selected' | 'other'): boolean => radioNames.some((x) => (which === 'selected' ? x.r === selected : x.r !== selected) && nameRe(x.name).test(t));
  /** Page-level text that names another plan and not the selected one is about that other plan only. */
  const aboutOtherPlanOnly = (t: string): boolean => radios.length > 1 && selected !== null && names(t, 'other') && !names(t, 'selected');

  // Renewal wording in the fine print: page-level (not a control's label or option group) terms/notice/other text.
  const fine = capture.snippets.filter((s) => (s.role === 'terms' || s.role === 'notice' || s.role === 'other')
    && !controlLabels.has(s.evidenceId) && (s.controlId === undefined || (selected !== null && s.controlId === selected.controlId)));
  const renewalQuotes: ObservedQuote[] = [];
  for (const s of fine) {
    if (s.visibility !== 'visible') continue; // suspicious text is never a premise
    for (const sent of sentences(normalizeText(s.text))) {
      const t = sent.text.toLowerCase();
      if (!RENEWAL_RE.test(t) || NEG_RENEWAL_RE.test(t) || OPT_IN_RE.test(t)) continue;
      if (s.controlId === undefined && aboutOtherPlanOnly(t)) continue;
      const q = quoteOf(s, sent.text.replace(/[.!?]$/, ''), 'renewal_terms');
      if (q && !renewalQuotes.some((r) => r.evidenceId === q.evidenceId && r.quote === q.quote)) renewalQuotes.push(q);
    }
  }
  if (renewalQuotes.length === 0) return []; // no renewal stated in the fine print: nothing to say
  const firstRenewal = renewalQuotes.slice(0, 2);

  if (radios.length > 0 && !selected) return [unknown('renewal_not_near_price', subject, 'selected_plan_not_observed', firstRenewal)];

  // Presentation evidence: the selected plan's price/total lines (its option group, or page-level lines not naming another plan).
  const near = capture.snippets.filter((s) => (s.role === 'price' || s.role === 'total') && !controlLabels.has(s.evidenceId)
    && (s.controlId === undefined ? !aboutOtherPlanOnly(lower(s.text)) : selected !== null && s.controlId === selected.controlId));
  const nearVisible = near.filter((s) => s.visibility === 'visible');
  if (nearVisible.length === 0) return [unknown('renewal_not_near_price', subject, 'price_not_found', firstRenewal)];
  if (nearVisible.some((s) => mentionsRecurrence(s.text) && !negatesRecurrence(s.text))) return []; // stated next to the price
  const priceQuotes = nearVisible.map((s) => quoteOf(s, normalizeText(s.text), 'price_near')).filter((q): q is ObservedQuote => q !== null);
  const facts = [...firstRenewal, ...priceQuotes];
  if (nearVisible.some((s) => negatesRecurrence(s.text))) return [unknown('renewal_not_near_price', subject, 'price_wording_conflicts', facts)];
  // Checked before the schedule: hidden text next to the price now also makes the schedule unknown (ADR-0010).
  if (near.some((s) => s.visibility !== 'visible' && mentionsRecurrence(s.text))) return [unknown('renewal_not_near_price', subject, 'hidden_text_near_price', facts)];
  // ADR-0010 v3.2: an incomplete capture now also makes the schedule unknown, so check it first (more specific).
  if (coverageIncomplete(capture)) return [unknown('renewal_not_near_price', subject, 'capture_incomplete', facts)];
  if (option.recurring.kind !== 'observed' && option.recurring.kind !== 'derived') {
    return [unknown('renewal_not_near_price', subject, 'renewal_not_determined', firstRenewal)];
  }
  if (priceQuotes.length === 0) return [unknown('renewal_not_near_price', subject, 'price_not_found', firstRenewal)];
  return [{
    category: 'renewal_not_near_price', status: 'observed', subject, observedFacts: facts,
    suspectedPattern: SUSPECTED_SENTENCES.renewal_not_near_price, unknownBecause: null, confidence: 'none',
  }];
}

// ── (c) resetting countdown (E) ──────────────────────────────────────────────────────────────
/**
 * CLOSED RULE (lead decision, review round 3). A reading can support an OBSERVED reset only when:
 *  1. a cue from this finite list sits directly before the time token;
 *  2. the token is mm:ss, hh:mm:ss or an explicit-unit shape ('N h M min', 'N min N s');
 *  3. nothing alphabetic or numeric follows the token before the end of its clause (a date or a
 *     '+1' day offset after the time points to a clock time);
 *  4. 'reserved for' / 'held for' never qualify: they introduce booking times and service durations
 *     ('Table reserved for 19:45', 'Parking reserved for 1 h 0 min') as often as cart timers, so a
 *     time after them is at most 'ambiguous' (integrator decision after review round 3).
 * Any other time next to a countdown-like cue (a 'left'/'remaining' after it, a label in front, a
 * word after it, a booking-like time) is at most 'unknown' (countdown_or_clock_time_ambiguous),
 * never observed. This deliberately drops real timers worded otherwise ('Flash sale 07:12 left'):
 * recall is traded for no false 'observed' (recorded in STATUS F29).
 */
const PRE_CUE_RE = /(?:^|[^a-z])(?:offer ends in|sale ends in|deal ends in|ends in|expires in|time left:|reserved for|held for)\s*$/;
const BOOKING_CUE_RE = /(?:^|[^a-z])(?:reserved for|held for)\s*$/;
/** Countdown-LIKE wording that never qualifies on its own: a time with 'left'/'remaining' right after it. */
const POST_CUE_RE = /^\s*(?:left|remaining)\b/;
/** Rule 3: no letter or digit after the token before the clause ends. */
const CLEAN_SUFFIX_RE = /^[^\p{L}\p{N}.!?;|]*(?:[.!?;|]|$)/u;
/** One time token: mm:ss / hh:mm(:ss) (same shape required across reads), or "N h M min" / "N min M sec" words. */
const TIME_TOKEN_RE = /(?<![\d:])(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?![\d:])|(?<!\d)(\d{1,3}) ?(?:h|hrs?|hours?) ?(\d{1,2}) ?(?:m|mins?|minutes?)\b|(?<!\d)(\d{1,3}) ?(?:m|mins?|minutes?) ?(\d{1,2}) ?(?:s|secs?|seconds?)\b/g;
const CLOCK_SUFFIX_RE = /^\s*(?:a\.?m\.?|p\.?m\.?|utc|gmt)(?![a-z])/i;

/**
 * kind 'countdown': meets the closed rule. kind 'ambiguous': countdown-like but may be a clock time.
 * value: remaining seconds as shown; minValue: the least it can mean (minute-only shapes round).
 */
type CountdownReading = { kind: 'countdown' | 'ambiguous'; snippet: Snippet; norm: string; token: string; shape: string; value: number; minValue: number; label: string };

/** The snippet's single countdown-like reading, or null (no adjacent cue, none or several time tokens, an am/pm clock time). */
function countdownIn(s: Snippet): CountdownReading | null {
  if (s.visibility !== 'visible' || s.role === 'control_label' || s.role === 'policy_link') return null;
  const norm = normalizeText(s.text);
  const low = norm.toLowerCase();
  const hits = [...norm.matchAll(TIME_TOKEN_RE)];
  if (hits.length !== 1) return null;
  const m = hits[0];
  if (!m) return null;
  const idx = m.index;
  const before = low.slice(0, idx);
  const after = low.slice(idx + m[0].length);
  if (CLOCK_SUFFIX_RE.test(after)) return null; // "ends at 10:30 pm" is a clock time
  const pre = PRE_CUE_RE.test(before);
  if (!pre && !POST_CUE_RE.test(after)) return null; // no countdown-like wording next to the time
  const n = (x: string | undefined): number => (x === undefined ? 0 : Number(x));
  let shape: string; let value: number;
  // value: remaining SECONDS. A two-part "09:58" is read as minutes:seconds, the smaller reading, so
  // the elapsed-time guard below errs towards 'unknown' (fail closed), never towards a finding.
  if (m[1] !== undefined) { shape = m[3] !== undefined ? 'c3' : 'c2'; value = m[3] !== undefined ? (n(m[1]) * 60 + n(m[2])) * 60 + n(m[3]) : n(m[1]) * 60 + n(m[2]); }
  else if (m[4] !== undefined) { shape = 'hm'; value = (n(m[4]) * 60 + n(m[5])) * 60; }
  else { shape = 'ms'; value = n(m[6]) * 60 + n(m[7]); }
  // Rule 4: a time after 'reserved/held for' may be a booking time or a booked duration: never a countdown.
  const booking = BOOKING_CUE_RE.test(before);
  const kind = pre && !booking && CLEAN_SUFFIX_RE.test(after) ? 'countdown' : 'ambiguous';
  // The wording around the time identifies the countdown across reads (time removed, lower-cased).
  const label = `${before}#${after}`.trim();
  // 'N h M min' shows whole minutes: the real remaining time can be up to 59 s less.
  const minValue = shape === 'hm' ? Math.max(0, value - 59) : value;
  return { kind, snippet: s, norm, token: m[0], shape, value, minValue, label };
}

const countdownsIn = (c: CaptureResult): CountdownReading[] => c.snippets.map(countdownIn).filter((x): x is CountdownReading => x !== null);

/**
 * Only an OBSERVED reset: the same countdown (same wording around the time, shown exactly once) read
 * on two user-initiated reads of the same page, with MORE time left on the later read. The clock
 * never CREATES a finding: elapsed time is used only to refuse one — if as much time passed between
 * the reads as the first countdown had left (its smallest reading), it may simply have ended and a
 * new one started, so the result is 'unknown' (countdown_may_have_elapsed). One read or a missing
 * first reading → 'unknown'; a countdown that went down → nothing to note.
 */
function detectResettingCountdown(input: ScanInput): PatternFinding[] {
  const { capture, firstCapture } = input;
  const current = countdownsIn(capture);
  if (current.length === 0) return [];
  const first = firstCapture && firstCapture.sanitizedUrl === capture.sanitizedUrl && firstCapture.revision !== capture.revision
    && firstCapture.capturedAt < capture.capturedAt ? firstCapture : null;
  const firstReadings = first ? countdownsIn(first) : [];
  const out: PatternFinding[] = [];
  for (const r of current) {
    if (current.filter((x) => x.label === r.label).length !== 1) continue; // two identical countdowns: can't pair them
    const subject = { kind: 'page_text' as const, id: r.snippet.evidenceId, label: r.norm.slice(0, 80) };
    const q = quoteOf(r.snippet, r.norm, 'countdown');
    const facts: ObservedFact[] = q ? [q] : [];
    // Outside the closed rule: at most 'unknown', never paired, never observed.
    if (r.kind === 'ambiguous') { out.push(unknown('resetting_countdown', subject, 'countdown_or_clock_time_ambiguous', facts)); continue; }
    if (!first) { out.push(unknown('resetting_countdown', subject, 'countdown_single_read', facts)); continue; }
    const before = firstReadings.filter((x) => x.kind === 'countdown' && x.label === r.label && x.shape === r.shape);
    const b = before.length === 1 ? before[0] : undefined;
    if (!b) { out.push(unknown('resetting_countdown', subject, 'countdown_not_in_first_read', facts)); continue; }
    if (r.value <= b.value || !q) continue; // went down (or stayed): what a real countdown does
    // A higher reading is a reset only if the first countdown cannot have run out between the two
    // reads (it may legitimately have ended and a new one started). Never a finding otherwise.
    const elapsedS = (Date.parse(capture.capturedAt) - Date.parse(first.capturedAt)) / 1000;
    if (!Number.isFinite(elapsedS) || elapsedS >= b.minValue) { out.push(unknown('resetting_countdown', subject, 'countdown_may_have_elapsed', facts)); continue; }
    out.push({
      category: 'resetting_countdown', status: 'observed', subject,
      observedFacts: [q, { kind: 'countdown_reading', firstTime: b.token, firstObservedAt: first.capturedAt, currentTime: r.token, currentObservedAt: capture.capturedAt }],
      suspectedPattern: SUSPECTED_SENTENCES.resetting_countdown, unknownBecause: null, confidence: 'none',
    });
  }
  return out;
}

// ── (d) guilt-worded decline (E) ─────────────────────────────────────────────────────────────
/**
 * A bounded list of guilt-worded ways to decline (the whole label, English). Each starts with a
 * decline and then casts declining as a bad choice. "No thanks" alone, "Skip" or "Not now" never match.
 */
const DECLINE_LEAD = String.raw`(?:(?:no,? thanks?|no thank you|no|nope|skip)[\s,.!—–-]+)?`;
const GUILT_PHRASES: readonly RegExp[] = [
  new RegExp(String.raw`^${DECLINE_LEAD}i (?:don't|dont|do not) (?:want|like|need) (?:to save money|to save|saving money|saving|savings|discounts?|deals?|free shipping|a discount|the discount)[\s.!?…→»>)(:\p{Extended_Pictographic}\uFE0F]*$`, 'u'),
  new RegExp(String.raw`^${DECLINE_LEAD}i(?:'d| would) rather (?:pay|keep paying) (?:full|more|the full)(?: price)?[\s.!?…→»>)(:\p{Extended_Pictographic}\uFE0F]*$`, 'u'),
  new RegExp(String.raw`^${DECLINE_LEAD}i (?:prefer|like) (?:paying|to pay) (?:full|more|the full)(?: price)?[\s.!?…→»>)(:\p{Extended_Pictographic}\uFE0F]*$`, 'u'),
  new RegExp(String.raw`^${DECLINE_LEAD}i(?:'m| am) (?:fine|happy|ok|okay) (?:paying|to pay|with paying) (?:full|more|the full)(?: price)?[\s.!?…→»>)(:\p{Extended_Pictographic}\uFE0F]*$`, 'u'),
  new RegExp(String.raw`^${DECLINE_LEAD}i (?:don't|dont|do not) care about (?:my health|my security|my safety|saving|savings|money)[\s.!?…→»>)(:\p{Extended_Pictographic}\uFE0F]*$`, 'u'),
  new RegExp(String.raw`^${DECLINE_LEAD}i(?:'ll| will) (?:risk it|take my chances|miss out)[\s.!?…→»>)(:\p{Extended_Pictographic}\uFE0F]*$`, 'u'),
];
const guiltWorded = (norm: string): boolean => {
  const t = norm.toLowerCase().replace(/[’‘]/g, "'");
  return GUILT_PHRASES.some((re) => re.test(t));
};

/**
 * A button whose own visible label is a guilt-worded decline (exact quote) → observed, with the fixed
 * neutral alternative. The same wording on text that is not a button label, or possibly hidden → unknown.
 */
function detectGuiltWordedDecline(input: ScanInput): PatternFinding[] {
  const out: PatternFinding[] = [];
  const seen = new Set<string>();
  for (const s of input.capture.snippets) {
    const norm = normalizeText(s.text);
    if (norm.length > 160 || !guiltWorded(norm)) continue;
    const key = `${s.role === 'button_label' ? 'b' : 't'}|${s.visibility}|${norm.toLowerCase()}`;
    if (seen.has(key)) continue; // one note per distinct wording
    seen.add(key);
    const subject = { kind: 'page_text' as const, id: s.evidenceId, label: norm.slice(0, 80) };
    if (s.visibility !== 'visible') { out.push(unknown('guilt_worded_decline', subject, 'decline_text_hidden', [])); continue; }
    const q = quoteOf(s, norm, 'decline_text');
    if (!q) continue;
    if (s.role !== 'button_label') { out.push(unknown('guilt_worded_decline', subject, 'decline_control_not_identified', [q])); continue; }
    out.push({
      category: 'guilt_worded_decline', status: 'observed', subject, observedFacts: [q],
      suspectedPattern: SUSPECTED_SENTENCES.guilt_worded_decline, unknownBecause: null, confidence: 'none', neutralAlternative: NEUTRAL_DECLINE,
    });
  }
  return out;
}

/**
 * The typed scan: 'not_checked' (never an empty "nothing to note") when the page's declared language
 * is not English — the wording tables are English-only — or when the offer was not compiled from this
 * capture (findings are bound to one page revision). Deterministic order: add-ons in control order,
 * the selected plan, countdowns, then decline buttons (document order).
 */
export function scanPage(input: ScanInput): ScanResult {
  if (input.offer.revision !== input.capture.revision) return { status: 'not_checked', reason: 'revision_mismatch', findings: [] };
  if (!isScannableLanguage(input.capture.language)) return { status: 'not_checked', reason: 'language_not_supported', findings: [] };
  return { status: 'checked', findings: [...detectPreselected(input), ...detectRenewalNotNearPrice(input), ...detectResettingCountdown(input), ...detectGuiltWordedDecline(input)] };
}

/**
 * The findings only ([] when not checked). TEST-INTERNAL: deliberately not exported from
 * @sd/extract — a UI must use scanPage, so that a page that was not checked is never shown as
 * "nothing to note" (ScanFindings accepts only the typed ScanResult).
 */
export function scanPatterns(input: ScanInput): PatternFinding[] {
  return scanPage(input).findings;
}
