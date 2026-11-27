/**
 * F36 Escape Hatch (rules-only slice). On a cancellation screen the USER opened, a user-clicked
 * read of the visible text is classified by the pure @sd/extract classifyCancelStep and shown as
 * "what this screen appears to be", with the exact page wording it relied on and neutral guidance
 * on what to look for. N7 (on-device classification) only assists as a labelled suggestion; see below.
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
 *
 * Observed steps vs the full path: the screens the user has read in this panel session are listed
 * in read order ("Screens you have read so far"), in memory only (gone when the panel closes;
 * nothing is stored or sent), with no numbering and a fixed sentence that Square Deal only knows
 * the screens read — it never knows or implies how many remain. A read on a different site starts
 * a new list.
 *
 * Unknown screen: when a record was saved for the SAME site, the checkout page's own cancellation
 * wording saved with that record is shown verbatim ("What the checkout page said about cancelling")
 * — quotes only (no link, no URL made clickable, no paraphrase), and only quotes that re-validate
 * exactly against the evidence saved with the record, from the same page revision the record was
 * saved from, on visible text. Anything else (another site, unknown site, failed load) shows nothing.
 *
 * N7 assist (optional `localClassify`, the panel's GuardedLocalModel port: ONLY_ON_DEVICE, guarded,
 * metered without content): run only when the rules found no cue at all; its answer is checked by
 * @sd/extract validateN7 and, if every cue is an exact visible whole sentence, shown as a labelled
 * SUGGESTION. The screen stays "I can't tell"; only the user's own answer can back a record event,
 * and an "effective" answer from the model is never accepted.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { checkRef, normalizeText, type CaptureResult, type Evidence, type Fact, type InferenceOutcome, type Instant } from '@sd/domain';
import {
  buildN7Payload, classifyCancelStep, n7Applicable, validateN7,
  type CancelStepResult, type CancelStepUnknownReason, type KnownCancelStep, type N7Suggestion,
} from '@sd/extract';
import { deriveStatus, type LoadedReceipt, type RecordStore } from '@sd/records';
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
export const SEEN_HEADING = 'Screens you have read so far';
export const SEEN_NOTE = 'Square Deal only knows the screens you have read; it doesn’t know how many more there are.';
export const CHECKOUT_SAID_HEADING = 'What the checkout page said about cancelling';
export const CHECKOUT_DISAGREED = 'The saved checkout wording disagreed with itself about cancelling, so Square Deal doesn’t say which applies:';
export const N7_HEADING = 'Suggestion from the on-device model (not checked by Square Deal’s rules)';
export const N7_UNAVAILABLE = 'The on-device model was not used for this screen (not available on this device, or its answer could not be checked).';
const ANSWERS: readonly (KnownCancelStep | 'none')[] = ['account_page', 'retention_offer', 'confirm_request', 'request_received', 'effective_confirmation', 'none'];
const ANSWER_TEXT = (a: KnownCancelStep | 'none'): string => (a === 'none' ? 'None of these' : KIND_TEXT[a]);

type Done = { kind: 'done'; seq: number; result: CancelStepResult; readAt: Instant; revision: string; site: string };
/** One screen the user read in this panel session (memory only). */
export type SeenScreen = { seq: number; site: string; revision: string; kind: KnownCancelStep | 'unknown'; answer: KnownCancelStep | 'none' | null };
/** Append a read: a different site starts a new list; re-reading the same page revision replaces its entry. */
export function addSeen(list: readonly SeenScreen[], s: SeenScreen): SeenScreen[] {
  const last = list[list.length - 1];
  if (last && last.site !== s.site) return [s];
  if (last && last.revision === s.revision) return [...list.slice(0, -1), { ...s, answer: last.answer }];
  return [...list, s];
}
export function seenText(s: SeenScreen): string {
  if (s.kind !== 'unknown') return `Appeared to be: ${KIND_TEXT[s.kind]}`;
  return s.answer === null ? 'A screen Square Deal didn’t recognise' : `A screen Square Deal didn’t recognise — your answer: ${ANSWER_TEXT(s.answer)}`;
}

const CANCEL_FACTS = ['effectiveOn', 'processing', 'cutoff', 'inclusivity', 'accessEnd'] as const;
/** What the saved checkout said about cancelling: stated wording, and wording that disagreed (conflict facts). */
export type CheckoutCancelQuotes = { stated: string[]; disagreeing: string[] };
/**
 * The checkout page's own cancellation wording saved with a record: refs of the cancellation facts
 * (every key of the domain Cancellation), each re-validated exactly (checkRef) against the evidence
 * saved with the record, visible text only, and only from the page revision the record was saved
 * from. Stated facts (observed/derived/not_applicable) go to `stated`; a 'conflict' fact's refs go to
 * `disagreeing` (shown labelled, never as a statement of the terms; a quote cited by both goes to
 * `disagreeing` only). Verbatim (normalized
 * whitespace), de-duplicated, at most 6 each. Pure.
 */
export function receiptCancellationQuotes(l: Pick<LoadedReceipt, 'receipt' | 'evidence'>): CheckoutCancelQuotes {
  const registry = new Map<string, Evidence>(l.evidence.map((e) => [e.id, e]));
  const stated: string[] = [];
  const disagreeing: string[] = [];
  // The record keeps four cancellation facts; access end lives only in the saved offer snapshot,
  // used only when that snapshot is of the very page revision the record was saved from.
  const snap = l.receipt.offer && l.receipt.offer.revision === l.receipt.decision.offerRevision ? l.receipt.offer.cancellation : null;
  const facts: Fact<unknown>[] = [];
  for (const k of CANCEL_FACTS) {
    const f = k === 'accessEnd' ? snap?.accessEnd : l.receipt.cancellation[k];
    if (f !== undefined) facts.push(f as Fact<unknown>);
  }
  for (const f of facts) {
    const out = f.kind === 'conflict' ? disagreeing : f.kind === 'observed' || f.kind === 'derived' || f.kind === 'not_applicable' ? stated : null;
    if (!out || !('refs' in f)) continue;
    for (const r of f.refs) {
      const ev = registry.get(r.evidenceId);
      if (!ev || ev.visibility !== 'visible' || ev.revision !== l.receipt.decision.offerRevision) continue;
      if (!checkRef(r, registry).ok) continue;
      const q = normalizeText(r.quote);
      if (!out.includes(q)) out.push(q);
    }
  }
  // Conflict wins: a quote that any conflicting fact cites is shown only under the 'disagreed' line,
  // never as plain checkout wording (both sides of the disagreement stay together). Cap after filtering.
  return { stated: stated.filter((q) => !disagreeing.includes(q)).slice(0, 6), disagreeing: disagreeing.slice(0, 6) };
}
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
  /** N7: the panel's guarded on-device port for the cancel-step prompt (null/absent → rules only). */
  localClassify?: ((payload: unknown) => Promise<InferenceOutcome<unknown>>) | null;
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
type ReceiptSite = { kind: 'loading' } | { kind: 'ok'; site: string; cancelQuotes: CheckoutCancelQuotes } | { kind: 'failed' };
type N7State = { seq: number; s: { kind: 'running' } | N7Suggestion };

export function EscapeHatch({ reader, records, receiptId, clock, localClassify = null }: EscapeHatchProps): ReactNode {
  const id = useId();
  const [st, setSt] = useState<ReadState>({ kind: 'idle' });
  const [choice, setChoice] = useState<KnownCancelStep | 'none' | null>(null);
  const [answer, setAnswer] = useState<KnownCancelStep | 'none' | null>(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [receiptSite, setReceiptSite] = useState<ReceiptSite>({ kind: 'loading' });
  const [seen, setSeen] = useState<SeenScreen[]>([]);
  const [n7, setN7] = useState<N7State | null>(null);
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
    records.loadReceipt(receiptId).then((l) => { if (live) setReceiptSite({ kind: 'ok', site: l.receipt.scope.merchantKey, cancelQuotes: receiptCancellationQuotes(l) }); }, () => { if (live) setReceiptSite({ kind: 'failed' }); });
    return () => { live = false; };
  }, [records, receiptId]);

  const readScreen = (): void => {
    const mine = ++seq.current;
    setSt({ kind: 'busy' }); setChoice(null); setAnswer(null); setAdded(null);
    reader.read().then(
      (c) => {
        if (seq.current !== mine) return;
        const result = classifyCancelStep(c);
        const site = merchantKeyFor(c);
        setSt({ kind: 'done', seq: mine, result, readAt: clock(), revision: c.revision, site });
        setSeen((l) => addSeen(l, { seq: mine, site, revision: c.revision, kind: result.kind, answer: null }));
        setN7(null);
        if (localClassify && n7Applicable(result)) {
          const payload = buildN7Payload(c);
          if (payload.kind !== 'ok') { setN7({ seq: mine, s: { kind: 'unavailable', reason: 'input_too_large' } }); return; }
          setN7({ seq: mine, s: { kind: 'running' } });
          localClassify(payload.records).then(
            (out) => { if (seq.current === mine) setN7({ seq: mine, s: validateN7(c, result, out) }); },
            () => { if (seq.current === mine) setN7({ seq: mine, s: { kind: 'unavailable', reason: 'sdk_error' } }); },
          );
        }
      },
      (e: unknown) => { if (seq.current === mine) setSt({ kind: 'failed', message: e instanceof Error && e.name === 'PanelCaptureError' ? e.message : 'the page could not be read' }); },
    );
  };

  const done = st.kind === 'done' ? st : null;
  const offer = done ? offerFor(done.result, answer) : null;
  const sameSite = done !== null && receiptSite.kind === 'ok' && sitesMatch(done.site, receiptSite.site);
  const checkoutSaid: CheckoutCancelQuotes = done !== null && done.result.kind === 'unknown' && sameSite && receiptSite.kind === 'ok' ? receiptSite.cancelQuotes : { stated: [], disagreeing: [] };
  const n7Now = done !== null && n7 !== null && n7.seq === done.seq ? n7.s : null;
  const useAnswer = (a: KnownCancelStep | 'none' | null): void => {
    setAnswer(a); setAdded(null);
    if (done) setSeen((l) => l.map((x) => (x.seq === done.seq ? { ...x, answer: a } : x)));
  };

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
              {n7Now?.kind === 'running' ? <p className="sd-muted">Asking the on-device model…</p> : null}
              {n7Now?.kind === 'suggested' ? (
                <div className="sd-n7">
                  <p className="sd-muted">{N7_HEADING}: {KIND_TEXT[n7Now.suggestion]}. It relied on:</p>
                  <ul className="sd-list">{n7Now.refs.map((r) => <li key={`${r.evidenceId}:${r.start}`}><q>{r.quote}</q></li>)}</ul>
                  <p className="sd-muted">A suggestion only: choose your answer below.</p>
                </div>
              ) : null}
              {n7Now?.kind === 'unavailable' || n7Now?.kind === 'refused' ? <p className="sd-muted">{N7_UNAVAILABLE}</p> : null}
              {checkoutSaid.stated.length > 0 || checkoutSaid.disagreeing.length > 0 ? (
                <section aria-labelledby={`${id}-cs`}>
                  <h4 className="sd-receipt__h" id={`${id}-cs`}>{CHECKOUT_SAID_HEADING}</h4>
                  <p className="sd-muted">From the record you saved; the merchant may have changed its terms since.</p>
                  {checkoutSaid.stated.length > 0 ? <ul className="sd-list">{checkoutSaid.stated.map((q) => <li key={q}><q>{q}</q></li>)}</ul> : null}
                  {checkoutSaid.disagreeing.length > 0 ? (
                    <>
                      <p className="sd-muted">{CHECKOUT_DISAGREED}</p>
                      <ul className="sd-list sd-list--disagreeing">{checkoutSaid.disagreeing.map((q) => <li key={q}><q>{q}</q></li>)}</ul>
                    </>
                  ) : null}
                </section>
              ) : null}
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
                <button type="button" className="sd-button sd-button--secondary" disabled={choice === null} onClick={() => useAnswer(choice)}>Use my answer</button>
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

      {seen.length > 0 ? (
        <section aria-labelledby={`${id}-seen`}>
          <h3 className="sd-receipt__h" id={`${id}-seen`}>{SEEN_HEADING}</h3>
          <ul className="sd-list sd-escape__seen">{seen.map((x) => <li key={x.seq}>{seenText(x)}</li>)}</ul>
          <p className="sd-muted">{SEEN_NOTE} Kept in this panel only.</p>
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
