/**
 * The H flow: 1 Check page → 2 Crash test → 3 Fill the gap → 4 Keep a record. Pure composition:
 * the host passes engine outputs, the evidence registry, the actual inference source and callbacks.
 * No data leaves this component except through those callbacks.
 */
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Evidence, EvidenceRef, Instant, Intent, Offer } from '@sd/domain';
import type { EngineDecision, PromiseTest, TrueTotal as TrueTotalData } from '@sd/engine';
import type { FormatOptions } from '../format.js';
import type { LocalLaneInput, PackInput, PrivacyEvent } from '../provenance.js';
import { BeforeYouPay } from './BeforeYouPay.js';
import { Clarification } from './Clarification.js';
import { ConsentReplay } from './ConsentReplay.js';
import { replayBasis } from '../consent-replay.js';
import { CrashTestCard } from './CrashTestCard.js';
import { ExitPlan } from './ExitPlan.js';
import { FutureLab } from './FutureLab.js';
import { IntentForm, intentSummary, type IntentDraft } from './IntentForm.js';
import type { PackTestsInput } from './PackTests.js';
import { PlainLanguageView } from './PlainLanguageView.js';
import { PrivacyMeter } from './PrivacyMeter.js';
import { PromiseTests } from './PromiseTests.js';
import { ProvenanceStrip } from './ProvenanceStrip.js';
import { TrueTotal } from './TrueTotal.js';
import { FormatContext, Notice, StatePill } from './primitives.js';

export type CaptureStatus =
  | { kind: 'none' }
  | { kind: 'capturing' }
  | { kind: 'captured'; title: string; capturedAt: Instant }
  | { kind: 'changed'; title: string; capturedAt: Instant }
  /**
   * F19 (WP8b): the result is kept (F08 Evidence Hunter) but the page it was read from was left
   * after the check finished, so nothing watches it any more. Shown with a qualifier, never as current.
   */
  | { kind: 'unwatched'; title: string; capturedAt: Instant }
  | { kind: 'failed'; reason: string };

export type DecisionFlowProps = {
  capture: CaptureStatus;
  offer?: Offer | null | undefined;
  intent?: Intent | null | undefined;
  /** evaluate() for the as-selected plan (or the plan the user is trying in FutureLab). */
  decision?: EngineDecision | null | undefined;
  /** planExits() for the same offer and intent. */
  exitPlan?: EngineDecision | null | undefined;
  total?: TrueTotalData | null | undefined;
  registry?: ReadonlyMap<string, Evidence> | undefined;
  currentRevision?: string | null | undefined;
  local: LocalLaneInput | null | undefined;
  pack: PackInput;
  /** F01/F23: candidate tests a policy pack added (shown in the Crash test; never change the decision). */
  packTests?: PackTestsInput;
  privacyEvents: readonly PrivacyEvent[];
  /** F39 (WP2): user-initiated clear of the host's in-memory privacy log (absent: no button). */
  onClearPrivacy?: (() => void) | undefined;
  clock: () => Instant;
  format?: FormatOptions | undefined;
  /** FutureLab: current cancellation request time and its setter (host re-runs the engine). */
  cancelAt?: Instant | null | undefined;
  onCancelAtChange?: ((next: Instant | null) => void) | undefined;
  onCheckPage?: (() => void) | undefined;
  onShowOnPage?: ((ref: EvidenceRef) => void) | undefined;
  onAnswer?: ((field: string, value: unknown) => void) | undefined;
  onIntentConfirmed?: ((intent: Intent) => void) | undefined;
  /**
   * F11 per-purchase override: open the requirements form pre-filled (e.g. from the user's saved
   * requirements). Pre-filling never confirms: the user still reviews and confirms for this check,
   * which yields a new revision. A new `key` re-opens the form with the new values.
   */
  intentPrefill?: { key: string; draft: Partial<IntentDraft>; intentId: string; note: string; base?: { revision: number; intent: Intent } } | null | undefined;
  /** Replaces the form's "Nothing is saved in this version." note. */
  intentSaveNote?: string | undefined;
  onSaveRecord?: (() => void) | undefined;
  /**
   * F03: engine `testPromise` results for the page's "cancel anytime" wording ([] = none found).
   * Omitted / null = the host does not run promise tests and nothing is rendered.
   */
  promiseTests?: readonly PromiseTest[] | null | undefined;
  /** F14: offer the neutral consent replay (no preselection, read-only) in step 1, behind a disclosure. */
  consentReplay?: boolean | undefined;
  /**
   * The host's engine refused to check with the confirmed requirements (fail closed). The flow then
   * says so explicitly and shows no figures, statements or tests, even when there is no decision.
   */
  unavailable?: { reason: 'horizon_ended' | 'input_rejected' } | null | undefined;
};

/** Fixed copy for each reason the check could not run (never engine error text). */
export const UNAVAILABLE_COPY: Readonly<Record<'horizon_ended' | 'input_rejected', string>> = {
  horizon_ended: 'Couldn’t check: the period you asked to check has already ended. Change your requirements to a later “check charges up to” date. Nothing here is a result.',
  input_rejected: 'Couldn’t check this page with these requirements. Nothing here is a result.',
};

/** F19 (WP8b): fixed copy for a kept result whose page was left (never page text beyond the title). */
export const UNWATCHED_COPY = {
  capture: (title: string): string => `You left the page this was read from (${title}), so it is no longer being watched. Changes made there since are not seen. Check it again before relying on the result.`,
  result: 'Not being watched: this result is for the page as it was when it was read. It may have changed since.',
} as const;

function Step({ n, title, children, headingRef }: { n: number; title: string; children: ReactNode; headingRef?: RefObject<HTMLHeadingElement | null> }): ReactNode {
  const id = useId();
  return (
    <li className="sd-step">
      <section aria-labelledby={`${id}-t`}>
        {/* tabIndex -1 only where focus is moved here programmatically (after the requirements are confirmed). */}
        <h2 className="sd-step__title" id={`${id}-t`} ref={headingRef} tabIndex={headingRef ? -1 : undefined}><span className="sd-step__n" aria-hidden="true">{n}</span> {title}</h2>
        <div className="sd-step__body">{children}</div>
      </section>
    </li>
  );
}

function CaptureLine({ c }: { c: CaptureStatus }): ReactNode {
  switch (c.kind) {
    case 'none': return <p className="sd-muted">Nothing read yet. Square Deal only reads a page when you ask it to.</p>;
    case 'capturing': return <p className="sd-muted" role="status">Reading the visible page text on this device… On-device AI can take a few minutes on some computers; if it takes too long, the result comes from fixed rules only.</p>;
    case 'captured': return <p className="sd-muted">Read: {c.title}</p>;
    case 'changed': return <div role="status"><Notice tone="stale">The page changed since it was read ({c.title}). Check it again before relying on the result.</Notice></div>;
    case 'unwatched': return <div role="status"><Notice tone="stale">{UNWATCHED_COPY.capture(c.title)}</Notice></div>;
    case 'failed': return <div role="status"><Notice tone="warning">Couldn&rsquo;t read the page: {c.reason}</Notice></div>;
  }
}

export function DecisionFlow(p: DecisionFlowProps): ReactNode {
  const [editingIntent, setEditingIntent] = useState(false);
  const stale = p.capture.kind === 'changed' || p.decision?.state === 'STALE';
  const hostUnavailable = !stale && p.unavailable != null && p.intent != null;
  const unavailable = !stale && (p.decision?.state === 'UNAVAILABLE' || hostUnavailable);
  const inactive = stale || unavailable;
  // Every consumer gets the same overridden decision: nothing renders from a stale page's worlds.
  const decision = p.decision && stale ? { ...p.decision, state: 'STALE' as const } : p.decision;
  const offer = p.offer ?? undefined;
  const intent = p.intent ?? undefined;
  const shared = { registry: p.registry, currentRevision: p.currentRevision, onShowOnPage: p.onShowOnPage };
  const showIntentForm = !intent || editingIntent;
  const prefill = p.intentPrefill ?? null;
  // A new pre-fill (another key) re-opens the form with its values; the confirmed intent is unchanged until confirmed.
  const prefillKey = prefill?.key ?? null;
  useEffect(() => { if (prefillKey !== null) setEditingIntent(true); }, [prefillKey]);
  // Confirming the requirements replaces the form (and its focused "Confirm" button) with a summary:
  // move focus to the step-2 heading so keyboard and screen-reader users land on the result, not <body>.
  const resultHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const focusResultPending = useRef(false);
  useEffect(() => {
    if (!focusResultPending.current || showIntentForm) return;
    focusResultPending.current = false;
    resultHeadingRef.current?.focus();
  }, [showIntentForm, intent]);
  return (
    <FormatContext.Provider value={p.format ?? {}}>
      <div className="sd-root">
        <ol className="sd-flow">
          <Step n={1} title="Check page">
            {p.onCheckPage ? <button type="button" className="sd-button sd-button--primary" onClick={p.onCheckPage}>Check this page</button> : null}
            <CaptureLine c={p.capture} />
            <ProvenanceStrip local={p.local} pack={p.pack} />
            {showIntentForm ? (
              <>
                {prefill ? <p className="sd-muted" role="status">{prefill.note}</p> : null}
                <IntentForm key={prefillKey ?? 'manual'} clock={p.clock} focusOnMount={editingIntent} previousRevision={intent?.revision} saveNote={p.intentSaveNote}
                  {...(prefill ? { initial: prefill.draft, intentId: prefill.intentId, compareTo: prefill.base } : {})}
                  onConfirm={(i) => { focusResultPending.current = true; setEditingIntent(false); p.onIntentConfirmed?.(i); }} />
              </>
            ) : intent ? (
              <section className="sd-card" aria-label="Your requirements">
                <ul className="sd-list">{intentSummary(intent).map((s) => <li key={s}>{s}</li>)}</ul>
                <button type="button" className="sd-button sd-button--secondary" onClick={() => setEditingIntent(true)}>Change requirements</button>
              </section>
            ) : null}
            {p.total && !hostUnavailable ? <TrueTotal total={p.total} offer={offer} stale={stale} unavailable={unavailable} /> : null}
            {offer ? (
              <details className="sd-details">
                <summary>Plain-language view of the terms</summary>
                <PlainLanguageView offer={offer} optionId={p.total?.optionId} {...shared} />
              </details>
            ) : null}
            {p.consentReplay && offer ? (
              <details className="sd-details">
                <summary>Choose for yourself, with nothing preselected</summary>
                <ConsentReplay key={replayBasis(offer, p.registry)} offer={offer} total={hostUnavailable ? null : p.total} stale={stale} {...shared} />
              </details>
            ) : null}
          </Step>
          <Step n={2} title="Crash test" headingRef={resultHeadingRef}>
            {hostUnavailable && p.unavailable ? (
              <section className="sd-card sd-crash sd-crash--unavailable" aria-label="Crash test result" data-testid="crash-unavailable">
                <div role="status"><Notice tone="warning"><StatePill state="UNAVAILABLE" /> {UNAVAILABLE_COPY[p.unavailable.reason]}</Notice></div>
              </section>
            ) : decision ? (<>
              {p.capture.kind === 'unwatched' && !stale ? <div data-testid="result-unwatched"><Notice tone="stale">{UNWATCHED_COPY.result}</Notice></div> : null}
              <CrashTestCard decision={decision} offer={offer} intent={intent} exitPlan={inactive ? null : p.exitPlan} packTests={inactive ? null : p.packTests} {...shared} />
            </>) : <p className="sd-muted">Check a page and confirm what you want to see the crash test.</p>}
            {decision && !inactive && p.onCancelAtChange && intent && decision.worlds[0] ? (
              <FutureLab purchaseAt={decision.worlds[0].plan.purchaseAt} horizonEnd={intent.horizonEnd} value={p.cancelAt ?? null}
                onChange={p.onCancelAtChange} result={decision} offer={offer} intent={intent} total={p.total ?? undefined} registry={p.registry} />
            ) : null}
            {p.promiseTests && decision && !inactive ? <PromiseTests tests={p.promiseTests} offer={offer} {...shared} /> : null}
          </Step>
          <Step n={3} title="Fill the gap">
            {decision && !inactive ? <Clarification decision={decision} offer={offer} intent={intent} onAnswer={p.onAnswer} /> : null}
            {p.exitPlan && !inactive ? <ExitPlan decision={p.exitPlan} offer={offer} registry={p.registry} /> : null}
            {inactive ? <p className="sd-muted"><StatePill state={stale ? 'STALE' : 'UNAVAILABLE'} /> {stale ? 'Check the page again to see open questions and exit plans.' : 'Nothing can be filled in until the check can run.'}</p> : null}
            {!decision && !p.exitPlan && !inactive ? <p className="sd-muted">Nothing to fill in yet.</p> : null}
            {decision && !inactive && !decision.nextQuestion && !p.exitPlan ? <p className="sd-muted"><StatePill state={decision.state} /> No open questions for this check.</p> : null}
          </Step>
          <Step n={4} title="Keep a record">
            {offer && (p.total || unavailable) ? <BeforeYouPay total={unavailable ? null : p.total ?? null} offer={offer} decision={decision} exitPlan={inactive ? null : p.exitPlan} stale={stale} unavailable={unavailable} {...shared} /> : null}
            {p.onSaveRecord ? <button type="button" className="sd-button" onClick={p.onSaveRecord} disabled={!decision || inactive}>Save a record on this device</button> : null}
            <PrivacyMeter events={p.privacyEvents} onClear={p.onClearPrivacy} />
          </Step>
        </ol>
      </div>
    </FormatContext.Provider>
  );
}
