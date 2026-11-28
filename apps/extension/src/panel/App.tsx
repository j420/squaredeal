/**
 * Square Deal side panel (lane A): renders the @sd/ui DecisionFlow from PanelController state.
 *
 * All data shown comes from the controller (capture → validated extraction → pure engine) or from
 * the guarded local adapter's content-free event log. Nothing here sends data anywhere: the only
 * outputs are controller calls, the local (in-memory) record store (incl. user-reported events),
 * a same-origin blob: download of the calendar reminder, and chrome.tabs.query for the
 * full-tab fallback's tab picker (titles and origins only), and F25's `sd.showOnPage` request
 * (revision, evidence id and the saved quote, to the captured tab's own content script only).
 *
 * F38/F46: "My subscriptions" reads the same in-memory RecordStore (wrapped only to re-read after
 * a change). F01/F23: pack tests come from the controller (bundled pack, validated at load).
 * F03: promise tests come from the controller (rules extraction + pure engine, no model).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { CaptureResult, EvidenceRef, Instant, Intent, LocalCapability } from '@sd/domain';
import { scanPage } from '@sd/extract';
import { DecisionFlow, draftFromIntent, ReversibilityMap, ScanFindings, clarificationView, hasExitTerms, type CaptureStatus, type PrivacyEvent, type PrivacyCounts, EMPTY_PRIVACY_COUNTS, foldPrivacyEvent } from '@sd/ui';
import { createReceiptRecord, randomId, type ProfileRevision, type ProfileStore, type RecordStore, type RecordsErrorCode } from '@sd/records';
import { SavedRequirements } from './SavedRequirements.js';
import { RECORDS_ERROR_TEXT } from './records-errors.js';
import { SaveRecordPreview, observationFrom, selectedEvidence, type SaveSelection } from './SaveRecordPreview.js';
import type { LocalModelPort, PanelController, PanelState, SelectionCheck } from './controller.js';
import { observeRecords } from './observed-records.js';
import { localLane, modelNote } from './lane.js';
import { packInput, packTestsInput } from './pack-view.js';
import { SubscriptionsLedger } from './SubscriptionsLedger.js';
import { ReceiptPanel } from './ReceiptPanel.js';
import { DisarmCard, type DisarmApi } from './DisarmCard.js';
import { EvidenceHunter } from './EvidenceHunter.js';
import { PackImport } from './PackImport.js';
import { EscapeHatch, escapeHatchReader } from './EscapeHatch.js';
import { Prominence } from './Prominence.js';
import type { ShowOnPageInput, ShowOnPageOutcome } from '../capture/show-on-page-orchestrator.js';

/**
 * F25 "Show on page": asks the content script of the tab the latest check read (bound in main.tsx,
 * like F32) to select the unique exact quote there. Read-only; the reply is a status only.
 */
export type ShowOnPageApi = { show(input: ShowOnPageInput): Promise<ShowOnPageOutcome> };

/** Fixed copy for each outcome (never page text, never browser error text). */
export const SHOW_ON_PAGE_COPY: Record<ShowOnPageOutcome, string> = {
  shown: 'Selected on the page.',
  page_changed: 'This quote is no longer on the page.',
  not_found: 'This quote is no longer on the page.',
  ambiguous: 'This text appears more than once, so we can’t point to one place.',
  unreachable: 'Square Deal couldn’t reach the page to show this quote. Check the page again.',
  focus_in_field: 'Click outside the form field on the page, then try again.',
};

export type LocalAi = {
  readonly capability: LocalCapability;
  refreshCapability(): Promise<LocalCapability>;
  /** Must be called from a user gesture. */
  arm(onProgress: (fraction: number) => void): Promise<LocalCapability>;
  /** F41: image-input availability probe only (no model object, no image, no content). Optional. */
  pictureCapability?: () => Promise<LocalCapability>;
};

/**
 * Content-free privacy log (GuardedLocalModel onEvent + boot.ts blocked attempts). Bounded: it keeps
 * the last MAX events, and older ones are folded into one leading 'summary' event with the same
 * counting rules as the meter (foldPrivacyEvent), so the counts stay exact while memory is fixed.
 * push is O(1) amortized; the immutable snapshot is rebuilt at most once per change, when read.
 */
export class PrivacyLog {
  static readonly MAX = 200;
  #events: PrivacyEvent[] = [];
  #folded: PrivacyCounts | null = null;
  #foldedCount = 0;
  #snapshot: readonly PrivacyEvent[] = [];
  #dirty = false;
  #listeners = new Set<() => void>();
  readonly push = (e: PrivacyEvent): void => {
    this.#events.push(e);
    if (this.#events.length > 2 * PrivacyLog.MAX) {
      // Fold the oldest half in one splice: amortized O(1) per push instead of a shift per push.
      for (const old of this.#events.splice(0, this.#events.length - PrivacyLog.MAX)) { this.#folded = foldPrivacyEvent(this.#folded ?? EMPTY_PRIVACY_COUNTS, old); this.#foldedCount++; }
    }
    this.#dirty = true;
    for (const l of this.#listeners) l();
  };
  readonly snapshot = (): readonly PrivacyEvent[] => {
    if (this.#dirty) {
      const keep = this.#events.length > PrivacyLog.MAX ? this.#events.slice(-PrivacyLog.MAX) : this.#events.slice();
      const extra = this.#events.slice(0, this.#events.length - keep.length);
      const counts = extra.reduce(foldPrivacyEvent, this.#folded ?? EMPTY_PRIVACY_COUNTS);
      const folded = this.#foldedCount + extra.length;
      this.#snapshot = Object.freeze(folded > 0 ? [{ type: 'summary' as const, counts, folded, at: keep[0]?.at ?? 0 }, ...keep] : keep);
      this.#dirty = false;
    }
    return this.#snapshot;
  };
  readonly subscribe = (fn: () => void): (() => void) => { this.#listeners.add(fn); return () => { this.#listeners.delete(fn); }; };
  /** F39 (WP2): user-initiated; empties this panel's in-memory log (folded counts too). Sends nothing. */
  readonly clear = (): void => {
    this.#events = []; this.#folded = null; this.#foldedCount = 0; this.#dirty = true;
    for (const l of this.#listeners) l();
  };
}

/**
 * F11: the saved-requirements store, or (store null) why it could not be opened plus a keyless reset
 * (@sd/records resetProfileStorage) so an unusable key never leaves the user stuck.
 */
export type ProfilesApi =
  | { store: ProfileStore; reopen: () => Promise<ProfileStore> }
  | { store: null; error: RecordsErrorCode; resetKeyless: () => Promise<void>; reopen: () => Promise<ProfileStore> };

export type TabChoice = { id: number; title: string; origin: string | null };

/**
 * Which tab a check reads. In the side panel it is the active tab of the panel's window, looked up
 * inside the click. Opened as a full tab (ADR-004 fallback) the active tab is the panel itself, so
 * the user picks the tab instead.
 */
export type TabTargetApi = {
  readonly mode: 'side_panel' | 'full_tab';
  listTabs(): Promise<TabChoice[]>;
  picked: number | null;
};

export type AppProps = {
  controller: PanelController;
  local: LocalAi | null;
  privacy: PrivacyLog;
  target: TabTargetApi;
  records: RecordStore;
  /**
   * F33: why encrypted storage could not be opened when it was requested (records then live in
   * memory only and the panel says so). null/omitted: storage was not requested, or it opened.
   */
  recordsError?: RecordsErrorCode | null;
  /**
   * F33: reopen the records store after "Delete all records" crypto-erased an encrypted one (the old
   * connection is closed by then). Omitted: the same store object is kept (in-memory stores stay usable).
   */
  reopenRecords?: (() => Promise<{ store: RecordStore; error: RecordsErrorCode | null }>) | null;
  clock: () => Instant;
  /**
   * F11 saved requirements (encrypted, on this device). Provided only when encrypted persistence is
   * on (never in a release build until owner G4); omitted → no card, nothing saved.
   */
  profiles?: ProfilesApi | null;
  /** F32 "Untick add-on (preview)"; omitted → the card is not shown. */
  disarm?: DisarmApi | null;
  /** F25 "Show on page"; omitted → no "Show on page" buttons render. */
  showOnPage?: ShowOnPageApi | null;
  /** F36 × N7: the guarded on-device port for the cancel-step prompt; omitted → the Escape Hatch is rules only. */
  cancelStepLocal?: LocalModelPort | null;
};

const CAP_TEXT: Record<LocalCapability['state'], string> = {
  api_missing: 'On-device AI is not available in this browser. Square Deal will use rules only.',
  unavailable: 'This device cannot run the on-device model. Square Deal will use rules only.',
  downloadable: 'The on-device model can be downloaded by Chrome. Until then Square Deal uses rules only.',
  downloading: 'Chrome is downloading the on-device model. Until it is ready Square Deal uses rules only.',
  available: 'On-device AI is ready. Page text is read on this device; results are still checked by fixed rules.',
  error: 'On-device AI reported an error or its set-up didn’t finish. Square Deal will use rules only.',
};

function captureStatus(s: PanelState): CaptureStatus {
  switch (s.phase) {
    case 'idle': return { kind: 'none' };
    case 'capturing': case 'extracting': return { kind: 'capturing' };
    case 'error': return { kind: 'failed', reason: s.message };
    case 'interrupted': return { kind: 'failed', reason: 'the page changed while it was being checked. Check it again.' };
    // F19 (WP8b): a kept result whose page was left is never shown as plainly current.
    case 'ready': return { kind: s.unobserved === true ? 'unwatched' : 'captured', title: s.capture.title || 'Untitled page', capturedAt: s.capture.capturedAt };
    case 'stale': return { kind: 'changed', title: s.capture.title || 'Untitled page', capturedAt: s.capture.capturedAt };
  }
}

// F40: the local-lane mapping lives in ./lane.ts (pure; WP2). Re-exported for existing imports.
export { localLane };

function useController(c: PanelController): PanelState {
  const [s, setS] = useState<PanelState>(c.state);
  useEffect(() => c.subscribe(setS), [c]);
  return s;
}

/**
 * F26: how many times the user may start on-device AI set-up in one panel session. Each attempt is
 * a click (never an automatic loop) on the same ONLY_ON_DEVICE route; there is no other route.
 */
export const MAX_LOCAL_SETUP_ATTEMPTS = 3;

function LocalAiCard({ local }: { local: LocalAi | null }): ReactNode {
  const [cap, setCap] = useState<LocalCapability>(local?.capability ?? { state: 'api_missing' });
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempts, setAttempts] = useState(0);
  useEffect(() => { if (local) void local.refreshCapability().then(setCap); }, [local]);
  const left = attempts < MAX_LOCAL_SETUP_ATTEMPTS;
  const canArm = local !== null && left && (cap.state === 'downloadable' || cap.state === 'downloading');
  // F26: after a failed set-up (or an availability error) the user may try again: the capability is
  // re-read first, and set-up runs again only if Chrome then permits it. Bounded by MAX attempts.
  const canRetry = local !== null && left && cap.state === 'error';
  const arm = (l: LocalAi): Promise<void> => {
    setAttempts((n) => n + 1);
    return l.arm((p) => setProgress(p)).then(setCap, () => setCap({ state: 'error', message: 'arm_failed' }));
  };
  return (
    <section className="sd-card sd-panel__settings" aria-label="On-device AI status">
      <p>{CAP_TEXT[cap.state]}</p>
      {progress !== null && cap.state !== 'available' ? <p className="sd-muted" role="status">Download: {Math.round(progress * 100)}%</p> : null}
      {canArm ? (
        <button type="button" className="sd-button" disabled={busy} onClick={() => {
          setBusy(true);
          void arm(local).finally(() => setBusy(false));
        }}>Set up on-device AI</button>
      ) : null}
      {canRetry ? (
        <button type="button" className="sd-button sd-button--secondary" disabled={busy} onClick={() => {
          setBusy(true);
          void (async () => {
            let now: LocalCapability;
            try { now = await local.refreshCapability(); } catch { now = { state: 'error', message: 'availability_failed' }; }
            if (now.state === 'downloadable' || now.state === 'downloading') await arm(local);
            else setCap(now);
          })().finally(() => setBusy(false));
        }}>Try again</button>
      ) : null}
      {busy ? <p className="sd-muted" role="status">Setting up on-device AI… If the download stops (for example, you go offline), Square Deal keeps using rules only and you can try again.</p> : null}
      {!left && cap.state !== 'available' ? <p className="sd-muted" role="status">Set-up was tried {MAX_LOCAL_SETUP_ATTEMPTS} times in this panel session and didn&rsquo;t finish. Square Deal uses rules only; close and reopen the panel to try again.</p> : null}
      {canArm ? <p className="sd-muted">Setting it up asks Chrome to download its built-in model; Chrome, not Square Deal, contacts Google for that. Square Deal&rsquo;s own pages are blocked from sending network requests.</p> : null}
    </section>
  );
}

/**
 * F13/F32: what this check observed as selected — never what Square Deal did (it changes nothing on
 * the page). A suggested switch counts as done only when the page shows it selected at a different
 * revision than the one the suggestion was made at.
 */
export function selectionText(sel: SelectionCheck): string | null {
  if (sel.status === 'confirmed' && sel.suggested) return `Selected on the page in this check: ${sel.suggested.label}, the option suggested before. Square Deal didn’t change anything; it only read the page.`;
  if (sel.status === 'not_observed' && sel.suggested) {
    return sel.observed
      ? `The suggested option (${sel.suggested.label}) is not shown as selected on the page in this check; ${sel.observed.label} is.`
      : `The suggested option (${sel.suggested.label}) is not shown as selected on the page in this check: no single selected option was seen.`;
  }
  if (sel.status === 'changed') {
    return sel.observed ? `Selected on the page in this check: ${sel.observed.label}${sel.previous?.label ? ` (it was ${sel.previous.label} in the previous check)` : ''}.`
      : 'No single selected option was seen on the page in this check.';
  }
  return null;
}
function SelectionNote({ sel }: { sel: SelectionCheck }): ReactNode {
  const t = selectionText(sel);
  return t ? <p className="sd-muted sd-panel__note" role="status" data-testid="selection-check" data-status={sel.status ?? ''}>{t}</p> : null;
}

function TabPicker({ target, onPick }: { target: TabTargetApi; onPick: () => void }): ReactNode {
  const [tabs, setTabs] = useState<TabChoice[] | null>(null);
  const [picked, setPicked] = useState<number | null>(target.picked);
  const refresh = (): void => { void target.listTabs().then(setTabs, () => setTabs([])); };
  useEffect(refresh, [target]);
  return (
    <section className="sd-card sd-panel__picker" aria-label="Choose a tab">
      <p className="sd-muted">Square Deal is open in its own tab, so it can&rsquo;t tell which page you mean. Choose the tab to check. Only page titles and site addresses are listed.</p>
      <div className="sd-field">
        <label htmlFor="sd-tab-pick">Tab to check</label>
        <select id="sd-tab-pick" value={picked === null ? '' : String(picked)} onChange={(e) => {
          const v = e.currentTarget.value === '' ? null : Number(e.currentTarget.value);
          target.picked = v; setPicked(v); onPick();
        }}>
          <option value="">Choose a tab…</option>
          {(tabs ?? []).map((t) => <option key={t.id} value={String(t.id)}>{t.title}{t.origin ? ` — ${t.origin}` : ''}</option>)}
        </select>
      </div>
      {tabs !== null && tabs.length === 0 ? <p className="sd-muted">No other tabs found in this window.</p> : null}
      <button type="button" className="sd-button sd-button--secondary" onClick={refresh}>Refresh tab list</button>
    </section>
  );
}

export { packInput, packTestsInput } from './pack-view.js';

type SaveState = { kind: 'idle' } | { kind: 'choosing' } | { kind: 'saving' } | { kind: 'saved'; count: number } | { kind: 'failed'; reason: string };

export { RECORDS_ERROR_TEXT } from './records-errors.js';

/** Two-click "Delete all records" (F33): crypto-erases the encrypted store, or empties the in-memory one. */
function DeleteAllRecords({ records, onDone, showProfilesNote }: { records: RecordStore; onDone: (msg: string) => void; showProfilesNote: boolean }): ReactNode {
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!pending) return <button type="button" className="sd-button sd-button--secondary" onClick={() => setPending(true)}>Delete all records</button>;
  return (
    <p>
      <span>Delete every saved record from this device? This can&rsquo;t be undone.{showProfilesNote ? <> Saved requirements are not affected (delete them under &ldquo;Saved requirements&rdquo;).</> : null}</span>{' '}
      <button type="button" className="sd-button" disabled={busy} onClick={() => {
        setBusy(true);
        records.deleteAll().then(
          () => onDone(records.persistence === 'encrypted' ? 'All records and their encryption key were deleted from this device.' : 'All records were deleted from this panel.'),
          (e: unknown) => onDone((e as { code?: unknown } | null)?.code === 'delete_blocked'
            ? 'The records and their key were cleared, but another open Square Deal page is still using the storage. Close it to finish.'
            : 'The records could not be deleted.'),
        ).finally(() => { setBusy(false); setPending(false); });
      }}>Delete all permanently</button>{' '}
      <button type="button" className="sd-button sd-button--secondary" disabled={busy} onClick={() => setPending(false)}>Keep</button>
    </p>
  );
}

export function App({ controller, local, privacy, target, records: initialRecords, recordsError: initialError = null, reopenRecords = null, clock, profiles = null, disarm = null, showOnPage = null, cancelStepLocal = null }: AppProps): ReactNode {
  const s = useController(controller);
  const events = useSyncExternalStore(privacy.subscribe, privacy.snapshot);
  const [intent, setIntent] = useState<Intent | null>(null);
  /** F11 per-purchase override: pre-fill from a saved revision (the user still confirms for this check). */
  const [prefill, setPrefill] = useState<{ key: string; draft: ReturnType<typeof draftFromIntent>; intentId: string; note: string; base: { revision: number; intent: Intent } } | null>(null);
  const prefillSeq = useRef(0);
  const applySaved = (rev: ProfileRevision): void => {
    prefillSeq.current += 1;
    setPrefill({
      key: `p${rev.n}.${prefillSeq.current}`, draft: draftFromIntent(rev.intent), intentId: `intent_saved_p${rev.n}`, base: { revision: rev.n, intent: rev.intent },
      note: `Filled in from your saved requirements (revision ${rev.n}). Review and confirm them for this check. Changes here apply to this check only and don’t change what is saved.`,
    });
  };
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  /** The last receipt saved in this session; kept across page changes (a receipt is its own locked snapshot). */
  const [receiptId, setReceiptId] = useState<string | null>(null);
  /** Bumped after any record change so "My subscriptions" re-reads the store. */
  const [recordsVersion, setRecordsVersion] = useState(0);
  const [{ store: inner, error: recordsError }, setStoreState] = useState<{ store: RecordStore; error: RecordsErrorCode | null }>({ store: initialRecords, error: initialError });
  const records = useMemo(() => observeRecords(inner, (c) => {
    setRecordsVersion((v) => v + 1);
    if (c.kind === 'deleted') setReceiptId((cur) => (cur === c.receiptId ? null : cur));
    if (c.kind === 'deleted_all') setReceiptId(null);
  }), [inner]);
  const [, setPickTick] = useState(0);
  const result = s.phase === 'ready' || s.phase === 'stale' ? s : null;
  const registry = useMemo(() => new Map((result?.evidence ?? []).map((e) => [e.id, e])), [result?.evidence]);
  /**
   * F29: the first capture of each page (sanitized URL) this panel saw in this session — the only
   * "initial observation" the preselected check may rely on. In memory only; gone when the panel closes.
   */
  const firstSeen = useRef(new Map<string, CaptureResult>());
  const findings = useMemo(() => {
    if (!result) return null;
    const url = result.capture.sanitizedUrl;
    if (!firstSeen.current.has(url)) firstSeen.current.set(url, result.capture);
    return scanPage({ capture: result.capture, offer: result.offer, firstCapture: firstSeen.current.get(url) ?? null });
  }, [result?.capture, result?.offer]);

  useEffect(() => { setSave({ kind: 'idle' }); }, [result?.capture.revision]);

  // F25: offered only while the shown result is current (phase ready, the page still at its revision).
  // F19 (WP8b): not once the checked page was left (nothing there can answer for this revision).
  const liveRevision = s.phase === 'ready' && s.unobserved !== true && controller.currentRevision === s.capture.revision ? s.capture.revision : null;
  const [showStatus, setShowStatus] = useState<string | null>(null);
  const showSeq = useRef(0);
  useEffect(() => { showSeq.current++; setShowStatus(null); }, [liveRevision]);
  const onShowOnPage = useCallback((ref: EvidenceRef): void => {
    const ev = registry.get(ref.evidenceId);
    if (!showOnPage || liveRevision === null || !ev || ev.revision !== liveRevision) return;
    const seq = ++showSeq.current;
    setShowStatus(null);
    void showOnPage.show({ revision: ev.revision, evidenceId: ev.id, quote: ref.quote }).then(
      (o) => { if (seq === showSeq.current) setShowStatus(SHOW_ON_PAGE_COPY[o]); },
      () => { if (seq === showSeq.current) setShowStatus(SHOW_ON_PAGE_COPY.unreachable); },
    );
  }, [showOnPage, liveRevision, registry]);
  const showHandler = showOnPage && liveRevision !== null ? onShowOnPage : undefined;

  const lane = localLane(s);
  // F21/F23: whether the user-imported pack was used for the shown result (null: nothing to say yet).
  // Re-render when the imported pack changes (the controller publishes state only for a shown result).
  const [, setPackTick] = useState(0);
  const imported = controller.importedPack;
  const importApplied = imported && result?.intent && s.phase === 'ready'
    ? result.packTests?.digest === imported.digest || result.packNotUsed?.digest === imported.digest
    : null;
  const note = modelNote(s);

  const [deleteAllNotice, setDeleteAllNotice] = useState<string | null>(null);
  const saveOptionLabel = (): string => {
    const optionId = result?.verify?.worlds[0]?.plan.optionId;
    return result?.offer.options.find((o) => o.id === optionId)?.label.trim() || 'Selected plan';
  };
  /** Step 4 button: open the F33 preview; nothing is written until the user saves the chosen fields. */
  const onSaveRecord = (): void => {
    if (!result || s.phase !== 'ready' || !result.verify || !result.intent) return;
    setDeleteAllNotice(null);
    setSave({ kind: 'choosing' });
  };
  const saveSelected = (sel: SaveSelection): void => {
    if (!result || s.phase !== 'ready' || !result.verify || !result.intent) return;
    const decision = result.verify;
    const confirmed = result.intent;
    const label = saveOptionLabel();
    setSave({ kind: 'saving' });
    void (async () => {
      try {
        const receipt = createReceiptRecord({
          receiptId: randomId('rcpt_'), createdAt: clock(), merchantLabel: result.offer.scope.merchantKey.slice(0, 120),
          planLabel: label.slice(0, 120), offer: result.offer, intent: confirmed, decision,
          observation: observationFrom(result.capture, sel), keepOffer: sel.keepOffer,
        });
        await records.saveReceipt(receipt, selectedEvidence(result.evidence, sel));
        setReceiptId(receipt.receiptId);
        setSave({ kind: 'saved', count: (await records.listReceiptIds()).length });
      } catch (e) {
        setSave({ kind: 'failed', reason: e instanceof Error && e.name === 'ReceiptInputError' ? 'this result can’t back a record (for example it has no modeled charges)' : 'the record could not be saved' });
      }
    })();
  };

  return (
    <div className="sd-root sd-panel">
      <div className="sd-panel__head">
        <span className="sd-badge">Private mode</span>
      </div>
      <LocalAiCard local={local} />
      <details className="sd-details sd-panel__pack-import" open={imported !== null}>
        <summary>Use a policy pack file (optional)</summary>
        <PackImport api={controller} applied={importApplied} onChange={() => setPackTick((n) => n + 1)} />
      </details>
      {profiles ? <SavedRequirements api={profiles} intent={intent} clock={clock} onUse={applySaved} /> : null}
      {target.mode === 'full_tab' ? <TabPicker target={target} onPick={() => setPickTick((n) => n + 1)} /> : null}
      {note ? <p className="sd-muted sd-panel__note" data-testid="model-note">On-device AI: {note}</p> : null}
      {showOnPage ? <p className="sd-muted sd-panel__note" role="status" data-testid="show-on-page-status">{showStatus ?? ''}</p> : null}
      {result ? <SelectionNote sel={result.selection} /> : null}
      <DecisionFlow
        capture={captureStatus(s)}
        offer={result?.offer ?? null}
        intent={intent}
        decision={result?.verify ?? null}
        exitPlan={result?.plan ?? null}
        total={result?.total ?? null}
        registry={registry}
        currentRevision={controller.currentRevision}
        local={lane}
        pack={packInput(result?.packTests, result?.packNotUsed)}
        packTests={packTestsInput(result?.packTests)}
        privacyEvents={events}
        onClearPrivacy={privacy.clear}
        clock={clock}
        cancelAt={result?.cancelAt ?? null}
        onCancelAtChange={(at) => controller.setCancelAt(at)}
        onCheckPage={() => { void controller.check(); }}
        onShowOnPage={showHandler}
        onAnswer={(field, value) => {
          if (!result?.verify) return;
          const v = clarificationView(result.verify, result.offer, result.intent ?? undefined);
          const label = v?.answers.find((a) => JSON.stringify(a.value) === JSON.stringify(value))?.label ?? String(value);
          void controller.answer(field, value, label);
        }}
        onIntentConfirmed={(i) => { setIntent(i); controller.setIntent(i); }}
        intentPrefill={prefill}
        {...(profiles ? { intentSaveNote: 'These apply to this check only; saving them as your default is a separate step.' } : {})}
        onSaveRecord={onSaveRecord}
        promiseTests={result?.promiseTests ?? null}
        consentReplay
        unavailable={result?.unavailable ?? null}
      />
      {/* F29 (step 1 notes) and F10 (step 3) render after the flow: DecisionFlow has no slot for them yet. */}
      {result ? (
        <ScanFindings findings={findings} stale={s.phase === 'stale'} registry={registry} currentRevision={controller.currentRevision} onShowOnPage={showHandler} />
      ) : null}
      {result && hasExitTerms(result.offer) ? (
        <ReversibilityMap offer={result.offer} intent={result.intent} now={result.verify?.computedAt ?? clock()} stale={s.phase === 'stale'} />
      ) : null}
      {result ? <Prominence capture={result.capture} offer={result.offer} stale={s.phase === 'stale'} pictureCapability={local?.pictureCapability} /> : null}
      {disarm && result ? <DisarmCard capture={result.capture} currentRevision={controller.currentRevision} api={disarm} /> : null}
      {result && result.verify ? <EvidenceHunter result={result} onUse={() => { void controller.previewSelection(); }} onConfirm={() => { void controller.applySelection(); }} onCancel={() => controller.cancelSelection()} /> : null}
      <section className="sd-card sd-panel__records" aria-label="Saved records">
        {records.persistence === 'ephemeral' && recordsError !== null ? (
          <p role="status" data-testid="records-ephemeral-reason">Encrypted on-device storage could not be used ({RECORDS_ERROR_TEXT[recordsError]}), so records are kept in this panel&rsquo;s memory only and are gone when it closes. Nothing is written to disk, encrypted or not.</p>
        ) : records.persistence === 'ephemeral' ? (
          <p className="sd-muted">Records are kept in this panel&rsquo;s memory only and are gone when it closes. Encrypted on-device storage stays off until it has been verified on your Chrome. Nothing is written to disk.</p>
        ) : <p className="sd-muted">Records are encrypted on this device.</p>}
        <p className="sd-muted" data-testid="records-not-authenticated">A record is your observation of the page, not a confirmation from the merchant. It is not independently authenticated.</p>
        {save.kind === 'choosing' && result && result.intent ? (
          <SaveRecordPreview capture={result.capture} evidence={result.evidence} offer={result.offer} intent={result.intent} optionLabel={saveOptionLabel()}
            busy={false} onSave={saveSelected} onCancel={() => setSave({ kind: 'idle' })} />
        ) : null}
        {save.kind === 'saved' ? <p role="status">Record saved ({save.count} in this session).</p> : null}
        {save.kind === 'failed' ? <p role="status">Not saved: {save.reason}.</p> : null}
        <DeleteAllRecords records={records} showProfilesNote={profiles !== null} onDone={(m) => {
          setDeleteAllNotice(m); setSave({ kind: 'idle' });
          if (reopenRecords && inner.persistence === 'encrypted') void reopenRecords().then(setStoreState, () => undefined);
        }} />
        {deleteAllNotice ? <p role="status">{deleteAllNotice}</p> : null}
      </section>
      {receiptId ? <ReceiptPanel key={receiptId} records={records} receiptId={receiptId} clock={clock} recheck={() => controller.recheck()} /> : null}
      <SubscriptionsLedger records={records} clock={clock} zone="UTC" version={recordsVersion} onOpen={(rid) => setReceiptId(rid)} />
      <details className="sd-card sd-details sd-panel__escape"><summary>Cancelling? See what this screen appears to be</summary><EscapeHatch key={receiptId ?? 'none'} reader={escapeHatchReader(target)} records={records} receiptId={receiptId} clock={clock} localClassify={cancelStepLocal ? (p) => cancelStepLocal.generate(p) : null} /></details>
    </div>
  );
}
