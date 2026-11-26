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
 *  - "Ask the merchant": the local template draft (buildRequestDraft), read-only, copy only. No
 *    sending, no links.
 *  - "Check this page again for changes" (F16/F34 narrow): a user-clicked re-capture compared with
 *    the saved terms by @sd/records driftCheck (drift.ts). Shown only; the record is not changed.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Instant } from '@sd/domain';
import { StatePill, TimeText } from '@sd/ui';
import {
  buildIcs, buildRequestDraft, deriveStatus, observedChargeFromEvent, reminderInputFromReceipt,
  type IcsResult, type LoadedReceipt, type RecordStore, type RequestDraft, type TimelineEntry,
} from '@sd/records';
import {
  PILL_ICON, PILL_TEXT, REMINDER_REASON_TEXT, chargePill, dayStartInstant, draftTarget, eventDay, eventWords, parseUsd,
  reconciliationWords, savedPriceWords, savedQuotes, statusPills, userReportEvent, type PillKey, type UserReportKind,
} from './records-view.js';
import type { RecheckResult } from './controller.js';
import { driftView, type DriftView } from './drift.js';

/** Remind one day before the latest safe cancellation request time. */
export const REMINDER_BUFFER_SEC = '86400';
export const ICS_FILENAME = 'square-deal-cancel-reminder.ics';

function Pill({ k }: { k: PillKey }): ReactNode {
  return (
    <span className="sd-pill sd-pill--none">
      <span className="sd-pill__icon" aria-hidden="true">{PILL_ICON[k]}</span>
      <span className="sd-pill__word">{PILL_TEXT[k]}</span>
    </span>
  );
}

function Entry({ entry, zone }: { entry: TimelineEntry; zone: string }): ReactNode {
  const e = entry.event;
  const r = entry.reconciliation;
  const words = r ? reconciliationWords(r) : null;
  return (
    <li className="sd-receipt__entry">
      <p>
        <span className="sd-muted">{eventDay(e, zone)}</span> — {eventWords(e)}
        {entry.supersededBy ? <span className="sd-muted"> (replaced by a later correction)</span> : null}
        {entry.conflict ? <span className="sd-muted"> (conflicts with another report; not used)</span> : null}
      </p>
      {r && !entry.supersededBy && !entry.conflict ? <p><Pill k={chargePill(r)} /></p> : null}
      {words && !entry.supersededBy && !entry.conflict ? <><p>{words.model}</p><p>{words.intent}</p></> : null}
    </li>
  );
}

type Busy = null | UserReportKind;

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
  const [draft, setDraft] = useState<{ eventId: string; result: RequestDraft | null } | null>(null);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'selected'>('idle');
  const [drift, setDrift] = useState<DriftState>({ kind: 'idle' });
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

  const derived = useMemo(() => (loaded ? deriveStatus(loaded.events, { receipt: loaded.receipt, mode: 'real' }) : null), [loaded]);
  const target = derived ? draftTarget(derived) : null;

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
    void records.appendEvent(ev)
      .then(() => records.loadReceipt(receiptId))
      .then((l) => {
        setLoaded(l);
        if (kind === 'CHARGE_OBSERVED') { setAmount(''); setChargeDay(''); } else setCancelDay('');
        setNotice('Added to your record as your report.');
      }, () => setNotice('That report could not be added.'))
      .finally(() => setBusy(null));
  };

  const download = (): void => {
    if (!ics?.ok || !dlRef.current) return;
    const url = URL.createObjectURL(new Blob([ics.ics], { type: 'text/calendar' }));
    if (!url.startsWith(`blob:${self.origin}/`)) { URL.revokeObjectURL(url); return; }
    const a = document.createElement('a');
    // Reviewed exception to the URL-assignment lint ban: the value is a blob: URL this page just
    // minted from the ICS text (checked above), used only with `download`; boot.ts allows exactly
    // this shape and cancels every other link click (apps/extension/test/panel-boot-guard.test.ts).
    // eslint-disable-next-line no-restricted-syntax
    a.href = url;
    a.download = ICS_FILENAME;
    a.hidden = true;
    dlRef.current.append(a); // attached, so the boot.ts click guard inspects it
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const askMerchant = (): void => {
    if (!target?.reconciliation) return;
    setCopy('idle');
    try {
      setDraft({ eventId: target.event.id, result: buildRequestDraft(receipt, { observed: observedChargeFromEvent(target.event, receipt), result: target.reconciliation }) });
    } catch {
      setDraft({ eventId: target.event.id, result: null });
    }
  };

  const copyDraft = (): void => {
    const text = draft?.result?.text;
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
  const showDraft = draft !== null && target !== null && draft.eventId === target.event.id;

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
      <ul className="sd-list">{savedPriceWords(receipt).map((w) => <li key={w}>{w}</li>)}</ul>
      {quotes.length > 0 ? (
        <>
          <p className="sd-muted">The page said:</p>
          <ul className="sd-list">{quotes.map((q) => <li key={q}><q>{q}</q></li>)}</ul>
        </>
      ) : <p className="sd-muted">No wording from the page was saved for these terms.</p>}

      <h3 className="sd-receipt__h">What happened since</h3>
      <p className="sd-receipt__pills">{pills.map((k) => <Pill key={k} k={k} />)}</p>
      <p className="sd-muted">Everything below is what you reported. Square Deal did not see it happen and the merchant has not confirmed it.</p>
      {derived.timeline.length > 0 ? <ol className="sd-list">{derived.timeline.map((t) => <Entry key={t.event.id} entry={t} zone={zone} />)}</ol> : null}
      {derived.timeUnknown.length > 0 ? (
        <>
          <p className="sd-muted">Date not given (in the order you added them):</p>
          <ol className="sd-list">{derived.timeUnknown.map((t) => <Entry key={t.event.id} entry={t} zone={zone} />)}</ol>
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

      {target ? (
        <div className="sd-receipt__draft">
          <button type="button" className="sd-button" onClick={askMerchant}>Ask the merchant</button>
          {showDraft && draft.result ? (
            <div className="sd-field">
              <label htmlFor={`${id}-draft`}>Message you can copy (Square Deal does not send it)</label>
              <textarea id={`${id}-draft`} ref={draftRef} readOnly rows={12} value={draft.result.text} />
              <button type="button" className="sd-button sd-button--secondary" onClick={copyDraft}>Copy</button>
              {copy === 'copied' ? <p role="status">Copied.</p> : null}
              {copy === 'selected' ? <p role="status">The text is selected. Press Ctrl+C (or ⌘C) to copy it.</p> : null}
            </div>
          ) : null}
          {showDraft && !draft.result ? <p role="status">A message couldn&rsquo;t be made from the saved facts alone.</p> : null}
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
      <div ref={dlRef} hidden />
    </section>
  );
}
