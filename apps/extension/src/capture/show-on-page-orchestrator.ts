/**
 * Panel-side F25 "Show on page" (ADR-005). No UI, no network, no storage, no injection.
 *
 *  show(tabId, { revision, evidenceId, quote })
 *    1. builds a strict `sd.showOnPage` request (validated before sending: fail closed);
 *    2. sends it to frame 0 of the tab the latest check read (the caller binds the tab, like F32);
 *       it does NOT inject content.js: a tab whose document was replaced has no listener, and that
 *       is reported as `unreachable`, never retried on whatever is there now;
 *    3. validates the reply with ShowOnPageResultSchema (status only, no page text).
 */
import './jitless.js'; // first: before @sd/domain constructs any schema
import { ShowOnPageRequestSchema, ShowOnPageResultSchema, type ShowOnPageRequest, type ShowOnPageStatus } from '@sd/domain';

export type ShowOnPageMessenger = (tabId: number, message: ShowOnPageRequest) => Promise<unknown>;
/** The content script's status, or `unreachable` (no tab, no listener, invalid request or reply). */
export type ShowOnPageOutcome = ShowOnPageStatus | 'unreachable';
export type ShowOnPageInput = { revision: string; evidenceId: string; quote: string };

export interface ShowOnPageOrchestrator {
  show(tabId: number | null, input: ShowOnPageInput): Promise<ShowOnPageOutcome>;
}

export function createShowOnPageOrchestrator(send: ShowOnPageMessenger): ShowOnPageOrchestrator {
  return {
    async show(tabId, input) {
      if (tabId === null) return 'unreachable';
      const req = ShowOnPageRequestSchema.safeParse({ type: 'sd.showOnPage', revision: input.revision, evidenceId: input.evidenceId, quote: input.quote });
      if (!req.success) return 'unreachable';
      let raw: unknown;
      try { raw = await send(tabId, req.data); } catch { return 'unreachable'; }
      const parsed = ShowOnPageResultSchema.safeParse(raw);
      return parsed.success ? parsed.data.status : 'unreachable';
    },
  };
}
