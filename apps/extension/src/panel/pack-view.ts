/**
 * Pack view mapping shared by the extension panel and the web preview (moved from App.tsx so the
 * preview can import it without the panel's App): controller pack state → @sd/ui inputs.
 */
import type { PackInput, PackTestsInput } from '@sd/ui';
import type { PackNotUsed, PackTests } from './controller.js';

/**
 * Pack identity for the provenance strip: when the pack's tests ran on this offer, or (F26) when a
 * pack for this offer was not used because it is out of date — then labelled as such, never as used.
 */
export function packInput(t: PackTests | null | undefined, notUsed?: PackNotUsed | null): PackInput {
  if (!t && notUsed) {
    return {
      packId: notUsed.packId, version: notUsed.version, trust: notUsed.trust, digest: notUsed.digest, provider: notUsed.provider,
      ...(notUsed.tooling !== undefined ? { tooling: notUsed.tooling } : {}),
      builtAt: notUsed.builtAt, validTo: notUsed.validTo, now: notUsed.now, notUsed: notUsed.reason,
    };
  }
  return t ? {
    packId: t.packId, version: t.version, trust: t.trust, digest: t.digest, provider: t.provider, ...(t.tooling !== undefined ? { tooling: t.tooling } : {}),
    // F26: pack age, aged by the controller clock the tests ran at.
    builtAt: t.builtAt, ...(t.validTo !== undefined ? { validTo: t.validTo } : {}), now: t.now,
  } : null;
}
/** The pack tests list for the Crash test (packToEngineHints output, unchanged). */
export function packTestsInput(t: PackTests | null | undefined): PackTestsInput {
  return t ? { packId: t.packId, version: t.version, trust: t.trust, provider: t.provider, ...(t.tooling !== undefined ? { tooling: t.tooling } : {}), candidates: t.hints.candidates, material: t.hints.material, baseline: { ...t.hints.baseline, state: t.hints.state, exitState: t.hints.exitState } } : null;
}

