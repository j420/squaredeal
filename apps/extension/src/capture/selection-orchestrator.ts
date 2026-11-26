/**
 * Panel-side F08 selection read (ADR-005). No UI, no network, no storage.
 *
 *  readSelection(tabId, want)
 *    1. injects the same content.js into the top frame only (chrome.scripting.executeScript, files
 *       only), relying on the user gesture's activeTab grant — the panel never opens, fetches or
 *       navigates to any URL, and no model chooses a destination;
 *    2. sends a strict `sd.captureSelection` request (requestId + `want` enum only) to frame 0;
 *    3. validates the reply with SelectionResultSchema and the echoed requestId (fail closed).
 * The reply carries text only when the user had a visible selection (status 'ok').
 */
import './jitless.js'; // first: before @sd/domain constructs any schema
import { SelectionResultSchema, type SelectionRequest, type SelectionResult } from '@sd/domain';
import { CONTENT_SCRIPT_FILE } from './orchestrator.js';

export type SelectionMessenger = (tabId: number, message: SelectionRequest) => Promise<unknown>;
export type SelectionErrorCode = 'inject_failed' | 'no_response' | 'invalid_response' | 'request_mismatch';

export class SelectionError extends Error {
  constructor(readonly code: SelectionErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'SelectionError';
  }
}

export interface SelectionOrchestrator {
  readSelection(tabId: number, want: SelectionRequest['want']): Promise<SelectionResult>;
}

function newRequestId(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return `req_${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
}

export function createSelectionOrchestrator(send: SelectionMessenger): SelectionOrchestrator {
  return {
    async readSelection(tabId, want) {
      try {
        await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: [CONTENT_SCRIPT_FILE] });
      } catch (e) {
        throw new SelectionError('inject_failed', e instanceof Error ? e.message : String(e));
      }
      const req: SelectionRequest = { type: 'sd.captureSelection', requestId: newRequestId(), want };
      let raw: unknown;
      try { raw = await send(tabId, req); } catch (e) {
        throw new SelectionError('no_response', e instanceof Error ? e.message : String(e));
      }
      if (raw === undefined || raw === null) throw new SelectionError('no_response', 'content script did not answer');
      const parsed = SelectionResultSchema.safeParse(raw);
      if (!parsed.success) throw new SelectionError('invalid_response', parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') || 'not a SelectionResult');
      if (parsed.data.requestId !== req.requestId) throw new SelectionError('request_mismatch', 'reply is for a different request');
      if (want === 'page_context' && parsed.data.selection !== null) throw new SelectionError('invalid_response', 'page context reply carried text');
      return parsed.data;
    },
  };
}
