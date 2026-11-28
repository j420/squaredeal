/**
 * Step 4 "Keep a record" — the saved receipt and what happened since (lane A; F17, F18, F37 thin,
 * F42 thin). Reads and appends to the panel's RecordStore only; nothing is sent anywhere.
 *
 *  - "What you saw": the locked snapshot (ReceiptRecord). Never changed by later events.
 *  - "What happened since": deriveStatus over the event log (status is derived, never set). Every
 *    event recorded here is a USER REPORT (source 'user_report') and is labelled as such.
 *  - Charges are reconciled by @sd/records (reconcileAll via deriveStatus); the pair
 *    (compared with saved terms / compared with what you asked for) is shown as two statements.
 *  - Calendar reminder: buildIcs from the receipt; no reminder → the reason, and no button. The
 *    download is a same-origin blob: URL on an <a download> attached to the document, so the
 *    boot.ts click guard sees (and only then allows) it.
 *  - "Ask the merchant about this charge" (any in-effect reconciled charge, consistent ones
 *    included: their template asks for confirmation and makes no claim): the local template draft
 *    (buildRequestDraft). The user may edit it; Copy is enabled only for text the user approved
 *    (approveDraft: SHA-256 of the exact text, then frozen read-only). Any edit invalidates the
 *    approval (isApprovalCurrent) and approval again requires checkDraftGrounded to pass, so an
 *    edit that adds a claim ("You never disclosed the renewal.") cannot be approved. No sending,
 *    no links.
 *  - Cancellation deadline: deriveStatus(...).deadline, the same arithmetic as the reminder.
 *  - "Check this page again for changes" (F16/F34 narrow): a user-clicked re-capture compared with
 *    the saved terms by @sd/records driftCheck (drift.ts). Shown only; the record is not changed.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Instant } from '@sd/domain';
import { StatePill, TimeText } from '@sd/ui';
import {
  EXPORT_WARNING, approveDraft, buildIcs, buildRequestDraft, checkDraftGrounded, deriveStatus, isApprovalCurrent, observedChargeFromEvent, reminderInputFromReceipt,
  type CancelDeadline, type DraftApproval, type IcsResult, type LoadedReceipt, type RecordStore, type RequestDraft, type TimelineEntry,
} from '@sd/records';
import {
  PILL_ICON, PILL_TEXT, REMINDER_REASON_TEXT, chargePill, dayStartInstant, draftable, eventDay, eventWords, parseUsd,
  reconciliationWords, savedPriceWords, savedQuotes, statusPills, userReportEvent, type PillKey, type UserReportKind,
} from './records-view.js';
import type { RecheckResult } from './controller.js';
import { driftView, type DriftView } from './drift.js';

/** Remind one day before the latest safe cancellation request time. */
export const REMINDER_BUFFER_SEC = '86400';
export const ICS_FILENAME = 'square-deal-cancel-reminder.ics';
export const EXPORT_FILENAME = 'square-deal-record-export.json';

/**
 * Same-origin blob download (boot.ts allows exactly this shape: an attached <a download> whose href
 * is a blob: URL minted by this page). Used by the reminder and the F33 export.
 */
function downloadBlob(host: HTMLElement, data: string, type: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  if (!url.startsWith(`blob:${self.origin}/`)) { URL.revokeObjectURL(url); return; }
  const a = document.createElement('a');
  // Reviewed exception to the URL-assignment lint ban: the value is a blob: URL this page just
  // minted (checked above), used only with `download`; boot.ts allows exactly this shape and
  // cancels every other link click (apps/extension/test/panel-boot-guard.test.ts).
  // eslint-disable-next-line no-restricted-syntax
  a.href = url;
  a.download = filename;
  a.hidden = true;
  host.append(a); // attached, so the boot.ts click guard inspects it
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function Pill({ k }: { k: PillKey }): ReactNode {
  return (
    <span className="sd-pill sd-pill--none">
      <span className="sd-pill__icon" aria-hidden="true">{PILL_ICON[k]}</span>
      <span className="sd-pill__word">{PILL_TEXT[k]}</span>
    </span>
  );
}

function Entry({ entry, zone, onAsk }: { entry: TimelineEntry; zone: string; onAsk: (entry: TimelineEntry) => void }): ReactNode {
  const e = entry.event;
  const r = entry.reconciliation;
  const words = r ? reconciliationWords(r) : null;
  return (
    <li className="sd-receipt__entry" data-event-kind={e.eventType}>
      <p>
        <span className="sd-muted">{eventDay(e, zone)}</span> — {eventWords(e)}
        {entry.supersededBy ? <span className="sd-muted"> (replaced by a later correction)</span> : null}
        {entry.conflict ? <span className="sd-muted"> (conflicts with another report; not used)</span> : null}
      </p>
      {r && !entry.supersededBy && !entry.conflict ? <p><Pill k={chargePill(r)} /></p> : null}
      {words && !entry.supersededBy && !entry.conflict ? <><p>{words.model}</p><p>{words.intent}</p></> : null}
      {draftable(entry) ? <p><button type="button" className="sd-button sd-button--secondary" onClick={() => onAsk(entry)}>Ask the merchant about this charge</button></p> : null}
    </li>
  );
}

type Busy = null | UserReportKind;

/** The saved cancellation deadline in words (advisory; from the saved terms, not from the merchant). */
function Deadline({ d }: { d: CancelDeadline }): ReactNode {
  if (d.kind === 'no_receipt') return null;
  if (d.kind === 'none') return <p>Cancellation deadline: none (the page said so).</p>;
  if (d.kind === 'unknown') {
    const why = d.reason === 'not_stated' ? 'the page you saved didn’t state one' : d.reason === 'several_readings' ? 'the page can be read in more than one way' : 'the page said different things';
    return <p>Cancellation deadline: unknown — {why}.</p>;
  }
  return (
    <div className="sd-receipt__deadline">
      <p>
        Cancellation deadline by the saved terms: {d.cutoff.exact ? <TimeText at={d.cutoff.earliest} /> : <>between <TimeText at={d.cutoff.earliest} /> and <TimeText at={d.cutoff.latest} /> (the page didn’t state its time zone)</>}.
      </p>
      {d.latestSafeRequest
        ? <p>Latest time a cancellation request should still count: <TimeText at={d.latestSafeRequest} />.</p>
        : <p>Latest time a cancellation request should still count: unknown — the page didn’t say how long a cancellation takes to process.</p>}
      {d.assumptions.map((a) => <p key={a} className="sd-muted">Assumed: {a}.</p>)}
      <p className="sd-muted">From the terms you saved; the merchant has not confirmed it.</p>
    </div>
  );
}

type DraftState = {
  eventId: string;
  result: RequestDraft | null;
  /** The text in the box (the user may edit it). */
  text: string;
  approval: DraftApproval | null;
  /** Digest of the box text matches the approval (re-checked asynchronously on every change). */
  current: boolean;
  editing: boolean;
};

function DriftResult({ v }: { v: DriftView }): ReactNode {
  return (
    <div className="sd-drift">
      <p><strong>{v.headline}</strong></p>
      {v.details.map((d) => <p key={d}>{d}</p>)}
      {v.saved ? <p>Saved terms: {v.saved.words}{v.saved.quote ? <> — <q>{v.saved.quote}</q></> : null}</p> : null}
      {v.now.map((n) => <p key={`${n.words}|${n.quote}`}>Page now: {n.words} — <q>{n.quote}</q></p>)}
      <p className="sd-muted">Compared as of <TimeText at={v.comparedAt} />. {v.comparedAtNote}</p>
      {v.demoClockNote ? <p className="sd-muted"><span className="sd-badge">Demo clock</span> {v.demoClockNote}</p> : null}
    </div>
  );
}

type DriftState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; view: DriftView } | { kind: 'failed'; message: string };

export function ReceiptPanel({ records, receiptId, clock, recheck }: {
  records: RecordStore; receiptId: string; clock: () => Instant;
  /** User-clicked re-capture of the current tab (F16/F34); omitted → the button is not shown. */
  recheck?: (() => Promise<RecheckResult>) | undefined;
}): ReactNode {
  const id = useId();
  const [loaded, setLoaded] = useState<LoadedReceipt | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cancelDay, setCancelDay] = useState('');
  const [amount, setAmount] = useState('');
  const [chargeDay, setChargeDay] = useState('');
  const [ics, setIcs] = useState<IcsResult | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'selected'>('idle');
  const [drift, setDrift] = useState<DriftState>({ kind: 'idle' });
  const [exporting, setExporting] = useState<'idle' | 'confirm' | 'busy' | 'done' | 'failed'>('idle');
  const dlRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<HTMLTextAreaElement>(null);
  // Clock read once per receipt (explicit dtstamp; stable across renders).
  const [dtstamp] = useState<Instant>(() => clock());

  useEffect(() => {
    let live = true;
    setLoaded(null); setLoadFailed(false); setDraft(null); setIcs(null);
    records.loadReceipt(receiptId).then((l) => {
      if (!live) return;
      setLoaded(l);
      return buildIcs(reminderInputFromReceipt(l.receipt, { bufferSec: REMINDER_BUFFER_SEC, dtstamp })).then((r) => { if (live) setIcs(r); });
    }).catch(() => { if (live) setLoadFailed(true); });
    return () => { live = false; };
  }, [records, receiptId, dtstamp]);

  // userReportDays: every date recorded here is a calendar day the user typed (dayStartInstant).
  const derived = useMemo(() => (loaded ? deriveStatus(loaded.events, { receipt: loaded.receipt, mode: 'real', userReportDays: true, now: dtstamp }) : null), [loaded, dtstamp]);

  // Approval is current only while the digest of the exact box text matches it.
  const draftText = draft?.text ?? null;
  const draftApproval = draft?.approval ?? null;
  useEffect(() => {
    let live = true;
    if (draftApproval === null || draftText === null) return;
    void isApprovalCurrent(draftApproval, draftText).then((ok) => { if (live) setDraft((d) => (d && d.text === draftText && d.approval === draftApproval ? { ...d, current: ok } : d)); });
    return () => { live = false; };
  }, [draftApproval, draftText]);

  if (loadFailed) return <section className="sd-card sd-receipt" aria-label="Your record"><p role="status">The saved record could not be read.</p></section>;
  if (!loaded || !derived) return <section className="sd-card sd-receipt" aria-label="Your record"><p className="sd-muted">Loading the saved record…</p></section>;
  const receipt = loaded.receipt;
  const zone = receipt.decision.zone;

  const record = (kind: UserReportKind): void => {
    setNotice(null);
    let occurredAt: Instant | null = null;
    let money = null;
    if (kind === 'CHARGE_OBSERVED') {
      money = parseUsd(amount);
      occurredAt = dayStartInstant(chargeDay, zone);
      if (!money) { setNotice('Enter the charge amount in US dollars, like 14.99.'); return; }
      if (!occurredAt) { setNotice('Enter the date the charge was made.'); return; }
    } else if (cancelDay !== '') {
      occurredAt = dayStartInstant(cancelDay, zone);
      if (!occurredAt) { setNotice('That date is not valid. Leave it empty if you don’t know it.'); return; }
    }
    const ev = userReportEvent(receipt, kind, { occurredAt, amount: money, now: clock() });
    setBusy(kind);
    let outcome: 'appended' | 'duplicate' = 'appended';
    void records.appendEvent(ev)
      .then((o) => { outcome = o; return records.loadReceipt(receiptId); })
      .then((l) => {
        setLoaded(l);
        if (kind === 'CHARGE_OBSERVED') { setAmount(''); setChargeDay(''); } else setCancelDay('');
        setNotice(outcome === 'duplicate' ? 'You already reported this. Your record is unchanged.' : 'Added to your record as your report.');
      }, () => setNotice('That report could not be added.'))
      .finally(() => setBusy(null));
  };

  const download = (): void => {
    if (!ics?.ok || !dlRef.current) return;
    downloadBlob(dlRef.current, ics.ics, 'text/calendar', ICS_FILENAME);
  };

  /** F33 export: the warning is shown first; the file is written only after the second click. */
  const exportNow = (): void => {
    const host = dlRef.current;
    if (!host) return;
    setExporting('busy');
    void records.exportReceipt(receiptId).then(
      (x) => { downloadBlob(host, `${JSON.stringify(x, null, 2)}\n`, 'application/json', EXPORT_FILENAME); setExporting('done'); },
      () => setExporting('failed'),
    );
  };

  const askMerchant = (entry: TimelineEntry): void => {
    if (!entry.reconciliation) return;
    setCopy('idle');
    try {
      const result = buildRequestDraft(receipt, { observed: observedChargeFromEvent(entry.event, receipt, { userReportDays: true }), result: entry.reconciliation });
      setDraft({ eventId: entry.event.id, result, text: result.text, approval: null, current: false, editing: true });
    } catch {
      setDraft({ eventId: entry.event.id, result: null, text: '', approval: null, current: false, editing: false });
    }
  };

  const editDraft = (text: string): void => {
    setCopy('idle');
    setDraft((d) => (d ? { ...d, text, current: false } : d));
  };

  const approve = (): void => {
    const d = draft;
    if (!d?.result || !checkDraftGrounded(d.text, d.result.facts).ok) return;
    const text = d.text;
    void approveDraft(text).then((approval) => setDraft((x) => (x && x.text === text ? { ...x, approval, current: true, editing: false } : x)));
  };

  const copyDraft = (): void => {
    const text = draft?.current ? draft.text : null;
    if (!text) return;
    const fallback = (): void => { draftRef.current?.focus(); draftRef.current?.select(); setCopy('selected'); };
    const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clip && typeof clip.writeText === 'function') clip.writeText(text).then(() => setCopy('copied'), fallback);
    else fallback();
  };

  const checkAgain = (): void => {
    if (!recheck) return;
    setDrift({ kind: 'busy' });
    void recheck().then((r) => {
      if (!r.ok) { setDrift({ kind: 'failed', message: r.message }); return; }
      setDrift({ kind: 'done', view: driftView({ receipt, capture: r.capture, offer: r.offer, claims: r.claims, merchantKey: r.merchantKey, checkedAt: r.checkedAt, demoStore: r.demoStore }) });
    }, () => setDrift({ kind: 'failed', message: 'the page could not be read' }));
  };

  const pills = statusPills(derived);
  const quotes = savedQuotes(receipt);
  const draftEntry = draft ? [...derived.timeline, ...derived.timeUnknown].find((t) => t.event.id === draft.eventId && draftable(t)) ?? null : null;
  const showDraft = draft !== null && draftEntry !== null;
  const grounded = showDraft && draft.result ? checkDraftGrounded(draft.text, draft.result.facts) : null;

  return (
    <section className="sd-card sd-receipt" aria-labelledby={`${id}-h`}>
      <h2 className="sd-card__title" id={`${id}-h`}>Your record</h2>

      <h3 className="sd-receipt__h">What you saw</h3>
      <p className="sd-muted">Locked when you saved it. Later reports never change it.</p>
      <dl className="sd-receipt__facts">
        <dt>Saved</dt><dd><TimeText at={receipt.createdAt} /></dd>
        <dt>Site</dt><dd>{receipt.merchantLabel}</dd>
        <dt>Plan</dt><dd>{receipt.planLabel}</dd>
        <dt>Result when saved</dt><dd><StatePill state={receipt.decision.state} /></dd>
      </dl>
      <ObservationFacts receipt={receipt} />
      <ul className="sd-list">{savedPriceWords(receipt).map((w) => <li key={w}>{w}</li>)}</ul>
      {quotes.length > 0 ? (
        <>
          <p className="sd-muted">The page said:</p>
          <ul className="sd-list">{quotes.map((q) => <li key={q}><q>{q}</q></li>)}</ul>
        </>
      ) : <p className="sd-muted">No wording from the page was saved for these terms.</p>}
      <Deadline d={derived.deadline} />

      <h3 className="sd-receipt__h">What happened since</h3>
      <p className="sd-receipt__pills">{pills.map((k) => <Pill key={k} k={k} />)}</p>
      <p className="sd-muted">Everything below is what you reported. Square Deal did not see it happen and the merchant has not confirmed it.</p>
      {derived.timeline.length > 0 ? <ol className="sd-list">{derived.timeline.map((t) => <Entry key={t.event.id} entry={t} zone={zone} onAsk={askMerchant} />)}</ol> : null}
      {derived.timeUnknown.length > 0 ? (
        <>
          <p className="sd-muted">Date not given (in the order you added them):</p>
          <ol className="sd-list">{derived.timeUnknown.map((t) => <Entry key={t.event.id} entry={t} zone={zone} onAsk={askMerchant} />)}</ol>
        </>
      ) : null}

      <fieldset className="sd-fieldset">
        <legend>Add something you did or saw</legend>
        <div className="sd-field">
          <label htmlFor={`${id}-cday`}>When it happened (optional)</label>
          <input id={`${id}-cday`} type="date" value={cancelDay} onChange={(e) => setCancelDay(e.currentTarget.value)} />
        </div>
        <button type="button" className="sd-button" disabled={busy !== null} onClick={() => record('CANCEL_REQUEST_OBSERVED')}>I requested cancellation</button>
        <button type="button" className="sd-button" disabled={busy !== null} onClick={() => record('CANCEL_EFFECTIVE_OBSERVED')}>I saw a cancellation confirmation</button>
      </fieldset>
      <fieldset className="sd-fieldset">
        <legend>A charge you saw</legend>
        <div className="sd-field">
          <label htmlFor={`${id}-amt`}>Amount (US dollars)</label>
          <input id={`${id}-amt`} type="text" inputMode="decimal" autoComplete="off" placeholder="14.99" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} />
        </div>
        <div className="sd-field">
          <label htmlFor={`${id}-chday`}>Charge date</label>
          <input id={`${id}-chday`} type="date" value={chargeDay} onChange={(e) => setChargeDay(e.currentTarget.value)} />
        </div>
        <p className="sd-muted">The date is read as a calendar day in {zone}.</p>
        <button type="button" className="sd-button" disabled={busy !== null} onClick={() => record('CHARGE_OBSERVED')}>I saw a charge</button>
      </fieldset>
      {notice ? <p role="status">{notice}</p> : null}

      {showDraft ? (
        <div className="sd-receipt__draft" aria-label="Message to the merchant">
          <h3 className="sd-receipt__h">Ask the merchant</h3>
          <p className="sd-muted">About: {eventWords(draftEntry.event)}, {eventDay(draftEntry.event, zone)}.</p>
          {draft.result ? (
            <div className="sd-field">
              <label htmlFor={`${id}-draft`}>Message you can copy (Square Deal does not send it)</label>
              <textarea id={`${id}-draft`} ref={draftRef} readOnly={!draft.editing} rows={12} value={draft.text} onChange={(e) => editDraft(e.currentTarget.value)} />
              <p role="status">
                {draft.current && draft.approval
                  ? <>Approved and frozen. Copy gives exactly this text (SHA-256 <code>{draft.approval.digest.slice(0, 16)}…</code>).</>
                  : grounded && !grounded.ok
                    ? <>This text can&rsquo;t be approved: it has wording that is not the fixed template or a saved fact ({grounded.reason}). Square Deal only approves messages built from what you saved.</>
                    : draft.approval
                      ? <>Changed since you approved it. Approve it again to copy.</>
                      : <>Not approved yet. Read it, then approve it to copy.</>}
              </p>
              {draft.current
                ? <button type="button" className="sd-button sd-button--secondary" onClick={() => setDraft({ ...draft, editing: true })}>Edit text</button>
                : <button type="button" className="sd-button" disabled={!grounded?.ok} onClick={approve}>{draft.approval ? 'Approve again' : 'Approve this text'}</button>}
              {grounded && !grounded.ok ? <button type="button" className="sd-button sd-button--secondary" onClick={() => editDraft(draft.result?.text ?? '')}>Start again</button> : null}
              <button type="button" className="sd-button sd-button--secondary" disabled={!draft.current} onClick={copyDraft}>Copy</button>
              {copy === 'copied' ? <p role="status">Copied.</p> : null}
              {copy === 'selected' ? <p role="status">The text is selected. Press Ctrl+C (or ⌘C) to copy it.</p> : null}
              <p className="sd-muted">Not legal advice. Your report of what happened is not proof, and neither is this message.</p>
            </div>
          ) : <p role="status">A message couldn&rsquo;t be made from the saved facts alone.</p>}
        </div>
      ) : null}

      {recheck ? (
        <>
          <h3 className="sd-receipt__h">Has the page changed?</h3>
          <p className="sd-muted">Square Deal never watches pages in the background. Open the same page and check it again; the saved record is not changed.</p>
          <button type="button" className="sd-button" disabled={drift.kind === 'busy'} onClick={checkAgain}>Check this page again for changes</button>
          <div role="status" aria-live="polite">
            {drift.kind === 'busy' ? <p>Reading the page on this device…</p> : null}
            {drift.kind === 'failed' ? <p>Couldn&rsquo;t compare: {drift.message}.</p> : null}
            {drift.kind === 'done' ? <DriftResult v={drift.view} /> : null}
          </div>
        </>
      ) : null}

      <h3 className="sd-receipt__h">Calendar reminder</h3>
      {ics === null ? <p className="sd-muted">Working out the reminder time…</p> : ics.ok ? (
        <>
          <p>Reminder: <TimeText at={ics.at} />. That is one day before the latest time a cancellation request should still count, by the saved terms.</p>
          {ics.assumptions.map((a) => <p key={a} className="sd-muted">Assumed: {a}.</p>)}
          <p className="sd-muted">A reminder is advice only. Check the current terms on the merchant site before acting.</p>
          <button type="button" className="sd-button" onClick={download}>Download calendar reminder (.ics)</button>
        </>
      ) : <p>{REMINDER_REASON_TEXT[ics.reason]}</p>}

      <h3 className="sd-receipt__h">Export</h3>
      <p className="sd-muted">This record is your observation of the page. It is not independently authenticated and is not a merchant record.</p>
      {exporting === 'confirm' || exporting === 'busy' ? (
        <p role="alert" data-testid="export-warning">
          {EXPORT_WARNING}{' '}
          <button type="button" className="sd-button" disabled={exporting === 'busy'} onClick={exportNow}>Download unencrypted file (.json)</button>{' '}
          <button type="button" className="sd-button sd-button--secondary" disabled={exporting === 'busy'} onClick={() => setExporting('idle')}>Cancel</button>
        </p>
      ) : <button type="button" className="sd-button sd-button--secondary" onClick={() => setExporting('confirm')}>Export this record (unencrypted file)</button>}
      {exporting === 'done' ? <p role="status">Exported. The file is not encrypted.</p> : null}
      {exporting === 'failed' ? <p role="status">The record could not be exported.</p> : null}
      <div ref={dlRef} hidden />
    </section>
  );
}

/** F33: the saved observed state and source/revision (only the fields the user chose to keep). */
function ObservationFacts({ receipt }: { receipt: LoadedReceipt['receipt'] }): ReactNode {
  const o = receipt.observation;
  if (!o) return <p className="sd-muted">This record was saved without page details.</p>;
  return (
    <>
      <dl className="sd-receipt__facts" data-testid="receipt-observation">
        <dt>Page checked</dt><dd><TimeText at={o.capturedAt} /> (version <code>{o.revision.slice(7, 19)}</code>)</dd>
        <dt>Page address</dt><dd>{o.url ?? 'not saved'}</dd>
        <dt>Page title</dt><dd>{o.title ?? 'not saved'}</dd>
      </dl>
      {o.controls ? (
        o.controls.length > 0 ? (
          <>
            <p className="sd-muted">What was selected on the page when you checked it:</p>
            <ul className="sd-list" data-testid="receipt-controls">
              {o.controls.map((c) => <li key={c.controlId}>{c.label ?? 'An option'}: {c.kind === 'select' ? c.state : c.state === 'checked' ? 'selected' : 'not selected'}{c.disabled ? ' (could not be changed)' : ''}</li>)}
            </ul>
          </>
        ) : <p className="sd-muted">The page had no options or add-ons to select.</p>
      ) : <p className="sd-muted">What was selected on the page was not saved.</p>}
    </>
  );
}
