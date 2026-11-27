/**
 * F40 property (WP2): for any adapter outcome whose source is anything other than exactly
 * 'on_device' — every ResultSource, an undefined source, or an arbitrary string from a contract
 * drift — the local lane never carries the device label or device tone, whatever ok/reason say.
 * And an accepted on_device outcome always does (so the property is not vacuous).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { InferenceFailure, ResultSource } from '@sd/domain';
import { localLaneView } from '../src/index.js';

const FAILURES: InferenceFailure[] = ['capability_missing', 'model_unavailable', 'source_mismatch', 'invalid_output', 'timeout', 'stale', 'input_too_large', 'sdk_error'];
const nonDeviceSource = fc.oneof(
  fc.constantFrom<ResultSource | undefined>('in_cloud', 'rules', 'unavailable', 'unknown', undefined),
  fc.string().filter((s) => s !== 'on_device'),
);
const isDeviceLabelled = (v: ReturnType<typeof localLaneView>): boolean =>
  v.tone === 'device' || v.source === 'on_device' || /on this device/i.test(v.label) || /gemini nano/i.test(v.label);

describe('F40: no device label for a non-on_device source', () => {
  it('holds for every ok/reason/duration combination', () => {
    fc.assert(fc.property(nonDeviceSource, fc.boolean(), fc.option(fc.constantFrom(...FAILURES), { nil: undefined }), fc.option(fc.nat(100_000), { nil: undefined }), (source, ok, reason, durationMs) => {
      const outcome = { ok, source: source as ResultSource, ...(reason !== undefined ? { reason } : {}), ...(durationMs !== undefined ? { durationMs } : {}) };
      const v = localLaneView({ kind: 'inference', outcome });
      expect(isDeviceLabelled(v)).toBe(false);
      // A rules-sourced success is honestly "Rules only"; every other case is a warning.
      expect(v.tone).toBe(ok && source === 'rules' ? 'rules' : 'warning');
    }), { numRuns: 2000 });
  });

  it('a cloud source is always named as cloud, and a source_mismatch is always a named discard', () => {
    fc.assert(fc.property(fc.boolean(), fc.option(fc.constantFrom(...FAILURES), { nil: undefined }), (ok, reason) => {
      const v = localLaneView({ kind: 'inference', outcome: { ok, source: 'in_cloud', ...(reason !== undefined ? { reason } : {}) } });
      expect(v.label).toBe('Cloud — not expected here');
    }));
    fc.assert(fc.property(nonDeviceSource.filter((s) => s !== 'in_cloud'), (source) => {
      const v = localLaneView({ kind: 'inference', outcome: { ok: false, source: source as ResultSource, reason: 'source_mismatch' } });
      expect(v.label).toBe('Unknown source');
      expect(v.detail).toMatch(/discarded/);
    }));
  });

  it('control: an accepted on_device outcome is device-labelled', () => {
    fc.assert(fc.property(fc.option(fc.nat(100_000), { nil: undefined }), (durationMs) => {
      expect(isDeviceLabelled(localLaneView({ kind: 'inference', outcome: { ok: true, source: 'on_device', ...(durationMs !== undefined ? { durationMs } : {}) } }))).toBe(true);
    }));
  });
});
