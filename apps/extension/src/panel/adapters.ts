/**
 * Real adapters from the panel controller's ports to the packages (lane A wiring). No UI here.
 *
 *  - extract: @sd/extract (rules → validate → merge → compile; N1 payload builder).
 *  - local:   GuardedLocalModel.generate(N1C_CANCEL_PROMPT / N7_CLASSIFY_PROMPT, payload) — the guard refuses before any
 *             model object exists when on-device AI is unavailable; never a cloud path.
 *  - capture: the capture orchestrator, on the tab chosen by a TabTarget resolved inside the user
 *             gesture (side panel: the active tab; full-tab fallback: the tab the user picked).
 * Errors shown to the user are fixed copy keyed by a typed code — never browser error strings,
 * which can contain page URLs.
 */
import type { CaptureResult, InferenceOutcome, Instant, SelectionResult } from '@sd/domain';
import { N1C_CANCEL_PROMPT, N1C_CancellationSchema, N7_CLASSIFY_PROMPT, type N1CCancellation, type N7Proposal, buildN1Payload, cancellationOnlyToProposal, compileOffer, mergeRulesAndModel, rulesClaims, rulesExtract, validateProposal } from '@sd/extract';
import type { CaptureOrchestrator, CaptureErrorCode } from '../capture/orchestrator.js';
import type { SelectionErrorCode, SelectionOrchestrator } from '../capture/selection-orchestrator.js';
import type { CapturePort, ExtractPort, LocalModelPort, SelectionPort } from './controller.js';

export const extractPort: ExtractPort = {
  rules: (c) => rulesExtract(c),
  validate: (p, c) => {
    // The on-device answer is cancellation-only (N1C); it is expanded over the rules' own option and
    // add-on labels (all their fields not_stated) and then validated exactly like a full N1 answer.
    const cancelOnly = N1C_CancellationSchema.safeParse(p);
    const proposal = cancelOnly.success ? cancellationOnlyToProposal(rulesExtract(c), cancelOnly.data) : p;
    if (proposal === null) return { proposal: null, rejected: [{ path: '$', reason: 'no_rules_options_for_cancellation_answer' }] };
    const v = validateProposal(proposal, c);
    return { proposal: v.proposal, rejected: v.rejected };
  },
  merge: (rules, model) => mergeRulesAndModel(rules, model),
  compile: (p, c, ctx) => compileOffer(p, c, ctx),
  modelPayload: (c) => buildN1Payload(c).records,
  claims: (c) => rulesClaims(c),
};

export function localModelPort(model: { generate(p: typeof N1C_CANCEL_PROMPT, payload: unknown): Promise<InferenceOutcome<N1CCancellation>> }): LocalModelPort {
  return { generate: (payload) => model.generate(N1C_CANCEL_PROMPT, payload) };
}

/** F36 × N7: the same guarded on-device model, cancel-step prompt (ONLY_ON_DEVICE; never a cloud path). */
export function cancelStepLocalPort(model: { generate(p: typeof N7_CLASSIFY_PROMPT, payload: unknown): Promise<InferenceOutcome<N7Proposal>> }): LocalModelPort {
  return { generate: (payload) => model.generate(N7_CLASSIFY_PROMPT, payload) };
}

export const CAPTURE_ERROR_COPY: Readonly<Record<CaptureErrorCode | 'no_tab', string>> = {
  no_tab: 'choose the tab you want to check first',
  inject_failed: 'Chrome didn’t let Square Deal read this tab (for example a Chrome page, the Web Store, or a tab you didn’t open Square Deal on)',
  no_response: 'the page didn’t answer — reload it and try again',
  invalid_response: 'the page reply wasn’t in the expected format, so it was ignored',
  request_mismatch: 'the page reply was for a different request, so it was ignored',
  superseded: 'a newer check was started',
  stale_revision: 'the page changed while it was being read — check it again',
};

export class PanelCaptureError extends Error {
  constructor(readonly code: keyof typeof CAPTURE_ERROR_COPY) { super(CAPTURE_ERROR_COPY[code]); this.name = 'PanelCaptureError'; }
}

/** Resolves the tab to read. Called synchronously from the click handler (user gesture). */
export type TabTarget = () => Promise<number | null>;

export function capturePort(orchestrator: Pick<CaptureOrchestrator, 'captureActiveTab' | 'onRevisionChanged'>, target: TabTarget): CapturePort {
  return {
    async capture(): Promise<CaptureResult> {
      const tabId = await target();
      if (tabId === null) throw new PanelCaptureError('no_tab');
      try { return await orchestrator.captureActiveTab(tabId); } catch (e) {
        const code = (e as { code?: unknown }).code;
        throw new PanelCaptureError(typeof code === 'string' && code in CAPTURE_ERROR_COPY ? code as CaptureErrorCode : 'no_response');
      }
    },
    onRevisionChanged: (cb) => orchestrator.onRevisionChanged((n) => cb(n.revision)),
  };
}

export const SELECTION_ERROR_COPY: Readonly<Record<SelectionErrorCode | 'no_tab', string>> = {
  no_tab: 'choose the tab you want to read first',
  inject_failed: 'Chrome didn\u2019t let Square Deal read this tab. On a real site, click the Square Deal toolbar button on that page first',
  no_response: 'the page didn\u2019t answer \u2014 reload it and try again',
  invalid_response: 'the page reply wasn\u2019t in the expected format, so it was ignored',
  request_mismatch: 'the page reply was for a different request, so it was ignored',
};

export class PanelSelectionError extends Error {
  constructor(readonly code: keyof typeof SELECTION_ERROR_COPY) { super(SELECTION_ERROR_COPY[code]); this.name = 'PanelSelectionError'; }
}

/** F08: read the user's selection from the same tab target the checks use (resolved in the click). */
export function selectionPort(orchestrator: Pick<SelectionOrchestrator, 'readSelection'>, target: TabTarget): SelectionPort {
  return {
    async read(want): Promise<SelectionResult> {
      const tabId = await target();
      if (tabId === null) throw new PanelSelectionError('no_tab');
      try { return await orchestrator.readSelection(tabId, want); } catch (e) {
        const code = (e as { code?: unknown }).code;
        throw new PanelSelectionError(typeof code === 'string' && code in SELECTION_ERROR_COPY ? code as SelectionErrorCode : 'no_response');
      }
    },
  };
}

/** Merchant key = the sanitized origin's host (no path, query or fragment). */
export function merchantKeyFor(c: CaptureResult): string {
  try { return new URL(c.sanitizedUrl).host.slice(0, 120) || 'unknown-merchant'; } catch { return 'unknown-merchant'; }
}

/** Origin only, for display (never a path). */
export function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try { const u = new URL(url); return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null; } catch { return null; }
}

/** Real time, second precision, UTC. */
export function nowInstant(d: Date = new Date()): Instant {
  return `${d.toISOString().slice(0, 19)}Z`;
}
