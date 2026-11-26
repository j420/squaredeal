/**
 * Rules-only extraction port for the web preview: the same @sd/extract functions the extension
 * panel wires (apps/extension/src/panel/adapters.ts), minus the on-device model payload. The
 * preview has NO model of any kind: `local` is null in the controller, so the provenance strip
 * can only ever say "Rules only", derived from the actual extraction summary.
 */
import type { CaptureResult } from '@sd/domain';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '@sd/extract';
import type { ExtractPort } from '../../../extension/src/panel/controller.js';

export const rulesOnlyExtractPort: ExtractPort = {
  rules: (c) => rulesExtract(c),
  validate: (p, c) => { const v = validateProposal(p, c); return { proposal: v.proposal, rejected: v.rejected }; },
  merge: (rules, model) => mergeRulesAndModel(rules, model),
  compile: (p, c, ctx) => compileOffer(p, c, ctx),
  /** Never called: the preview controller has no local model. */
  modelPayload: () => null,
};

/** Merchant key = the sanitized origin's host (same rule as the extension panel). */
export function merchantKeyFor(c: CaptureResult): string {
  try { return new URL(c.sanitizedUrl).host.slice(0, 120) || 'unknown-merchant'; } catch { return 'unknown-merchant'; }
}
