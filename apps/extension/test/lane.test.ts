/**
 * F40 (WP2): localLane() maps the controller's ACTUAL extraction summary to the provenance lane.
 * The device label only for an accepted on-device result; a cloud or unknown source — including a
 * non-local ok:true that slipped past the guard — is an explicit, named discard, never a silent
 * "Rules only". Guard refusals and other model failures stay "Rules only" (that is what ran).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { InferenceFailure, ResultSource } from '@sd/domain';
import { localLaneView } from '@sd/ui';
import { localLane } from '../src/panel/lane.js';
import type { ExtractionSummary, LocalOutcomeSummary, PanelState } from '../src/panel/controller.js';

const ready = (extraction: ExtractionSummary, phase: 'ready' | 'stale' = 'ready'): PanelState =>
  ({ phase, extraction } as unknown as PanelState); // localLane reads phase + extraction only
const summary = (local: LocalOutcomeSummary | null, accepted = false): ExtractionSummary => ({
  source: accepted ? 'on_device' : 'rules', modelOutcome: accepted ? 'accepted' : local ? 'failed' : 'not_attempted',
  modelFailure: null, rejectedModelFields: 0, local,
});
const label = (s: PanelState): string => localLaneView(localLane(s)).label;

describe('localLane mapping (F40)', () => {
  it('accepted on-device result → device label with its duration', () => {
    const lane = localLane(ready(summary({ ok: true, source: 'on_device', durationMs: 640 }, true)));
    expect(lane).toEqual({ kind: 'inference', outcome: { ok: true, source: 'on_device', durationMs: 640 } });
    expect(localLaneView(lane).label).toBe('Gemini Nano on this device');
  });

  it("SDK said 'in_cloud' (guard discarded it) → 'Cloud — not expected here', not 'Rules only'", () => {
    const s = ready(summary({ ok: false, source: 'in_cloud', reason: 'source_mismatch' }));
    expect(localLane(s)).toEqual({ kind: 'inference', outcome: { ok: false, source: 'in_cloud', reason: 'source_mismatch' } });
    expect(label(s)).toBe('Cloud — not expected here');
    expect(localLaneView(localLane(s)).detail).toMatch(/discarded; what you see comes from fixed rules only/);
  });

  it("SDK source undefined (guard reports 'unknown') → 'Unknown source', not 'Rules only'", () => {
    expect(label(ready(summary({ ok: false, source: 'unknown', reason: 'source_mismatch' })))).toBe('Unknown source');
  });

  it('a non-local ok:true that bypassed the guard is still a named discard (defence in depth)', () => {
    expect(label(ready(summary({ ok: true, source: 'in_cloud', durationMs: 5 })))).toBe('Cloud — not expected here');
    expect(label(ready(summary({ ok: true, source: 'unknown', durationMs: 5 })))).toBe('Unknown source');
    expect(label(ready(summary({ ok: true, source: 'unavailable', durationMs: 5 })))).toBe('Unknown source');
  });

  it('the same holds on a stale result', () => {
    expect(label(ready(summary({ ok: false, source: 'in_cloud', reason: 'source_mismatch' }), 'stale'))).toBe('Cloud — not expected here');
  });

  it('guard refusal, timeout, invalid output, no model call → "Rules only" (the model did not produce anything used)', () => {
    expect(label(ready(summary({ ok: false, source: 'unavailable', reason: 'capability_missing' })))).toBe('Rules only');
    expect(label(ready(summary({ ok: false, source: 'unknown', reason: 'timeout' })))).toBe('Rules only');
    expect(label(ready(summary({ ok: false, source: 'on_device', reason: 'invalid_output' })))).toBe('Rules only');
    expect(label(ready(summary(null)))).toBe('Rules only');
    // on_device ok:true whose proposal failed validation (modelOutcome 'failed') → rules produced the result.
    expect(label(ready(summary({ ok: true, source: 'on_device', durationMs: 9 }, false)))).toBe('Rules only');
  });

  it('property: no non-on_device local source ever yields a device label from the panel mapping', () => {
    const sources: ResultSource[] = ['in_cloud', 'rules', 'unavailable', 'unknown'];
    const reasons: InferenceFailure[] = ['capability_missing', 'model_unavailable', 'source_mismatch', 'invalid_output', 'timeout', 'stale', 'input_too_large', 'sdk_error'];
    fc.assert(fc.property(fc.constantFrom(...sources), fc.boolean(), fc.constantFrom(...reasons), fc.boolean(), fc.constantFrom<'ready' | 'stale'>('ready', 'stale'), (source, ok, reason, claimAccepted, phase) => {
      const local: LocalOutcomeSummary = ok ? { ok, source, durationMs: 1 } : { ok, source, reason };
      // Even a contradictory summary that claims acceptance cannot produce the device label.
      const v = localLaneView(localLane(ready(summary(local, claimAccepted), phase)));
      expect(v.tone).not.toBe('device');
      expect(v.label).not.toMatch(/on this device|Gemini Nano/i);
    }), { numRuns: 1000 });
  });
});
