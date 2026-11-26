/**
 * F29 Scan (H narrow scope): finding contract. A finding keeps what was OBSERVED (exact quotes with
 * evidence ids, control states) separate from the SUSPECTED presentation pattern (one neutral
 * sentence). There is no numeric score: `confidence` is always 'none' by contract (IMPLEMENTATION_PLAN
 * §5.1, REVIEW §4). Category ids are internal; on-screen copy lives in @sd/ui.
 */
import type { CaptureResult, Instant, Offer } from '@sd/domain';

/** H categories (2 of the 6 F29 categories; the other four are E scope and not detected here). */
export const PATTERN_CATEGORIES = ['preselected_optional_addon', 'renewal_not_near_price'] as const;
export type PatternCategory = (typeof PATTERN_CATEGORIES)[number];

/** Exact quote from one captured, visible snippet (normalized text; offsets into it). */
export type ObservedQuote = {
  kind: 'quote';
  evidenceId: string;
  quote: string;
  start: number;
  end: number;
  /** What the quote is cited for (UI maps this to plain words). */
  about: 'optional_wording' | 'renewal_terms' | 'price_near' | 'add_on_label';
};

/** A checkbox state the panel observed (a DOM observation, not page text). */
export type ObservedControl = {
  kind: 'control_state';
  controlId: string;
  /** State at the first read of this page in this panel session; null when that read did not include the control. */
  firstState: 'checked' | 'unchecked' | null;
  firstObservedAt: Instant | null;
  currentState: 'checked' | 'unchecked';
  currentObservedAt: Instant;
};

export type ObservedFact = ObservedQuote | ObservedControl;

export const UNKNOWN_REASONS = [
  /** The panel has no earlier read of this page, so it cannot tell whether the box was ticked by the page. */
  'initial_state_not_observed',
  /** The first read of the page did not include this control (or its label differed). */
  'control_not_in_first_read',
  /** The add-on's wording about being optional conflicts or has more than one reading. */
  'optional_wording_unclear',
  /** The plan the page shows as selected could not be determined. */
  'selected_plan_not_observed',
  /** No visible price or total line for the selected plan was captured. */
  'price_not_found',
  /** Part of the page was not captured (truncated, frames or shadow roots skipped). */
  'capture_incomplete',
  /** The page's renewal wording did not produce a single renewal schedule for this plan. */
  'renewal_not_determined',
  /** A price line says the opposite (no subscription / does not renew) of the renewal wording. */
  'price_wording_conflicts',
  /** Text that may be hidden on the page mentions renewal next to the price; it is never relied on. */
  'hidden_text_near_price',
] as const;
export type UnknownReason = (typeof UNKNOWN_REASONS)[number];

export type PatternSubject = { kind: 'add_on' | 'option'; id: string; label: string };

export type PatternFinding = {
  category: PatternCategory;
  /** observed: the observed facts support the neutral sentence. unknown: evidence is incomplete; no pattern is suggested. */
  status: 'observed' | 'unknown';
  subject: PatternSubject;
  /** Quotes first, then control observations. Never empty for 'observed'. */
  observedFacts: ObservedFact[];
  /** Neutral, evidence-first sentence; null when status is 'unknown'. Never an accusation. */
  suspectedPattern: string | null;
  unknownBecause: UnknownReason | null;
  /** No numeric score is ever assigned (contract). */
  confidence: 'none';
};

export type ScanInput = {
  /** The capture the offer was compiled from. */
  capture: CaptureResult;
  offer: Offer;
  /**
   * The earliest capture of the same page (same sanitized URL) seen in this panel session, or null.
   * Pass the current capture itself when this is the first read.
   */
  firstCapture: CaptureResult | null;
};
