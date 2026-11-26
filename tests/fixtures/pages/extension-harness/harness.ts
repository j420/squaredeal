/**
 * TEST-ONLY harness page. Exercises the production orchestrator with the production binding the
 * panel is expected to use for TabMessenger: chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }).
 * Not part of any release build (content.build.mjs builds it only with --harness).
 */
import { createCaptureOrchestrator, CaptureError, type RevisionNotice } from '../../../../apps/extension/src/capture/orchestrator.js';

const orch = createCaptureOrchestrator((tabId, msg) => chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }));
const notices: RevisionNotice[] = [];
orch.onRevisionChanged((n) => notices.push(n));

/**
 * The document a tab shows: the URL without its fragment. Pages may rewrite their own fragment
 * with history.replaceState at any time (the fictional store keeps its state in `#s=…&t=…`), so the
 * test's `page.url()` and Chrome's tab URL can differ only there. Origin, path and query must match
 * exactly, and exactly one tab must match, so a different page or query is never picked.
 */
function withoutFragment(url: string): string {
  const u = new URL(url);
  u.hash = '';
  return u.href;
}

async function tabIdFor(url: string): Promise<number> {
  const want = withoutFragment(url);
  const tabs = (await chrome.tabs.query({})).filter((x) => x.url !== undefined && withoutFragment(x.url) === want);
  if (tabs.length !== 1 || tabs[0]?.id === undefined) throw new Error(`expected exactly one tab for ${url}, found ${tabs.length}`);
  return tabs[0].id;
}

const api = {
  tabIdFor,
  async capture(tabId: number): Promise<{ ok: true; result: unknown } | { ok: false; code: string; message: string }> {
    try { return { ok: true, result: await orch.captureActiveTab(tabId) }; } catch (e) {
      return e instanceof CaptureError ? { ok: false, code: e.code, message: e.message } : { ok: false, code: 'unexpected', message: String(e) };
    }
  },
  async captureTwiceConcurrently(tabId: number) {
    return Promise.all([api.capture(tabId), api.capture(tabId)]);
  },
  notices,
  acceptedRevision: (tabId: number) => orch.acceptedRevision(tabId),
};
(globalThis as unknown as { __sdCaptureHarness: typeof api }).__sdCaptureHarness = api;
document.title = 'capture-harness-ready';
