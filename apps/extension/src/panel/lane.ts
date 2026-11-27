/**
 * F40: the "On this device" provenance lane, from the ACTUAL extraction outcome (pure; no I/O).
 * Extracted from App.tsx (WP2) so the mapping is unit- and property-tested on its own.
 *
 *  - The device label only for an accepted on-device result whose adapter outcome says on_device.
 *  - A result the adapter reported (or would have reported) from anywhere else — a cloud source,
 *    an undefined/unknown source, or a non-local result that slipped past the guard with ok:true —
 *    is shown as an explicit discard ("Cloud — not expected here" / "Unknown source"), never as a
 *    silent "Rules only" and never with the device label.
 *  - The model not running at all (guard refusal, language, timeouts, invalid output) stays
 *    "Rules only": that is what produced the result.
 */
import type { LocalLaneInput } from '@sd/ui';
import type { PanelState } from './controller.js';

export function localLane(s: PanelState): LocalLaneInput {
  if (s.phase !== 'ready' && s.phase !== 'stale') return s.phase === 'extracting' ? { kind: 'running' } : { kind: 'not_run' };
  const x = s.extraction;
  if (x.source === 'on_device' && x.modelOutcome === 'accepted' && x.local?.ok && x.local.source === 'on_device') {
    return { kind: 'inference', outcome: { ok: true, source: 'on_device', ...(x.local.durationMs !== undefined ? { durationMs: x.local.durationMs } : {}) } };
  }
  const l = x.local;
  // Discarded for its source: the controller used none of it (rules only), and the lane says why.
  if (l && l.source !== 'on_device' && (l.ok || l.reason === 'source_mismatch' || l.source === 'in_cloud')) {
    return { kind: 'inference', outcome: { ok: false, source: l.source, reason: 'source_mismatch' } };
  }
  return { kind: 'rules' };
}
