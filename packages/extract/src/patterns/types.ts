/**
 * F29 Scan (H narrow scope): finding contract. A finding keeps what was OBSERVED (exact quotes with
 * evidence ids, control states) separate from the SUSPECTED presentation pattern (one neutral
 * sentence). There is no numeric score: `confidence` is always 'none' by contract (IMPLEMENTATION_PLAN
 * §5.1, REVIEW §4). Category ids are internal; on-screen copy lives in @sd/ui.
 */
import type { CaptureResult, Instant, Offer } from '@sd/domain';

/**
 * Detected categories: the two H categories plus two E categories (resetting countdown, guilt-worded
 * decline). Late mandatory fee and forced account are not detected here (see STATUS F29).
 */
export const PATTERN_CATEGORIES = ['preselected_optional_addon', 'renewal_not_near_price', 'resetting_countdown', 'guilt_worded_decline'] as const;
export type PatternCategory = (typeof PATTERN_CATEGORIES)[number];

/** Exact quote from one captured, visible snippet (normalized text; offsets into it). */
export type ObservedQuote = {
  kind: 'quote';
  evidenceId: string;
  quote: string;
  start: number;
  end: number;
  /** What the quote is cited for (UI maps this to plain words). */
  about: 'optional_wording' | 'renewal_terms' | 'price_near' | 'add_on_label' | 'countdown' | 'decline_text';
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

/**
 * Two readings of the same countdown (same wording around the time), one per user-initiated read.
 * Only the time token itself is kept (e.g. "04:12"), never a guess from the clock.
 */
export type ObservedCountdown = {
  kind: 'countdown_reading';
  firstTime: string;
  firstObservedAt: Instant;
  currentTime: string;
  currentObservedAt: Instant;
};

export type ObservedFact = ObservedQuote | ObservedControl | ObservedCountdown;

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
  /** A countdown was read only once: a reset can only be OBSERVED across two reads. */
  'countdown_single_read',
  /** The first read of this page did not show the same countdown (same wording) exactly once. */
  'countdown_not_in_first_read',
  /** The later reading is higher, but the first countdown could have run out between the two reads (a new one may have started). */
  'countdown_may_have_elapsed',
  /** Time wording that looks like a countdown but is outside the closed rule, so it may be a clock or booking time. */
  'countdown_or_clock_time_ambiguous',
  /** Guilt-worded decline text that may be hidden on the page; possibly hidden text is never relied on. */
  'decline_text_hidden',
  /** Guilt-worded decline text that is not the label of a button, so it is not known to be a way to decline. */
  'decline_control_not_identified',
] as const;
export type UnknownReason = (typeof UNKNOWN_REASONS)[number];

/** 'page_text': a countdown or a decline button, identified by the snippet's evidence id. */
export type PatternSubject = { kind: 'add_on' | 'option' | 'page_text'; id: string; label: string };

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
  /** guilt_worded_decline only: a fixed neutral wording for the same choice (never page text). */
  neutralAlternative?: string;
  /**
   * N2 (on-device model, optional): text the local model proposed for THIS rules finding, after
   * deterministic validation. 'explanation' adds words to an observed finding; 'suspected_model'
   * marks an unknown finding as suspected by the model only (status stays 'unknown'). Never creates
   * a finding and never changes status, facts or the rules sentence.
   */
  modelNote?: { kind: 'explanation' | 'suspected_model'; text: string; source: 'on_device'; promptVersion: string };
};

/** Why a page was not scanned at all (never shown as "nothing to note"). */
export const NOT_CHECKED_REASONS = ['language_not_supported', 'revision_mismatch'] as const;
export type NotCheckedReason = (typeof NOT_CHECKED_REASONS)[number];

/** The typed scan result: the detectors ran (findings may be empty), or the page was not checked. */
export type ScanResult =
  | { status: 'checked'; findings: PatternFinding[] }
  | { status: 'not_checked'; reason: NotCheckedReason; findings: [] };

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
