/**
 * @sd/ui — presentational components and pure view-models for Square Deal. No AI, no network, no
 * storage, no firebase. Styles live in `src/ui.css` (plain CSS, no runtime injection) and are
 * included by the host page.
 */
export * from './copy.js';
export * from './format.js';
export * from './view-model.js';
export * from './provenance.js';
export * from './material-refs.js';
export * from './consent-replay.js';
export { FormatContext, StatePill, TimeText } from './components/primitives.js';
export { EvidenceQuote, QuoteList, type EvidenceQuoteProps, type QuoteItem } from './components/EvidenceQuote.js';
export { CrashTestCard, type CrashTestCardProps } from './components/CrashTestCard.js';
export { PackTests, type PackTestsInput } from './components/PackTests.js';
export { TrueTotal } from './components/TrueTotal.js';
export { FutureLab, parseExactUtc, type FutureLabProps } from './components/FutureLab.js';
export { ExitPlan } from './components/ExitPlan.js';
export { Clarification, type ClarificationProps } from './components/Clarification.js';
export { ProvenanceStrip } from './components/ProvenanceStrip.js';
export { PrivacyMeter } from './components/PrivacyMeter.js';
export { IntentForm, INTENT_REGIONS, SUGGESTED_HORIZON_MONTHS, addCalendarMonthsUTC, draftFromIntent, intentChanges, intentSummary, revisionNumber, utcFromLocalInput, type IntentDraft, type IntentFormProps } from './components/IntentForm.js';
export { BeforeYouPay, type BeforeYouPayProps } from './components/BeforeYouPay.js';
export { PlainLanguageView, type PlainLanguageViewProps } from './components/PlainLanguageView.js';
export { DecisionFlow, type CaptureStatus, type DecisionFlowProps } from './components/DecisionFlow.js';
export { ScanFindings, type ScanFinding, type ScanFindingsProps, type ScanResultView } from './components/ScanFindings.js';
export { ReversibilityMap, reversibilityView, hasExitTerms, MAX_REVERSIBILITY_ROWS, type ReversibilityCell, type ReversibilityMapProps, type ReversibilityRow, type ReversibilityView } from './components/ReversibilityMap.js';
export { PromiseTests, type PromiseTestsProps } from './components/PromiseTests.js';
export { PROMISE_COPY, PROMISE_STATUS_COPY, PROMISE_CASE_TITLES, promiseTestView, promiseCaseView, type PromiseCaseView, type PromiseTestView } from './promise-view.js';
export { ConsentReplay, type ConsentReplayProps } from './components/ConsentReplay.js';
