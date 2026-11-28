/**
 * @sd/extract — pure, deterministic extraction pipeline (F21 local half, F25 compile).
 *
 *   capture ──rulesClaims──────────────┐
 *   capture ──buildN1Payload → N1 (Nano, via @sd/ai-local) → validateProposal ─┤
 *                                       mergeRulesAndModel → compileOffer → Offer + Evidence
 *
 * No IO, network, DOM, clock or randomness (eslint + dependency-cruiser `extract-pure`).
 */
export { rulesExtract, rulesClaims } from './rules.js';
export { validateProposal, type Rejection, type ValidationResult } from './validate.js';
export { compileOffer, type CompileContext, type CompileResult } from './compile.js';
export {
  mergeRulesAndModel, fromProposal, toProposal, isClaimSet,
  type ClaimSet, type Claim, type Claims, type OptionClaims, type AddOnClaims, type CancellationClaims, type Source,
} from './claims.js';
export { N1_EXTRACT_PROMPT, N1C_CANCEL_PROMPT, N1C_CancellationSchema, cancellationOnlyToProposal, type N1CCancellation, N1_MAX_INPUT_CHARS, buildN1Payload, type N1Control, type N1Payload, type N1Record, type PromptSpecShape } from './prompt.js';
export { DERIVERS, type FieldId, type Derived } from './derive.js';
export {
  scanPage, isScannableLanguage, SUSPECTED_SENTENCES, NEUTRAL_DECLINE, PATTERN_CATEGORIES, UNKNOWN_REASONS, NOT_CHECKED_REASONS,
  N2_CLASSIFY_PROMPT, N2_MAX_INPUT_CHARS, N2_MAX_EXPLANATION_CHARS, N2OutputSchema, applyN2, buildN2Payload,
  type N2Applied, type N2FindingInput, type N2Output, type N2Payload, type N2Record, type N2RejectReason,
  type NotCheckedReason, type ObservedControl, type ObservedCountdown, type ObservedFact, type ObservedQuote, type PatternCategory, type PatternFinding, type PatternSubject, type ScanInput, type ScanResult, type UnknownReason,
} from './patterns/index.js';
export { extractPromises, CANCEL_ANYTIME_PHRASES, PROMISE_NEUTRAL_WORDS, PROMISE_PHRASE_KINDS, type ExtractedPromise, type PromiseExtraction, type PromisePhraseKind, type PromiseSkip, type PromiseSkipReason } from './promises.js';
export {
  classifyCancelStep, CANCEL_STEP_KINDS, CANCEL_STEP_UNKNOWN_REASONS, MAX_CANCEL_STEP_CUES,
  type CancelStepCue, type CancelStepKind, type CancelStepRef, type CancelStepResult, type CancelStepUnknownReason, type KnownCancelStep,
} from './cancel-step.js';
export {
  compareProminence, prominencePair, relativeLuminance, trunc2, wcagContrast,
  type DistanceComponent, type ProminenceComparison, type ProminencePair, type ProminenceResult, type ProminenceSide, type ProminenceUnavailable, type SizeComponent, type Tri,
} from './prominence.js';
export {
  N7_CLASSIFY_PROMPT, N7_MAX_INPUT_CHARS, N7_MAX_CUES, N7ProposalSchema, buildN7Payload, n7Applicable, validateN7,
  type N7Payload, type N7Proposal, type N7Record, type N7RefusalReason, type N7Suggestion,
} from './cancel-step-n7.js';
