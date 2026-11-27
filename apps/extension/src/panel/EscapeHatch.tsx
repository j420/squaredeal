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
 *
 * Binding (review of 64c94f7): the result is bound to the capture's revision and site. A revision
 * notice for the read tab clears it; the add-to-record offer is refused when the read page's site
 * differs from the saved record's site, re-checked at click time.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { CaptureResult, Instant } from '@sd/domain';
import { classifyCancelStep, type CancelStepResult, type CancelStepUnknownReason, type KnownCancelStep } from '@sd/extract';
import { deriveStatus, type RecordStore } from '@sd/records';
import { TimeText } from '@sd/ui';
import { createCaptureOrchestrator, type CaptureOrchestrator } from '../capture/orchestrator.js';
import { capturePort, merchantKeyFor } from './adapters.js';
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
  hidden_text: 'Some text on this page may be hidden, so its cancellation wording is not used.',
  injected_text: 'This page has text addressed to software rather than to you, so none of it is used.',
  unusual_text: 'This page has unusual characters (for example letters from mixed alphabets), so its wording is not used.',
  other_plan: 'The wording may be about a different plan, account or person.',
  framed: 'The wording may be a preview, an example, a review or a past event rather than your cancellation now.',
  contradicted: 'Other wording on this page may qualify or contradict it (for example a condition, a later date or “still active”).',
  conflicting: 'The page has wording for more than one kind of screen.',
  no_cues: 'No wording Square Deal recognises from a cancellation screen.',
};

export const ASK_TEXT = 'I can’t tell — which screen is this?';
export const CHANGED_TEXT = 'The page changed after it was read, so this result was cleared. Read the screen again.';
const ANSWERS: readonly (KnownCancelStep | 'none')[] = ['account_page', 'retention_offer', 'confirm_request', 'request_received', 'effective_confirmation', 'none'];
const ANSWER_TEXT = (a: KnownCancelStep | 'none'): string => (a === 'none' ? 'None of these' : KIND_TEXT[a]);

type Done = { kind: 'done'; seq: number; result: CancelStepResult; readAt: Instant; revision: string; site: string };
type ReadState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'failed'; message: string } | { kind: 'changed' } | Done;

/** The panel's capture path for this card: a user-clicked read plus revision notices for the read tab. */
export type EscapeHatchReader = {
  read(): Promise<CaptureResult>;
  onRevisionChanged(cb: (revision: string) => void): () => void;
};

export type EscapeHatchProps = {
  reader: EscapeHatchReader;
  records: RecordStore;
  /** The receipt saved in this session, if any. Mount with `key={receiptId}`. */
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

/** Same known site on both sides; an unknown site on either side never matches. */
export const UNKNOWN_SITE = 'unknown-merchant';
export function sitesMatch(readSite: string, receiptSite: string): boolean {
  return readSite !== UNKNOWN_SITE && receiptSite !== UNKNOWN_SITE && readSite.length > 0 && readSite === receiptSite;
}

/** The saved record's site, as recorded at save time (offer scope merchant key = host). */
type ReceiptSite = { kind: 'loading' } | { kind: 'ok'; site: string } | { kind: 'failed' };

export function EscapeHatch({ reader, records, receiptId, clock }: EscapeHatchProps): ReactNode {
  const id = useId();
  const [st, setSt] = useState<ReadState>({ kind: 'idle' });
  const [choice, setChoice] = useState<KnownCancelStep | 'none' | null>(null);
  const [answer, setAnswer] = useState<KnownCancelStep | 'none' | null>(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [receiptSite, setReceiptSite] = useState<ReceiptSite>({ kind: 'loading' });
  const seq = useRef(0);
  const current = useRef<ReadState>(st);
  current.current = st;

  // A change of the read page clears the result (and with it any offer).
  useEffect(() => reader.onRevisionChanged((revision) => {
    const s = current.current;
    if (s.kind === 'done' && s.revision !== revision) { seq.current += 1; setSt({ kind: 'changed' }); setAdded(null); }
  }), [reader]);

  useEffect(() => {
    if (receiptId === null) return undefined;
    let live = true;
    records.loadReceipt(receiptId).then((l) => { if (live) setReceiptSite({ kind: 'ok', site: l.receipt.scope.merchantKey }); }, () => { if (live) setReceiptSite({ kind: 'failed' }); });
    return () => { live = false; };
  }, [records, receiptId]);

  const readScreen = (): void => {
    const mine = ++seq.current;
    setSt({ kind: 'busy' }); setChoice(null); setAnswer(null); setAdded(null);
    reader.read().then(
      (c) => { if (seq.current === mine) setSt({ kind: 'done', seq: mine, result: classifyCancelStep(c), readAt: clock(), revision: c.revision, site: merchantKeyFor(c) }); },
      (e: unknown) => { if (seq.current === mine) setSt({ kind: 'failed', message: e instanceof Error && e.name === 'PanelCaptureError' ? e.message : 'the page could not be read' }); },
    );
  };

  const done = st.kind === 'done' ? st : null;
  const offer = done ? offerFor(done.result, answer) : null;
  const sameSite = done !== null && receiptSite.kind === 'ok' && sitesMatch(done.site, receiptSite.site);

  const add = (kind: CancelReport, from: Done): void => {
    if (receiptId === null || adding) return;
    setAdding(true);
    void (async () => {
      try {
        const l = await records.loadReceipt(receiptId);
        // Re-check at click time: same site as the saved record, and the result is still current.
        if (!sitesMatch(from.site, l.receipt.scope.merchantKey) || seq.current !== from.seq) { setAdded('Nothing was added: the page or the record no longer matches this result. Read the screen again.'); return; }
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
        {st.kind === 'changed' ? <p>{CHANGED_TEXT}</p> : null}
      </div>

      {done ? (
        <section aria-labelledby={`${id}-h`}>
          <h3 className="sd-receipt__h" id={`${id}-h`}>What this screen appears to be</h3>
          <p className="sd-muted">Read <TimeText at={done.readAt} /> on {done.site}. From the page’s own wording only; it can be wrong.</p>
          {done.result.kind !== 'unknown' ? (
            <>
              <p><strong>{KIND_TEXT[done.result.kind]}</strong></p>
              <p className="sd-muted">The page said:</p>
              <ul className="sd-list">{done.result.cues.map((c) => <li key={`${c.ref.evidenceId}:${c.ref.start}`}><q>{c.ref.quote}</q></li>)}</ul>
              <p>{GUIDANCE[done.result.kind]}</p>
            </>
          ) : (
            <>
              <p><strong>{ASK_TEXT}</strong></p>
              <p className="sd-muted">{UNKNOWN_TEXT[done.result.reason]}</p>
              {done.result.cues.length > 0 ? (
                <>
                  <p className="sd-muted">Wording found (not used):</p>
                  <ul className="sd-list">{done.result.cues.map((c) => <li key={`${c.ref.evidenceId}:${c.ref.start}:${c.kind}`}><q>{c.ref.quote}</q></li>)}</ul>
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

          {offer && receiptId === null ? <p className="sd-muted">To keep this in a record, save a record of the purchase first.</p> : null}
          {offer && receiptId !== null && receiptSite.kind === 'ok' && !sameSite ? (
            <p className="sd-muted">{done.site === UNKNOWN_SITE || receiptSite.site === UNKNOWN_SITE
              ? 'The site of this screen or of your saved record is not known, so it can’t be added to that record.'
              : `This screen is on a different site (${done.site}) from your saved record (${receiptSite.site}), so it can’t be added to that record.`}</p>
          ) : null}
          {offer && receiptId !== null && receiptSite.kind === 'failed' ? <p className="sd-muted">The saved record could not be read, so nothing can be added to it.</p> : null}
          {offer && receiptId !== null && sameSite ? (
            <>
              <button type="button" className="sd-button" disabled={adding || added !== null} onClick={() => add(offer, done)}>{OFFER_TEXT[offer]}</button>
              <p className="sd-muted">Only added if you press it. It is recorded as your report, not as a confirmation from the merchant.</p>
            </>
          ) : null}
          {added ? <p role="status">{added}</p> : null}
        </section>
      ) : null}
    </div>
  );
}

let orchestrator: CaptureOrchestrator | null = null;
const readers = new WeakMap<object, EscapeHatchReader>();
/**
 * The panel's capture path for the Escape Hatch: the same content script and capture contract as
 * "Check this page", on the same tab target (side panel: the active tab; full tab: the tab the
 * user picked). Its own orchestrator, created on the first read (never at render), so a read here
 * never changes the checkout check's state. One reader per target (stable across renders).
 */
export function escapeHatchReader(target: { readonly mode: 'side_panel' | 'full_tab'; picked: number | null }): EscapeHatchReader {
  const known = readers.get(target);
  if (known) return known;
  const listeners = new Set<(revision: string) => void>();
  let wired = false;
  const reader: EscapeHatchReader = {
    read() {
      orchestrator ??= createCaptureOrchestrator((t, m) => chrome.tabs.sendMessage(t, m, { frameId: 0 }));
      const port = capturePort(orchestrator, async () => {
        if (target.mode === 'full_tab') return target.picked;
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        return tab?.id ?? null;
      });
      if (!wired) { wired = true; port.onRevisionChanged((r) => { for (const l of listeners) l(r); }); }
      return port.capture();
    },
    onRevisionChanged(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
  readers.set(target, reader);
  return reader;
}
