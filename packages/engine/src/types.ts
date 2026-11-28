/** Engine-level types layered on the domain Decision contract. All JSON-serialisable (no BigInt). */
import type {
  Clarification, ConstraintId, Decision, EvidenceRef, Instant, Intent, Money, Offer, Plan, Verdict, WorldChoices, WorldResult,
} from '@sd/domain';

export type Limits = {
  /** REVIEW §3.10: 128 worlds per option (applied per evaluated plan of that option). */
  maxWorldsPerPlan: number;
  /** Deterministic work budget per decision (counted, reported in `steps`). */
  maxSteps: number;
  maxHorizonMonths: number;
  maxEventsPerWorld: number;
  maxCandidatePlans: number;
  maxToggleableAddOns: number;
};

export const DEFAULT_LIMITS: Limits = {
  maxWorldsPerPlan: 128,
  maxSteps: 200_000,
  maxHorizonMonths: 24,
  maxEventsPerWorld: 256,
  maxCandidatePlans: 64,
  maxToggleableAddOns: 2,
};

/**
 * Hard maxima (G1 review SEM-10): caller-supplied limits are clamped to these. The horizon and
 * world caps are the H caps of IMPLEMENTATION_PLAN §6.3 and cannot be raised.
 */
export const HARD_LIMITS: Limits = {
  maxWorldsPerPlan: 128,
  maxSteps: 1_000_000,
  maxHorizonMonths: 24,
  maxEventsPerWorld: 1024,
  maxCandidatePlans: 256,
  maxToggleableAddOns: 4,
};

/** H input caps (IMPLEMENTATION_PLAN §6.3): more options/add-ons are rejected as input errors. */
export const MAX_OPTIONS = 6;
export const MAX_ADD_ONS = 8;
/** Money cap (domain MINOR_RE): sums above it are reported as a `cap:money` gap, never thrown. */
export const MAX_MINOR = 10n ** 16n - 1n;

/** Time tick for boundary ± tick candidates (seconds), versioned with the engine. */
export const TICK_SEC = 1n;

export type EngineInput = {
  offer: Offer;
  intent: Intent;
  now: Instant;
  /** 0 plans → verify the as-selected baseline; 1 → verify that plan; ≥2 → plan query over them. */
  plans?: Plan[];
  /**
   * IANA zone used to *compute* calendar arithmetic when `offer.scope.zone` is not a determinate
   * fact (default 'UTC'). It is not evidence: calendar arithmetic in an unevidenced zone adds a
   * `missing_field scope.zone` gap. Must equal `offer.scope.zone` when that is determinate.
   */
  zone?: string;
  packVersions?: string[];
  limits?: Partial<Limits>;
  /** Caller-detected stale page/policy revision (F19). */
  stale?: boolean;
  /** Caller-detected permission/model/capability problem. */
  unavailable?: boolean;
  /** Rank clarification questions (re-runs the query per candidate answer). Default true. */
  clarify?: boolean;
};

export type PlanSearchInput = EngineInput & { /** Also consider other inspected options (F13). */ searchOptions?: boolean };

export type UncertainCharge = { id: string; at: Instant; amount: Money | null; label: string; dependsOn: string[] };

export type ExitFeeState =
  | { kind: 'none' }
  | { kind: 'known'; amount: Money; at: Instant | 'unknown'; inHorizon: boolean | 'unknown' }
  /** Fee known only up to the merchant's (unevidenced) rounding: floor..ceil (G1 review MT-2). */
  | { kind: 'range'; lo: Money; hi: Money; at: Instant | 'unknown'; inHorizon: boolean | 'unknown'; dependsOn: string[] }
  | { kind: 'unknown'; dependsOn: string[] };

export type EngineWorld = WorldResult & {
  planId: string;
  /** Sum of known cashflows in the horizon (single currency), a lower bound when total is null. */
  lowerBound: Money | null;
  /** Charges whose occurrence or amount is unknown in this world (for reconciliation reuse). */
  uncertainCharges: UncertainCharge[];
  /** Non-determinate fields (unknown/conflict/alternatives) consulted by this world, with kind. */
  openFields: { field: string; kind: 'unknown' | 'conflict' | 'alternatives' }[];
  exitFee: ExitFeeState;
};

export type Breakpoint = {
  planId: string;
  interpretation: WorldChoices;
  param: 'processingSec' | 'cancelRequestAt';
  constraintId: ConstraintId | 'robust';
  /** Seconds (processingSec) or an Instant (cancelRequestAt). */
  threshold: string;
  /** Instant corresponding to the threshold (effective time for processing delay). */
  at: Instant;
  /** closed: the flip happens at the threshold; open: one tick after it; unknown: UNK at the threshold. */
  side: 'closed' | 'open' | 'unknown';
  below: Verdict;
  above: Verdict;
};

export type NonMonotone = {
  planId: string;
  interpretation: WorldChoices;
  param: 'processingSec';
  constraintId: ConstraintId;
  sequence: { value: string; verdict: Verdict }[];
};

/**
 * F04 amount / quantity breakpoint: the value of the intent's budget (minor units of `currency`) or
 * quantity requirement (`n`, same operator) at which the plan's verdict for that constraint flips,
 * within one interpretation (worst verdict over that interpretation's processing-delay worlds).
 * Reported only when the verdict sequence over the probed values is monotone and the flip is exact
 * (adjacent values one unit apart). `threshold` is the smallest value with the `above` verdict.
 * Hypothetical values of the confirmed intent only: the intent itself is never changed.
 */
export type ValueBreakpoint = {
  planId: string;
  interpretation: WorldChoices;
  param: 'maxTotal' | 'quantity';
  constraintId: 'max_total' | 'quantity';
  threshold: string;
  /** maxTotal: the intent currency; quantity: null. */
  currency: Money['currency'] | null;
  below: Verdict;
  above: Verdict;
};

export type ValueNonMonotone = {
  planId: string;
  interpretation: WorldChoices;
  param: 'maxTotal' | 'quantity';
  constraintId: 'max_total' | 'quantity';
  sequence: { value: string; verdict: Verdict }[];
};

export type UncertaintyOutcome = { total: Money | null; worldIds: string[]; processingSec: string[] };
export type UncertaintyGroup = {
  planId: string;
  cause: WorldChoices;
  interpretationEvidenced: boolean;
  outcomes: UncertaintyOutcome[];
  range: { min: Money; max: Money } | null;
  /**
   * F05 source refs: the evidence refs of the wording-sourced interpretation alternatives this
   * group's cause selects (deduplicated, sorted by JSON key [evidenceId, quote, start, end]). Empty
   * when no chosen reading is wording-evidenced (hypothesis alternatives, even if they carry a
   * quote; the unlisted remainder; engine calendar readings).
   * Optional so callers constructing groups need not supply it; the engine always sets it.
   */
  refs?: EvidenceRef[];
  note: string;
};
export type Uncertainty = { groups: UncertaintyGroup[]; overallRange: { min: Money; max: Money } | null; note: string };

export type PlanCandidate = {
  planId: string;
  plan: Plan;
  edits: number;
  robust: boolean;
  worstTotal: Money | null;
  violated: ConstraintId[];
  unresolved: ConstraintId[];
  coverageComplete: boolean;
  worldIds: string[];
};

export type PlanSearch = {
  baseline: Plan;
  candidates: PlanCandidate[];
  recommended: Plan | null;
  /** Other robust plans tied with the recommendation on (edits, worst total) — F09. */
  ties: Plan[];
  /**
   * Latest robust request per (option, add-ons) among the evaluated candidates. `searchComplete`
   * is false when a candidate cap truncated the search (the value is then only a lower bound).
   * When `at` is the last second before the horizon end, the robust region reaches the horizon end.
   */
  latestRobustRequestAt: { optionId: string; addOnIds: string[]; at: Instant | null; firstFailingAfter: Instant | null; searchComplete: boolean }[];
  message: string | null;
};

/** The domain Decision with richer worlds (EngineWorld extends WorldResult, so it stays assignable to Decision). */
export type EngineDecision = Omit<Decision, 'worlds'> & {
  worlds: EngineWorld[];
  breakpoints: Breakpoint[];
  nonMonotone: NonMonotone[];
  /** F04 budget and quantity breakpoints (only for constraints the intent sets). */
  valueBreakpoints: ValueBreakpoint[];
  valueNonMonotone: ValueNonMonotone[];
  clarifications: Clarification[];
  uncertainty: Uncertainty | null;
  planSearch: PlanSearch | null;
  steps: number;
  assumptions: string[];
};

export type TrueTotalComponent = {
  field: string;
  label: string;
  amount: Money | null;
  occurrences: number;
  mandatory: boolean | 'unknown';
  inDueNow: boolean;
  inMinimum: boolean;
};

export type TrueTotal = {
  optionId: string;
  currency: Money['currency'] | null;
  currencyMismatch: boolean;
  dueNow: Money | null;
  minimumCommitted: Money | null;
  projectedToHorizon: Money | null;
  projectedRange: { min: Money; max: Money } | null;
  components: TrueTotalComponent[];
  unknowns: string[];
  horizon: { from: Instant; to: Instant; label: string };
  assumptions: string[];
};

/**
 * F15: `refs` are the exact evidence refs behind this row (F25), collected deterministically from
 * the worlds that decide it: a mismatch cites its definite witness worlds, a consistent row every
 * relevant world, an uncertain row only the worlds where the expectation is not met or unknown —
 * and none when the uncertainty comes from coverage alone. Canonical order, deduplicated.
 */
export type ExpectationCheck = { constraintId: ConstraintId; status: 'consistent' | 'mismatch' | 'uncertain'; detail: string; refs: EvidenceRef[] };

export class EngineInputError extends Error {
  constructor(readonly issues: string[]) { super(`invalid engine input: ${issues.join('; ')}`); this.name = 'EngineInputError'; }
}

export type { Intent, Offer, Plan };
