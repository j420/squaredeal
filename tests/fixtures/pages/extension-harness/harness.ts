/**
 * TEST-ONLY harness page. Exercises the production orchestrator with the production binding the
 * panel is expected to use for TabMessenger: chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }).
 * Not part of any release build (content.build.mjs builds it only with --harness).
 */
import { createCaptureOrchestrator, CaptureError, type RevisionNotice } from '../../../../apps/extension/src/capture/orchestrator.js';

const orch = createCaptureOrchestrator((tabId, msg) => chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }));
const notices: RevisionNotice[] = [];
orch.onRevisionChanged((n) => notices.push(n));

async function tabIdFor(url: string): Promise<number> {
  const tabs = (await chrome.tabs.query({})).filter((x) => x.url === url);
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
