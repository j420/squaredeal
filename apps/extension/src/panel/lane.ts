/**
 * Local-lane provenance for the side panel (extracted from App.tsx so WP2/F40 can extend and test the
 * mapping without touching the hot App.tsx file).
 *
 * Provenance comes from the ACTUAL extraction: the device label is shown only for an accepted
 * on-device result. Anything else (rules, failed model, unknown source) maps to rules.
 */
import type { LocalLaneInput } from '@sd/ui';
import type { PanelState } from './controller.js';

export function localLane(s: PanelState): LocalLaneInput {
  if (s.phase !== 'ready' && s.phase !== 'stale') return s.phase === 'extracting' ? { kind: 'running' } : { kind: 'not_run' };
  const x = s.extraction;
  if (x.source === 'on_device' && x.modelOutcome === 'accepted' && x.local?.ok && x.local.source === 'on_device') {
    return { kind: 'inference', outcome: { ok: true, source: 'on_device', ...(x.local.durationMs !== undefined ? { durationMs: x.local.durationMs } : {}) } };
  }
  return { kind: 'rules' };
}
