/** F29 Scan: pure pattern detectors over a capture + its compiled offer, and the N2 on-device proposal validator. */
export { scanPage, scanPatterns, isScannableLanguage, SUSPECTED_SENTENCES, NEUTRAL_DECLINE } from './scan.js';
export {
  N2_CLASSIFY_PROMPT, N2_MAX_INPUT_CHARS, N2_MAX_EXPLANATION_CHARS, N2OutputSchema, applyN2, buildN2Payload,
  type N2Applied, type N2FindingInput, type N2Output, type N2Payload, type N2Record, type N2RejectReason,
} from './n2.js';
export {
  PATTERN_CATEGORIES, UNKNOWN_REASONS, NOT_CHECKED_REASONS,
  type NotCheckedReason, type ObservedControl, type ObservedCountdown, type ObservedFact, type ObservedQuote, type PatternCategory, type PatternFinding, type PatternSubject, type ScanInput, type ScanResult, type UnknownReason,
} from './types.js';
