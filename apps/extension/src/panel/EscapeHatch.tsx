/**
 * F36 Escape Hatch (rules-only slice). On a cancellation screen the USER opened, a user-clicked
 * read of the visible text is classified by the pure @sd/extract classifyCancelStep and shown as
 * "what this screen appears to be", with the exact page wording it relied on and neutral guidance
 * on what to look for. N7 (on-device classification) is not used here.
 *
 * Never: a link, a URL, a step count, a button that acts on the page, or an automatic record.
 * Unknown → "I can't tell — which screen is this?"; the answer is kept as the user's own report.
 * A record event is added only on an explicit click, through the existing RecordStore, and only:
 *  - CANCEL_REQUEST_OBSERVED for a screen classified (or answered) as "request received";
 *  - CANCEL_EFFECTIVE_OBSERVED only for a screen whose own wording was classified as effective.
 * Both are user reports (source 'user_report'), never merchant confirmation.
 */
import { useId, useState, type ReactNode } from 'react';
import type { CaptureResult, Instant } from '@sd/domain';
import { classifyCancelStep, type CancelStepResult, type CancelStepUnknownReason, type KnownCancelStep } from '@sd/extract';
import { deriveStatus, type RecordStore } from '@sd/records';
import { TimeText } from '@sd/ui';
import { createCaptureOrchestrator, type CaptureOrchestrator } from '../capture/orchestrator.js';
import { capturePort } from './adapters.js';
import { PILL_TEXT, statusPills, userReportEvent, type UserReportKind } from './records-view.js';

export const KIND_TEXT: Readonly<Record<KnownCancelStep, string>> = {
  account_page: 'An account page with a way to start cancelling',
  retention_offer: 'An offer to keep your plan',
  confirm_request: 'A screen asking you to confirm that you want to cancel',
  request_received: 'A message that your cancellation request was received',
  effective_confirmation: 'A message that your cancellation has taken effect',
};

export const GUIDANCE: Readonly<Record<KnownCancelStep, string>> = {
  account_page: 'If you want to cancel, look on this page for the merchant’s own cancel option, and read each screen that follows before you choose anything.',
  retention_offer: 'Accepting an offer is not cancelling: your plan would keep running. If you still want to cancel, look for the option that continues cancelling, and check what accepting would change.',
  confirm_request: 'Nothing is cancelled until you confirm it yourself. After you confirm, look for wording that your request was received and, separately, for when the cancellation takes effect.',
  request_received: 'A received request is not the same as a cancellation that has taken effect. Look for a later message that says when it takes effect, and keep a copy of this screen.',
  effective_confirmation: 'This is what the page says; Square Deal can’t confirm it with the merchant. Keep a copy of this screen and watch for any later charges.',
};

export const UNKNOWN_TEXT: Readonly<Record<CancelStepUnknownReason, string>> = {
  incomplete_capture: 'Part of this page could not be read (for example an embedded frame), so it can’t be classified.',
  hidden_text: 'Some cancellation wording on this page may be hidden, so none of it is used.',
  injected_text: 'This page has text addressed to software rather than to you, so none of it is used.',
  other_plan: 'The wording may be about a different plan or account.',
  conflicting: 'The page has wording for more than one kind of screen.',
  no_cues: 'No wording Square Deal recognises from a cancellation screen.',
};

export const ASK_TEXT = 'I can’t tell — which screen is this?';
const ANSWERS: readonly (KnownCancelStep | 'none')[] = ['account_page', 'retention_offer', 'confirm_request', 'request_received', 'effective_confirmation', 'none'];
const ANSWER_TEXT = (a: KnownCancelStep | 'none'): string => (a === 'none' ? 'None of these' : KIND_TEXT[a]);

type ReadState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'failed'; message: string }
  | { kind: 'done'; result: CancelStepResult; readAt: Instant };

export type EscapeHatchProps = {
  /** User-clicked read of the current tab's visible text (the panel's capture path). */
  read: () => Promise<CaptureResult>;
  records: RecordStore;
  /** The receipt saved in this session, if any. */
  receiptId: string | null;
  clock: () => Instant;
};

/** Which user-report event (if any) this screen may offer — the only place that decides it. */
type CancelReport = Extract<UserReportKind, 'CANCEL_REQUEST_OBSERVED' | 'CANCEL_EFFECTIVE_OBSERVED'>;
export function offerFor(result: CancelStepResult, answer: KnownCancelStep | 'none' | null): CancelReport | null {
  if (result.kind === 'request_received') return 'CANCEL_REQUEST_OBSERVED';
  if (result.kind === 'effective_confirmation') return 'CANCEL_EFFECTIVE_OBSERVED';
  // The user's own answer can back a request report, never an effective one (no effective wording was found).
  if (result.kind === 'unknown' && answer === 'request_received') return 'CANCEL_REQUEST_OBSERVED';
  return null;
}
const OFFER_TEXT: Readonly<Record<CancelReport, string>> = {
  CANCEL_REQUEST_OBSERVED: 'Add to my record: I requested cancellation',
  CANCEL_EFFECTIVE_OBSERVED: 'Add to my record: I saw a cancellation confirmation',
};

export function EscapeHatch({ read, records, receiptId, clock }: EscapeHatchProps): ReactNode {
  const id = useId();
  const [st, setSt] = useState<ReadState>({ kind: 'idle' });
  const [choice, setChoice] = useState<KnownCancelStep | 'none' | null>(null);
  const [answer, setAnswer] = useState<KnownCancelStep | 'none' | null>(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);

  const readScreen = (): void => {
    setSt({ kind: 'busy' }); setChoice(null); setAnswer(null); setAdded(null);
    read().then(
      (c) => setSt({ kind: 'done', result: classifyCancelStep(c), readAt: clock() }),
      (e: unknown) => setSt({ kind: 'failed', message: e instanceof Error && e.name === 'PanelCaptureError' ? e.message : 'the page could not be read' }),
    );
  };

  const result = st.kind === 'done' ? st.result : null;
  const offer = result ? offerFor(result, answer) : null;

  const add = (kind: CancelReport): void => {
    if (receiptId === null || adding) return;
    setAdding(true);
    void (async () => {
      try {
        const l = await records.loadReceipt(receiptId);
        await records.appendEvent(userReportEvent(l.receipt, kind, { occurredAt: null, amount: null, now: clock() }));
        const after = await records.loadReceipt(receiptId);
        const pills = statusPills(deriveStatus(after.events, { receipt: after.receipt, mode: 'real' })).map((k) => PILL_TEXT[k]);
        setAdded(`Added to your record as your report. Your record now shows: ${pills.join('; ')}.`);
      } catch {
        setAdded('That report could not be added.');
      } finally { setAdding(false); }
    })();
  };

  return (
    <div className="sd-escape">
      <p className="sd-muted">Open the merchant’s cancellation screen yourself, then read it here. Square Deal reads the visible text on this device. It never presses anything on the page and never cancels for you.</p>
      <button type="button" className="sd-button" disabled={st.kind === 'busy'} onClick={readScreen}>Read this screen</button>
      <div role="status" aria-live="polite">
        {st.kind === 'busy' ? <p>Reading the page on this device…</p> : null}
        {st.kind === 'failed' ? <p>Couldn’t read the screen: {st.message}.</p> : null}
      </div>

      {st.kind === 'done' && result ? (
        <section aria-labelledby={`${id}-h`}>
          <h3 className="sd-receipt__h" id={`${id}-h`}>What this screen appears to be</h3>
          <p className="sd-muted">Read <TimeText at={st.readAt} />. From the page’s own wording only; it can be wrong, and the page may have changed since.</p>
          {result.kind !== 'unknown' ? (
            <>
              <p><strong>{KIND_TEXT[result.kind]}</strong></p>
              <p className="sd-muted">The page said:</p>
              <ul className="sd-list">{result.cues.map((c) => <li key={`${c.ref.evidenceId}:${c.ref.start}`}><q>{c.ref.quote}</q></li>)}</ul>
              <p>{GUIDANCE[result.kind]}</p>
            </>
          ) : (
            <>
              <p><strong>{ASK_TEXT}</strong></p>
              <p className="sd-muted">{UNKNOWN_TEXT[result.reason]}</p>
              {result.cues.length > 0 ? (
                <>
                  <p className="sd-muted">Wording found (not used):</p>
                  <ul className="sd-list">{result.cues.map((c) => <li key={`${c.ref.evidenceId}:${c.ref.start}:${c.kind}`}><q>{c.ref.quote}</q></li>)}</ul>
                </>
              ) : null}
              <fieldset className="sd-fieldset">
                <legend>Which screen is this?</legend>
                {ANSWERS.map((a) => (
                  <div className="sd-field" key={a}>
                    <input type="radio" id={`${id}-a-${a}`} name={`${id}-answer`} value={a} checked={choice === a} onChange={() => setChoice(a)} />
                    <label htmlFor={`${id}-a-${a}`}>{ANSWER_TEXT(a)}</label>
                  </div>
                ))}
                <button type="button" className="sd-button sd-button--secondary" disabled={choice === null} onClick={() => { setAnswer(choice); setAdded(null); }}>Use my answer</button>
              </fieldset>
              {answer !== null ? (
                <p role="status">Your answer: {ANSWER_TEXT(answer)}. This is your report; Square Deal did not check it.{answer !== 'none' ? ` ${GUIDANCE[answer]}` : ''}</p>
              ) : null}
            </>
          )}

          {offer ? (
            receiptId !== null ? (
              <>
                <button type="button" className="sd-button" disabled={adding || added !== null} onClick={() => add(offer)}>{OFFER_TEXT[offer]}</button>
                <p className="sd-muted">Only added if you press it. It is recorded as your report, not as a confirmation from the merchant.</p>
              </>
            ) : <p className="sd-muted">To keep this in a record, save a record of the purchase first.</p>
          ) : null}
          {added ? <p role="status">{added}</p> : null}
        </section>
      ) : null}
    </div>
  );
}

let orchestrator: CaptureOrchestrator | null = null;
/**
 * The panel's capture path for the Escape Hatch: the same content script and capture contract as
 * "Check this page", on the same tab target (side panel: the active tab; full tab: the tab the
 * user picked). Its own orchestrator, created on first use, so a read here never changes the
 * checkout check's state.
 */
export function escapeHatchReader(target: { readonly mode: 'side_panel' | 'full_tab'; picked: number | null }): () => Promise<CaptureResult> {
  return () => {
    orchestrator ??= createCaptureOrchestrator((t, m) => chrome.tabs.sendMessage(t, m, { frameId: 0 }));
    return capturePort(orchestrator, async () => {
      if (target.mode === 'full_tab') return target.picked;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      return tab?.id ?? null;
    }).capture();
  };
}
