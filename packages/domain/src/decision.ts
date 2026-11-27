/** Engine result types (REVIEW §3.7–3.12). Produced only by the pure engine, never by a model. */
import type { Money } from './money.js';
import type { Instant } from './time.js';
import type { EvidenceRef } from './evidence.js';

export type DecisionState = 'SUPPORTED_IN_MODEL' | 'VIOLATION_FOUND' | 'NO_SUPPORTED_PLAN' | 'UNRESOLVED' | 'STALE' | 'UNAVAILABLE';
export type Verdict = 'SAT' | 'VIOL' | 'UNK';
export const CONSTRAINT_IDS = ['currency', 'max_total', 'recurrence', 'quantity', 'access', 'max_exit_fee'] as const;
export type ConstraintId = (typeof CONSTRAINT_IDS)[number];

/** A consumer-controllable plan: which option/add-ons, when to buy, when (if) to request cancellation. */
export type Plan = { optionId: string; addOnIds: string[]; purchaseAt: Instant; cancelRequestAt: Instant | null };

export type CashFlow = {
  id: string;
  at: Instant;
  amount: Money;
  kind: 'charge' | 'fee' | 'refund';
  label: string;
  refs: EvidenceRef[];
  certainty: 'modeled';
};

/** `field` (optional, structured): the epistemic field an interpretation/conflict step is about — never parse `detail`. */
export type TraceStep = { step: string; detail: string; refs?: EvidenceRef[]; field?: string };

/** Choice made for one epistemic field in a world: an alternative id, or the environment value. */
export type WorldChoices = Readonly<Record<string, string>>;

export type ConstraintResult = { verdict: Verdict; reason: string; /** unknown fields that could change this verdict */ dependsOnUnknown: string[] };

export type WorldResult = {
  worldId: string;
  plan: Plan;
  /** Interpretation choices for ambiguous wording / hypotheses (field → altId). */
  interpretation: WorldChoices;
  /** True iff every interpretation choice is wording-sourced or the field was determinate. */
  interpretationEvidenced: boolean;
  /** Environment value (merchant-controlled processing delay), seconds, or null when not applicable. */
  processingSec: string | null;
  cashflows: CashFlow[];
  /** Total within horizon, or null when some component is unknown (never zero-filled). */
  total: Money | null;
  totalUnknowns: string[];
  accessUntil: Instant | 'unknown' | 'not_applicable';
  cancellationEffectiveAt: Instant | 'unknown' | null;
  constraints: Record<ConstraintId, ConstraintResult>;
  trace: TraceStep[];
};

export type Witness = {
  worldId: string;
  constraintId: ConstraintId;
  /** Definite: rests only on observed/derived facts and evidenced wording; no mitigating unknowns. */
  definite: boolean;
  conditions: string[];
  /** Lexicographic minimality metric against the as-observed baseline (REVIEW §3.8). */
  metric: { edits: number; deltaSec: string; worldId: string };
};

export type CoverageGap =
  | { kind: 'missing_field'; field: string }
  | { kind: 'non_exhaustive'; field: string }
  | { kind: 'conflict'; field: string }
  | { kind: 'cap'; factor: string; limit: number; actual: number }
  | { kind: 'options_incomplete' }
  | { kind: 'unsupported'; id: string };

export type Coverage = { complete: boolean; gaps: CoverageGap[] };

export type Clarification = { field: string; question: string; keys: { gating: boolean; decisiveAnswers: number; spreadMinor: string | null; worldsResolved: number } };

export type Decision = {
  state: DecisionState;
  query: 'verify' | 'plan';
  worlds: WorldResult[];
  witnesses: Witness[];
  coverage: Coverage;
  missing: string[];
  nextQuestion: Clarification | null;
  offerRevision: string;
  intentRevision: string;
  packVersions: string[];
  engineVersion: string;
  computedAt: Instant;
};
