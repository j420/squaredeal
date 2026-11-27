/**
 * Square Deal content script (F19, F25 capture, F27 content half). Classic script, bundled as a
 * self-contained IIFE by apps/extension/content.build.mjs. NOT declared in the manifest: the
 * panel injects it into the top frame only, on a user click, via chrome.scripting.executeScript.
 *
 * Contract (ADR-005, packages/domain/src/capture.ts):
 *   panel → content : `sd.capture` (CaptureRequestSchema, strict)        → reply CaptureResult
 *   panel → content : `sd.captureSelection` (SelectionRequestSchema, strict; F08) → reply SelectionResult
 *                     (the user's own current selection only; see selection.ts)
 *   content → panel : `sd.revisionChanged` (RevisionChangedSchema) after a debounced mutation
 *                     changes the semantic revision, and once on `pagehide` (navigation, reload,
 *                     tab close or bfcache) with a page-left revision keyed to the last captured
 *                     revision (pageLeftRevision), so a check in flight or a shown result goes stale.
 *   panel → content : `sd.showOnPage` (ShowOnPageRequestSchema, strict; F25) → reply { status }
 *                     (read-only: sets the document Selection to the unique exact quote and scrolls
 *                     to it, only at the same revision; see show-on-page.ts)
 *   panel → content : `sd.disarm` (DisarmRequestSchema, strict; packages/domain/src/action.ts)
 *                     → reply `sd.actionObserved` (F32; handled entirely by ./action.ts).
 * Nothing else is accepted or sent. Messages are accepted only from this extension's own pages
 * (sender.id === runtime id AND sender.url on the extension origin). Deviation from the brief's
 * "no sender.tab" rule: ADR-004's fallback hosts the panel in a full extension TAB, which has a
 * sender.tab; requiring an extension-origin sender.url rejects every content script (whose url
 * is a web page) while still admitting that fallback.
 *
 * Privacy (T6): this world is NOT covered by the extension CSP. It performs no network I/O, no
 * navigation, no window.postMessage and no page-world injection (lint-banned in src/content/**,
 * bundle-scanned and canary-tested in tests/security/content-egress.spec.ts). Capture is
 * read-only. The single DOM write in this script is F32's token-gated untick/retick of one
 * checkbox on a demo-store origin, in ./action.ts (tests/security/disarm-*.spec.ts).
 */
import './jitless.js'; // first: before @sd/domain constructs any schema
import { CaptureRequestSchema, CaptureResultSchema, RevisionChangedSchema, SelectionRequestSchema, ShowOnPageRequestSchema, type CaptureResult } from '@sd/domain';
import { isExcludedDemoNode, snapshot } from './collect.js';
import { createActionModule } from './action.js';
import { readSelection } from './selection.js';
import { showOnPage } from './show-on-page.js';
import { docElement } from './dom.js';
import { pageLeftRevision } from './page-left.js';

/** Build-time constant (content.build.mjs `demoStoreOrigins`); [] unless the build names the store origin. */
declare const __SD_DEMO_STORE_ORIGINS__: readonly string[];
const SNAPSHOT_OPTS = { demoStoreOrigins: __SD_DEMO_STORE_ORIGINS__ };

const DEBOUNCE_MS = 300;
const MAX_WAIT_MS = 1500;
/**
 * Observer work cap (review M4). A full snapshot runs at most once per `interval`. The interval
 * starts at 1 s, doubles (up to 3 s) while rechecks find no semantic change (cosmetic churn such
 * as spinners or clocks), resets to 1 s when a change is found, and is never shorter than 10× the
 * last snapshot's cost, so observation stays under ~10% of the main thread on heavy pages.
 */
const MIN_INTERVAL_MS = 1000;
const MAX_INTERVAL_MS = 3000;
const COST_FACTOR = 10;

/** Symbol-keyed so a page cannot pre-empt installation by clobbering a string-named global. */
const INSTALLED = Symbol.for('squaredeal.capture.installed.v1');

function instantNow(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function install(): void {
  const g = globalThis as unknown as Record<symbol, unknown>;
  if (g[INSTALLED]) return;
  g[INSTALLED] = true;

  const ownOrigin = chrome.runtime.getURL('');
  let lastRevision: string | null = null;
  let observer: MutationObserver | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstPending = 0;
  let interval = MIN_INTERVAL_MS;
  let lastRun = -Infinity;

  const recheck = (): void => {
    timer = null; firstPending = 0;
    if (lastRevision === null) return;
    const t0 = performance.now();
    const rev = snapshot(document, SNAPSHOT_OPTS).revision;
    lastRun = performance.now();
    const changed = rev !== lastRevision;
    interval = changed ? MIN_INTERVAL_MS : Math.min(MAX_INTERVAL_MS, interval * 2);
    interval = Math.max(interval, (lastRun - t0) * COST_FACTOR);
    if (!changed) return;
    lastRevision = rev;
    const msg = RevisionChangedSchema.safeParse({ type: 'sd.revisionChanged', revision: rev });
    if (msg.success) chrome.runtime.sendMessage(msg.data).catch(() => undefined); // no listener → ignore
  };
  const schedule = (): void => {
    const now = performance.now();
    if (!firstPending) firstPending = now;
    if (timer) clearTimeout(timer);
    // Trailing debounce with a max wait (a continuously mutating page cannot starve it), but never
    // sooner than the work-cap interval after the previous snapshot.
    const due = Math.max(now + (now - firstPending >= MAX_WAIT_MS ? 0 : DEBOUNCE_MS), lastRun + interval);
    timer = setTimeout(recheck, due - now);
  };
  const onMutations = (records: MutationRecord[]): void => {
    // Mutations confined to excluded demo-store harness UI (e.g. its ticking clock) are ignored.
    if (records.every((r) => isExcludedDemoNode(document, r.target, SNAPSHOT_OPTS))) return;
    schedule();
  };
  const onChange = (): void => schedule();
  const startObserving = (): void => {
    if (observer) return;
    const root = docElement(document);
    if (!root) return;
    observer = new MutationObserver(onMutations);
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'inert', 'open', 'checked', 'selected', 'disabled', 'lang'] });
    // Checkbox/radio/select state changes are property changes that MutationObserver cannot see.
    EventTarget.prototype.addEventListener.call(document, 'change', onChange, true);
  };
  const stopObserving = (): void => {
    observer?.disconnect(); observer = null;
    if (timer) { clearTimeout(timer); timer = null; }
    EventTarget.prototype.removeEventListener.call(document, 'change', onChange, true);
  };
  // F19: leaving the captured document (navigation, reload, close, bfcache) invalidates what the
  // panel holds for it. Sent synchronously in the handler; no new permission. After this the
  // document reports nothing until it is captured again (a bfcache restore needs a new check).
  const onPageHide = (): void => {
    // Review fix (#4): a change still inside the debounce / work-cap window (timer pending, or
    // mutation records not yet delivered) is flushed now, synchronously and read-only. If the page
    // really changed, the REAL revision is sent; the panel forwards real changes in every phase, so
    // a shown result goes stale. Otherwise the page-left revision is sent as before.
    const pending = timer !== null || (observer?.takeRecords().some((r) => !isExcludedDemoNode(document, r.target, SNAPSHOT_OPTS)) ?? false);
    stopObserving();
    if (lastRevision === null) return;
    let revision = pageLeftRevision(lastRevision);
    if (pending) {
      try { const now = snapshot(document, SNAPSHOT_OPTS).revision; if (now !== lastRevision) revision = now; } catch { /* fail closed: page-left notice */ }
    }
    const msg = RevisionChangedSchema.safeParse({ type: 'sd.revisionChanged', revision });
    lastRevision = null;
    if (msg.success) chrome.runtime.sendMessage(msg.data).catch(() => undefined); // no listener → ignore
  };
  globalThis.addEventListener('pagehide', onPageHide);

  const action = createActionModule(document, SNAPSHOT_OPTS, () => Date.now(), instantNow);

  chrome.runtime.onMessage.addListener((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (r: unknown) => void) => {
    if (sender.id !== chrome.runtime.id || typeof sender.url !== 'string' || !sender.url.startsWith(ownOrigin)) return false;
    // F25: read-only; selects the unique exact quote for the same revision, or says why not.
    const showReq = ShowOnPageRequestSchema.safeParse(message);
    if (showReq.success) {
      let r: unknown;
      try { r = showOnPage(document, showReq.data, SNAPSHOT_OPTS); } catch { r = null; } // fail closed: no reply text
      sendResponse(r);
      return false;
    }
    const selReq = SelectionRequestSchema.safeParse(message);
    if (selReq.success) {
      const r = readSelection(document, selReq.data, SNAPSHOT_OPTS);
      if (r) sendResponse(r);
      return false;
    }
    const req = CaptureRequestSchema.safeParse(message);
    if (!req.success) {
      // F32: only a strictly valid sd.disarm reaches the action module's single DOM write.
      const pending = action.handle(message);
      if (!pending) return false;
      pending.then((r) => sendResponse(r), () => sendResponse(null));
      return true; // async reply
    }
    const snap = snapshot(document, { ...SNAPSHOT_OPTS, metrics: true }); // F41 metrics: the user capture only
    const result: CaptureResult = {
      type: 'sd.captureResult', requestId: req.data.requestId, sanitizedUrl: snap.sanitizedUrl, revision: snap.revision,
      capturedAt: instantNow(), language: snap.language, title: snap.title, snippets: snap.snippets, controls: snap.controls,
      coverage: snap.coverage,
    };
    const checked = CaptureResultSchema.safeParse(result);
    // An invalid self-produced result is a bug: answer null so the panel fails closed (invalid_response).
    sendResponse(checked.success ? checked.data : null);
    if (checked.success) { lastRevision = snap.revision; action.remember(snap); startObserving(); }
    return false;
  });
}

install();
