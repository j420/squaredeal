/**
 * Panel-side capture orchestration (F19, ADR-005). No UI, no network, no storage.
 *
 *  captureActiveTab(tabId)
 *    1. injects content.js into the top frame (chrome.scripting.executeScript, files only —
 *       never `func`/page-world code), relying on the user gesture's activeTab grant;
 *    2. sends a strict `sd.capture` request to frame 0;
 *    3. validates the reply with CaptureResultSchema and the echoed requestId;
 *    4. rejects out-of-order replies (a newer capture for the same tab was started) and replies
 *       made stale by a `sd.revisionChanged` received from that tab after the request was sent
 *       whose revision differs from the reply's (fail closed: the caller re-captures).
 *  onRevisionChanged(cb)
 *    delivers validated `sd.revisionChanged` messages from the frame-0 content script of the tab
 *    most recently captured, when the revision differs from the last accepted capture.
 *
 * Panel→content messaging needs chrome.tabs.sendMessage, which the private-extension ESLint rule
 * bans together with tabs.create/update (any `chrome.tabs.*`). Rather than disable the ban, the
 * sender is injected (`TabMessenger`); the panel binds it to
 *   (tabId, msg) => chrome.tabs.sendMessage(tabId, msg, { frameId: 0 })
 * See docs/lanes/capture-report.md (lint-rule refinement request to the lead).
 */
import './jitless.js'; // first: before @sd/domain constructs any schema
import { CaptureResultSchema, RevisionChangedSchema, type CaptureRequest, type CaptureResult } from '@sd/domain';

export type TabMessenger = (tabId: number, message: CaptureRequest) => Promise<unknown>;
export type CaptureErrorCode = 'inject_failed' | 'no_response' | 'invalid_response' | 'request_mismatch' | 'superseded' | 'stale_revision';

export class CaptureError extends Error {
  constructor(readonly code: CaptureErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'CaptureError';
  }
}

export type RevisionNotice = { tabId: number; revision: string };

export interface CaptureOrchestrator {
  captureActiveTab(tabId: number): Promise<CaptureResult>;
  onRevisionChanged(cb: (n: RevisionNotice) => void): () => void;
  /** Revision of the last accepted capture for the tab, or null. */
  acceptedRevision(tabId: number): string | null;
  dispose(): void;
}

export const CONTENT_SCRIPT_FILE = 'content.js';

function newRequestId(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return `req_${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
}

type TabState = { seq: number; accepted: string | null; notices: { afterSeq: number; revision: string }[] };

export function createCaptureOrchestrator(send: TabMessenger): CaptureOrchestrator {
  const tabs = new Map<number, TabState>();
  const listeners = new Set<(n: RevisionNotice) => void>();
  let watchedTab: number | null = null;
  const state = (tabId: number): TabState => {
    let s = tabs.get(tabId);
    if (!s) { s = { seq: 0, accepted: null, notices: [] }; tabs.set(tabId, s); }
    return s;
  };

  const onMessage = (message: unknown, sender: chrome.runtime.MessageSender): void => {
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
    const tabId = sender.tab?.id;
    if (tabId === undefined || tabId !== watchedTab) return;
    const parsed = RevisionChangedSchema.safeParse(message);
    if (!parsed.success) return;
    const s = state(tabId);
    s.notices.push({ afterSeq: s.seq, revision: parsed.data.revision });
    if (s.notices.length > 32) s.notices.splice(0, s.notices.length - 32);
    if (parsed.data.revision === s.accepted) return;
    for (const cb of listeners) cb({ tabId, revision: parsed.data.revision });
  };
  chrome.runtime.onMessage.addListener(onMessage);

  return {
    async captureActiveTab(tabId: number): Promise<CaptureResult> {
      const s = state(tabId);
      const seq = ++s.seq;
      watchedTab = tabId;
      try {
        await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: [CONTENT_SCRIPT_FILE] });
      } catch (e) {
        throw new CaptureError('inject_failed', e instanceof Error ? e.message : String(e));
      }
      const req: CaptureRequest = { type: 'sd.capture', requestId: newRequestId() };
      let raw: unknown;
      try { raw = await send(tabId, req); } catch (e) {
        throw new CaptureError('no_response', e instanceof Error ? e.message : String(e));
      }
      if (raw === undefined) throw new CaptureError('no_response', 'content script did not answer');
      const parsed = CaptureResultSchema.safeParse(raw);
      if (!parsed.success) throw new CaptureError('invalid_response', parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') || 'not a CaptureResult');
      const result = parsed.data;
      if (result.requestId !== req.requestId) throw new CaptureError('request_mismatch', 'reply is for a different request');
      if (s.seq !== seq) throw new CaptureError('superseded', 'a newer capture for this tab was started');
      // Any revision notice that arrived after this request was issued and differs from the reply
      // means the page changed after (or while) it was captured.
      const later = s.notices.filter((n) => n.afterSeq >= seq && n.revision !== result.revision);
      if (later.length) throw new CaptureError('stale_revision', 'page changed after capture');
      s.accepted = result.revision;
      s.notices = [];
      return result;
    },
    onRevisionChanged(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    acceptedRevision: (tabId) => tabs.get(tabId)?.accepted ?? null,
    dispose() { chrome.runtime.onMessage.removeListener(onMessage); listeners.clear(); tabs.clear(); watchedTab = null; },
  };
}
