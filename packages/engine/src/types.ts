/** Engine-level types layered on the domain Decision contract. All JSON-serialisable (no BigInt). */
import type {
  Clarification, ConstraintId, Decision, Instant, Intent, Money, Offer, Plan, Verdict, WorldChoices, WorldResult,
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

/** Time tick for boundary ± tick candidates (seconds), versioned with the engine. */
export const TICK_SEC = 1n;

export type EngineInput = {
  offer: Offer;
  intent: Intent;
  now: Instant;
  /** 0 plans → verify the as-selected baseline; 1 → verify that plan; ≥2 → plan query over them. */
  plans?: Plan[];
  /** IANA zone for calendar arithmetic. The domain SourceScope carries no zone yet; default 'UTC'. */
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

export type UncertaintyOutcome = { total: Money | null; worldIds: string[]; processingSec: string[] };
export type UncertaintyGroup = {
  planId: string;
  cause: WorldChoices;
  interpretationEvidenced: boolean;
  outcomes: UncertaintyOutcome[];
  range: { min: Money; max: Money } | null;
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
  latestRobustRequestAt: { optionId: string; addOnIds: string[]; at: Instant | null; firstFailingAfter: Instant | null }[];
  message: string | null;
};

/** The domain Decision with richer worlds (EngineWorld extends WorldResult, so it stays assignable to Decision). */
export type EngineDecision = Omit<Decision, 'worlds'> & {
  worlds: EngineWorld[];
  breakpoints: Breakpoint[];
  nonMonotone: NonMonotone[];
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

export type ExpectationCheck = { constraintId: ConstraintId; status: 'consistent' | 'mismatch' | 'uncertain'; detail: string };

export class EngineInputError extends Error {
  constructor(readonly issues: string[]) { super(`invalid engine input: ${issues.join('; ')}`); this.name = 'EngineInputError'; }
}

export type { Intent, Offer, Plan };
