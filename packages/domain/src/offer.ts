/**
 * Offer model (H scope). Every field is a Fact so partial evidence is retained per field;
 * cancellation semantics are split into independently evidenced facts (REVIEW §3.1).
 */
import type { Fact } from './fact.js';
import type { Money, Rounding } from './money.js';
import type { Duration, Instant } from './time.js';
import type { EvidenceId, SourceScope } from './evidence.js';

/** When something happens: an absolute instant, or relative to the (plan-chosen) purchase time. */
export type TimeRef = { kind: 'absolute'; at: Instant } | { kind: 'after_purchase'; offset: Duration };

export type ChargeSeries = { amount: Money; count: number; period: Duration; first: TimeRef };
export type Recurrence = { amount: Money; period: Duration; first: TimeRef };
export type ExitFee =
  | { kind: 'fixed'; amount: Money }
  /** fee = num/den × (scheduled charges remaining in the minimum term after the current paid period) */
  | {
    kind: 'remaining_fraction'; num: number; den: number;
    /** Evidenced merchant rounding of the fee (optional, additive). Absent = not evidenced: the engine treats a non-integral fee as a range. */
    rounding?: Rounding;
  };

/**
 * F13 option-to-discount dependency (additive, optional). The option's stated amounts rest on a
 * discount whose condition is another choice in the same checkout.
 *  - `requires_add_on`: the stated amounts hold only when that add-on is part of the plan.
 * Any other condition is not representable here and must be recorded as `unknown`.
 */
export type DiscountDependency = { kind: 'requires_add_on'; addOnId: string };

export type OfferOption = {
  id: string;
  label: string;
  /** Units delivered/entitled within the commitment (e.g. boxes). */
  quantity: Fact<number>;
  dueNow: Fact<Money>;
  /** Mandatory follow-on charges (e.g. intro deliveries). not_applicable = none. */
  fixedCharges: Fact<ChargeSeries>;
  /** Open-ended recurrence after any fixed charges. not_applicable = evidenced no recurrence. */
  recurring: Fact<Recurrence>;
  /** Shipping/tax/other mandatory extras not in the stated price. not_applicable = evidenced included. */
  extraFees: Fact<Money>;
  /** Minimum term in recurrence periods (for exit fees). not_applicable = none. */
  minimumTermPeriods: Fact<number>;
  exitFee: Fact<ExitFee>;
  /**
   * F13 (optional, additive). Absent = no discount wording was associated with the option (legacy
   * offers). not_applicable = evidenced that the stated amounts carry no conditional discount.
   * observed/derived = the dependency above. unknown / conflict / alternatives = whether the stated
   * amounts depend on a discount is not established: the engine then treats the option's amounts as
   * unknown (never as the discounted price) and reports a coverage gap, so no plan with this option
   * is robust and no switch to it is recommended.
   */
  discountDependency?: Fact<DiscountDependency>;
};

export type OfferAddOn = {
  id: string;
  label: string;
  amount: Fact<Money>;
  appliesTo: 'due_now' | 'each_charge';
  /** Whether the add-on is optional. Unknown blocks recommending a change. */
  optional: Fact<boolean>;
  initiallySelected: boolean;
};

export type Cancellation = {
  /** Does cancellation take effect when requested, or when the merchant completes it? */
  effectiveOn: Fact<'request' | 'completion'>;
  /** Merchant processing delay bound, seconds. Range is [0, maxSec] with explicit closure. */
  processing: Fact<{ maxSec: string; maxClosed: boolean }>;
  /** Cancellation must be effective relative to this instant to avoid the next charge. */
  cutoff: Fact<TimeRef>;
  inclusivity: Fact<'before' | 'at_or_before'>;
  accessEnd: Fact<'on_request' | 'on_completion' | 'at_period_end'>;
};

export type Offer = {
  id: string;
  revision: string;
  scope: SourceScope;
  options: OfferOption[];
  addOns: OfferAddOn[];
  /** The option the page shows as selected at capture time. */
  selectedOptionId: string;
  /** True only if the captured page evidences that all options were inspected. */
  optionsComplete: boolean;
  cancellation: Cancellation;
  /** Extraction-level unsupported constructs (e.g. 'usage_tiers'): any entry blocks SUPPORTED. */
  unsupported: string[];
  evidenceIds: EvidenceId[];
};
