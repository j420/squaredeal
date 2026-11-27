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
import type { InferenceFailure } from '@sd/domain';
import { localLaneView, type LocalLaneInput } from '@sd/ui';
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

/** Fixed note for a page the local model was not asked about because of its language (ADR-006). */
export const LANGUAGE_NOTE = 'Not used: this page isn’t marked as English, and the on-device model reads English pages only in this version. Results come from fixed rules only.';

/**
 * F40: the panel's "On-device AI: …" note — why the model's answer was NOT used, whenever the model
 * failed or was skipped, so a failure is never a silent rules-only result. Covers adapter failures
 * (timeout, SDK error, invalid JSON, …), an on-device answer that our own validator rejected
 * (local.ok but modelOutcome 'failed'), a non-local source, and an unsupported page language.
 * null while nothing was attempted for another reason, or when the model's result was used.
 */
export function modelNote(s: PanelState): string | null {
  if (s.phase !== 'ready' && s.phase !== 'stale') return null;
  const x = s.extraction;
  if (x.modelOutcome === 'not_attempted') return x.modelFailure === 'language_not_supported' ? LANGUAGE_NOTE : null;
  if (x.modelOutcome !== 'failed') return null;
  const l = x.local;
  if (!l) return localLaneView({ kind: 'inference', outcome: { ok: false, source: 'unknown' } }).detail;
  if (!l.ok) return localLaneView({ kind: 'inference', outcome: { ok: false, source: l.source, ...(l.reason ? { reason: l.reason } : {}) } }).detail;
  // The adapter returned an answer, but it was not used: either it was not from this device, or
  // the evidence validator rejected every field of it.
  const reason: InferenceFailure = l.source === 'on_device' ? 'invalid_output' : 'source_mismatch';
  return localLaneView({ kind: 'inference', outcome: { ok: false, source: l.source, reason } }).detail;
}
