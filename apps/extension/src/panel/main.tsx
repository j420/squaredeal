/**
 * Panel entry. boot.js MUST stay the first import (Zod jitless + egress hardening).
 * Wires the real packages: capture orchestrator, @sd/extract, GuardedLocalModel (ONLY_ON_DEVICE,
 * guard first), pure engine via PanelController, @sd/ui DecisionFlow, @sd/records (in-memory).
 */
import { onEgressBlocked } from './boot.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GuardedLocalModel, checkImageCapability } from '@sd/ai-local';
import { N1_EXTRACT_PROMPT } from '@sd/extract';
import { EphemeralRecordStore, RecordsError, openProfileStore, openRecordsWithFallback, resetProfileStorage, type ProfileStore, type RecordStore, type RecordsErrorCode } from '@sd/records';
import '@sd/ui/ui.css';
import './panel.css';
import { CONTENT_SCRIPT_FILE, createCaptureOrchestrator } from '../capture/orchestrator.js';
import { createActionOrchestrator } from '../capture/action-orchestrator.js';
import { createSelectionOrchestrator } from '../capture/selection-orchestrator.js';
import { createShowOnPageOrchestrator } from '../capture/show-on-page-orchestrator.js';
import { FIREBASE_CONFIG } from './config.js';
import { PanelController, type CapturePort, type LocalModelPort } from './controller.js';
import { revisionNoticeAction } from './page-left-filter.js';
import { loadBundledPackStatus } from './bundled-pack.js';
import { meteredLocalPort } from './metered-local.js';
import { cancelStepLocalPort, capturePort, extractPort, localModelPort, merchantKeyFor, nowInstant, originOf, selectionPort } from './adapters.js';
import { App, PrivacyLog, type LocalAi, type ProfilesApi, type ShowOnPageApi, type TabChoice, type TabTargetApi } from './App.js';
import type { DisarmApi } from './DisarmCard.js';

/** Build-time constant (build.mjs): exact demo-store origins, the same list content.js uses. */
declare const __SD_DEMO_STORE_ORIGINS__: readonly string[];
/** Build-time constant (build.mjs): true only in the TEST build; the fake below is compiled out elsewhere. */
declare const __SD_TEST_FAKE_LOCAL__: boolean;

/** Build-time constant (build.mjs): F33 encrypted records — 'off' by default in every build. */
declare const __SD_RECORDS_PERSIST__: 'off' | 'opt-in' | 'on';

/**
 * F33 (WP2): records live in memory only unless the build turns encrypted persistence on (owner G4,
 * not done) or — TEST build only — the page was opened with `?sdPersistRecords=1` by an e2e spec.
 * When on, openRecordsWithFallback never degrades to plaintext: any failure gives the ephemeral
 * store, and the panel then shows its in-memory copy.
 */
async function openRecords(): Promise<{ store: RecordStore; error: RecordsErrorCode | null }> {
  const flag = typeof __SD_RECORDS_PERSIST__ === 'undefined' ? 'off' : __SD_RECORDS_PERSIST__;
  const on = flag === 'on' || (flag === 'opt-in' && new URL(document.URL).searchParams.get('sdPersistRecords') === '1'); // read-only
  if (!on) return { store: new EphemeralRecordStore('real'), error: null };
  // Requested but unavailable: ephemeral only (never plaintext), and the typed code is shown in words.
  const r = await openRecordsWithFallback({ db: 'sd-private' });
  return { store: r.store, error: r.error ? r.error.code : null };
}

/**
 * TEST BUILD ONLY: `panel.html?sdFakeLocal=<mode>` swaps the local port for the CI fake adapter
 * (never a usable result; see test-pages/fake-local-port.ts) and says so on the page.
 */
async function testBuildFakeLocal(onEvent: PrivacyLog['push']): Promise<LocalModelPort | null> {
  if (typeof __SD_TEST_FAKE_LOCAL__ === 'undefined' || !__SD_TEST_FAKE_LOCAL__) return null;
  // No switch on the page → no import at all (the panel mounts as fast as without this hook).
  if (!new URL(document.URL).searchParams.has('sdFakeLocal')) return null; // read-only
  const fake = await import('../../test-pages/fake-local-port.js');
  const cfg = fake.parseFakeLocal(new URL(document.URL).search) // read-only; no navigation;
  if (!cfg) return null;
  const note = document.createElement('p');
  note.setAttribute('role', 'note');
  note.className = 'sd-test-fake-banner';
  note.textContent = `${fake.FAKE_LOCAL_BANNER} (mode: ${cfg.mode})`;
  document.body.prepend(note);
  return fake.makeFakeSdkResultPort(cfg.mode, cfg.delayMs, onEvent);
}

async function main(): Promise<void> {
  const root = document.getElementById('root');
  if (!root) throw new Error('panel root missing');

  const privacy = new PrivacyLog();
  // F39: CSP violations on this page → 'egress_blocked' (directive name only; see boot.ts).
  onEgressBlocked(privacy.push);
  const model = new GuardedLocalModel({ firebaseConfig: FIREBASE_CONFIG, onEvent: privacy.push });
  const local: LocalAi = {
    get capability() { return model.capability; },
    refreshCapability: () => model.refreshCapability(),
    arm: (onProgress) => model.arm(N1_EXTRACT_PROMPT, onProgress),
    pictureCapability: () => checkImageCapability(),
  };

  // Side panel: chrome.tabs.getCurrent() is undefined. Opened as a tab: it is this tab.
  const own = await chrome.tabs.getCurrent();
  const ownId = own?.id ?? null;
  const target: TabTargetApi = {
    mode: ownId === null ? 'side_panel' : 'full_tab',
    picked: null,
    async listTabs(): Promise<TabChoice[]> {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      return tabs.flatMap((t) => (t.id === undefined || t.id === ownId ? [] : [{
        id: t.id, title: (t.title ?? '').slice(0, 80) || 'Untitled tab', origin: originOf(t.url),
      }]));
    },
  };
  const resolveTab = async (): Promise<number | null> => {
    if (target.mode === 'full_tab') return target.picked;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id ?? null;
  };

  const orchestrator = createCaptureOrchestrator((t, m) => chrome.tabs.sendMessage(t, m, { frameId: 0 }));
  /** The tab the latest check read (F32 actions bind to it, never to whatever tab is active later). */
  let capturedTab: number | null = null;
  const captureTarget = async (): Promise<number | null> => { const t = await resolveTab(); capturedTab = t; return t; };
  // F08: same tab target, same content script, top frame only; reads the user's own selection.
  const selection = createSelectionOrchestrator((t, m) => chrome.tabs.sendMessage(t, m, { frameId: 0 }));
  // F01/F23: the bundled pack, re-validated now by the shared importer (null → no pack tests).
  // F26: an expired pack keeps only its identity (shown as out of date); none of its tests are applied.
  const packs = await loadBundledPackStatus(nowInstant()).catch(() => ({ pack: null, expired: null }));
  // F19 × F08: a page-left notice (pagehide) interrupts a check in flight but keeps a finished
  // result, which is then marked as no longer observed (WP8b, ADR-0012) — never silently current.
  const baseCapture = capturePort(orchestrator, captureTarget);
  let controllerRef: PanelController | null = null;
  const capture: CapturePort = {
    capture: () => baseCapture.capture(),
    onRevisionChanged: (cb) => baseCapture.onRevisionChanged((rev) => {
      const accepted = capturedTab === null ? null : orchestrator.acceptedRevision(capturedTab);
      const action = revisionNoticeAction(rev, accepted, controllerRef?.state.phase ?? 'idle');
      if (action === 'forward') cb(rev);
      else if (action === 'mark_unobserved') controllerRef?.markUnobserved();
    }),
  };
  const controller = new PanelController({
    capture,
    extract: extractPort,
    // F39: every local call is metered (source + byte sizes per field; never content).
    local: meteredLocalPort((await testBuildFakeLocal(privacy.push)) ?? localModelPort(model), privacy.push),
    now: () => nowInstant(),
    merchantKeyFor,
    selection: selectionPort(selection, resolveTab),
    pack: packs.pack,
    expiredPack: packs.expired,
  });
  controllerRef = controller;
  // F36 × N7: same guarded model (ONLY_ON_DEVICE, capability guard), metered like N1 (sizes only, never content).
  const cancelStepLocal = meteredLocalPort(cancelStepLocalPort(model), privacy.push);
  // Encrypted persistence is not switched on until verified on the owner's Chrome (records report §7):
  // by default records live in memory only and the UI says so. Never plaintext on disk.
  const records = await openRecords();
  const reopenRecords = records.store.persistence === 'encrypted' ? openRecords : null;
  // F11: saved requirements exist only where encrypted persistence is on and working (never plaintext).
  // An unusable profile store is shown as failed (typed reason) with a keyless reset; never plaintext.
  let profiles: ProfilesApi | null = null;
  // The build flag is a compile-time constant: with 'off' (release/control) this branch and the
  // profile store code are removed from the bundle (verify:release checks for 'sd-profile').
  if (__SD_RECORDS_PERSIST__ !== 'off' && records.store.persistence === 'encrypted') {
    const reopen = (): Promise<ProfileStore> => openProfileStore();
    try { profiles = { store: await openProfileStore(), reopen }; } catch (e) {
      profiles = { store: null, error: e instanceof RecordsError ? e.code : 'open_failed', resetKeyless: () => resetProfileStorage(), reopen };
    }
  }

  // F32: the content script is re-injected (idempotent) to learn the top frame's documentId, and the
  // action is sent to exactly that document; a navigated tab cannot receive it.
  const actions = createActionOrchestrator({
    locate: async (tabId) => {
      const [res] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: [CONTENT_SCRIPT_FILE] });
      return res?.documentId ?? null;
    },
    send: (tabId, documentId, msg) => chrome.tabs.sendMessage(tabId, msg, documentId ? { frameId: 0, documentId } : { frameId: 0 }),
  });
  const disarm: DisarmApi = {
    demoOrigins: __SD_DEMO_STORE_ORIGINS__, orchestrator: actions, capturedTab: () => capturedTab,
    // Raw tab URL (needs the activeTab/host grant the check already used); never sent anywhere.
    tabUrl: async (tabId) => (await chrome.tabs.get(tabId)).url ?? null,
  };

  // F25: read-only "Show on page", to frame 0 of the tab the latest check read (never the active tab).
  const shows = createShowOnPageOrchestrator((t, m) => chrome.tabs.sendMessage(t, m, { frameId: 0 }));
  const showOnPage: ShowOnPageApi = { show: (input) => shows.show(capturedTab, input) };

  createRoot(root).render(
    <StrictMode>
      <App controller={controller} local={local} privacy={privacy} target={target} records={records.store} recordsError={records.error} reopenRecords={reopenRecords} profiles={profiles} clock={() => nowInstant()} disarm={disarm} showOnPage={showOnPage} cancelStepLocal={cancelStepLocal} />
    </StrictMode>,
  );
}

void main();
