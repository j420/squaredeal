/**
 * F40: the "On this device" provenance lane, from the ACTUAL extraction outcome (pure; no I/O).
 * Extracted from App.tsx (WP2) so the mapping is unit- and property-tested on its own.
 *
 * The device label only for an accepted on-device result whose adapter outcome says on_device.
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
