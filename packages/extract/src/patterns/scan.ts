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
import type { ObservedFact, ObservedQuote, PatternFinding, ScanInput, UnknownReason } from './types.js';

/** Neutral sentences (evidence-first; no intent is attributed to the merchant). */
export const SUSPECTED_SENTENCES = {
  preselected_optional_addon: 'Optional add-on that was already ticked when the page was first read — you may not have chosen it.',
  renewal_not_near_price: 'Renews automatically — stated in the fine print, not next to the price.',
} as const;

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

/**
 * Run the H detectors. Returns [] when the offer was not compiled from this capture (revision
 * mismatch): findings are bound to one page revision. Deterministic order: add-ons in control
 * order, then the selected plan.
 */
export function scanPatterns(input: ScanInput): PatternFinding[] {
  if (input.offer.revision !== input.capture.revision) return [];
  return [...detectPreselected(input), ...detectRenewalNotNearPrice(input)];
}
