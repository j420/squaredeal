/**
 * Possibly-hidden text on the page (ADR-0010 v3, page-level fail-closed rule).
 *
 * Suspicious text is never a premise (checkCite). Dropping it must never make an outcome MORE
 * definite than the same text made visible. Rounds of adjacency rules (same block, document-order
 * neighbours, run sequence) all leaked: footnote marks, lead-in words, CSS reordering, link
 * duplicates. So the rule no longer asks WHERE the hidden text is.
 *
 * hidden = max(capture.coverage.hiddenWordedRuns ?? 0, the number of suspicious snippets present
 * that count, see `countsAsHiddenText`). Taking the max means a missing or forged coverage field can
 * never hide suspicious snippets that are actually in the capture.
 *
 * If hidden > 0, EVERY offer fact that is observed, derived, not_applicable or alternatives becomes
 * unknown, with HIDDEN_NEXT_TO_CITED_REASON. conflict and unknown stay as they are. The compiler
 * reports `hidden_text_next_to_cited_text` in `unsupported`, so no definite outcome is produced.
 * Pure; no DOM, IO or model.
 */
import { HIDDEN_NEXT_TO_CITED_REASON, UNREAD_CONTENT_REASON, countsAsHiddenText, type CaptureResult, type Fact, type Offer, type OfferAddOn, type OfferOption } from '@sd/domain';

export { HIDDEN_NEXT_TO_CITED_REASON, UNREAD_CONTENT_REASON };
export const HIDDEN_NEXT_TO_CITED = 'hidden_text_next_to_cited_text';
/** ADR-0010 v3.1: unsupported id when the page has a coverage gap (worded content the capture does not read). */
export const PAGE_TEXT_NOT_READ = 'page_text_not_read';

type HiddenInput = Pick<CaptureResult, 'snippets'> & {
  readonly coverage?: {
    readonly hiddenWordedRuns?: number | undefined; readonly unreadWordedContent?: number | undefined; readonly shadowRootsSkipped?: number | undefined;
    readonly truncated?: boolean | undefined; readonly crossOriginFrames?: number | undefined;
  };
};
const positive = (n: number | undefined): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);

/**
 * ADR-0010 v3.1/v3.2: coverage gaps, i.e. worded content the capture did not read (contenteditable, SVG,
 * MathML, foreignObject, object fallback, shadow roots, pseudo content, field values, placeholders,
 * button labels, alt), and known-incomplete captures (truncated, cross-origin frames).
 */
export function unreadContentCount(capture: HiddenInput): number {
  const c = capture.coverage;
  // v3.2: a known-incomplete capture is a gap too: the caps or an unread same-origin/srcdoc frame
  // (`truncated`), and cross-origin frames (never read).
  return Math.max(positive(c?.unreadWordedContent), positive(c?.shadowRootsSkipped), positive(c?.crossOriginFrames), c?.truncated === true ? 1 : 0);
}

/** Counted possibly-hidden text on the page: never less than what the capture itself carries. */
export function hiddenTextCount(capture: HiddenInput): number {
  const present = capture.snippets.filter((s) => s.visibility !== 'visible' && countsAsHiddenText(s.text)).length;
  return Math.max(positive(capture.coverage?.hiddenWordedRuns), present);
}

/** Visible snippets that cannot be relied on: all of them when the page holds counted hidden or unread text. */
export function shadowedEvidence(capture: HiddenInput): ReadonlySet<string> {
  if (hiddenTextCount(capture) === 0 && unreadContentCount(capture) === 0) return new Set();
  return new Set(capture.snippets.filter((s) => s.visibility === 'visible').map((s) => s.evidenceId));
}

/** One fact, downgraded to unknown when it is definite. */
export function degradeFact<T>(f: Fact<T>, missing: string, reason: string = HIDDEN_NEXT_TO_CITED_REASON): Fact<T> {
  switch (f.kind) {
    case 'observed': case 'derived': case 'not_applicable': case 'alternatives':
      return { kind: 'unknown', missing: missing.slice(0, 64), reason };
    case 'conflict': case 'unknown':
      return f; // already not definite; a conflict keeps its refs on both sides
  }
}

/** Every definite fact of the offer downgraded. `changed` = at least one fact was downgraded. */
export function degradeAllFacts(offer: Offer, reason: string = HIDDEN_NEXT_TO_CITED_REASON): { offer: Offer; changed: boolean } {
  let changed = false;
  const d = <T>(f: Fact<T>, missing: string): Fact<T> => { const g = degradeFact(f, missing, reason); if (g !== f) changed = true; return g; };
  const options: OfferOption[] = offer.options.map((o) => ({
    ...o,
    quantity: d(o.quantity, 'quantity'), dueNow: d(o.dueNow, 'dueNow'), fixedCharges: d(o.fixedCharges, 'fixedCharges'),
    recurring: d(o.recurring, 'recurring'), extraFees: d(o.extraFees, 'extraFees'),
    minimumTermPeriods: d(o.minimumTermPeriods, 'minimumTermPeriods'), exitFee: d(o.exitFee, 'exitFee'),
  }));
  const addOns: OfferAddOn[] = offer.addOns.map((a) => ({ ...a, amount: d(a.amount, `addon:${a.id}.amount`), optional: d(a.optional, `addon:${a.id}.optional`) }));
  const c = offer.cancellation;
  const cancellation = {
    effectiveOn: d(c.effectiveOn, 'cancellation.effectiveOn'), processing: d(c.processing, 'cancellation.processing'),
    cutoff: d(c.cutoff, 'cancellation.cutoff'), inclusivity: d(c.inclusivity, 'cancellation.inclusivity'), accessEnd: d(c.accessEnd, 'cancellation.accessEnd'),
  };
  const scope = offer.scope.zone ? { ...offer.scope, zone: d(offer.scope.zone, 'scope.zone') } : offer.scope;
  return { offer: { ...offer, options, addOns, cancellation, scope }, changed };
}
