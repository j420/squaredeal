/**
 * TEST BUILD ONLY — CI fake local adapter, NOT real inference (WP2: F40, F19 e2e).
 *
 * Stands in for GuardedLocalModel.generate() when the panel is opened in the TEST build with
 * `?sdFakeLocal=<mode>`. It never runs a model and never returns a usable on-device result: every
 * mode is a result the panel must DISCARD. The outcomes are exactly what the real guard returns for
 * the matching SDK response (packages/ai-local/test/source-mismatch.browser-sdk.test.ts):
 *   in_cloud   SDK inferenceSource 'in_cloud' → { ok:false, reason:'source_mismatch', source:'in_cloud' }
 *   undefined  SDK inferenceSource undefined  → { ok:false, reason:'source_mismatch', source:'unknown' }
 *   bypass_in_cloud  a non-local ok:true as if the guard were bypassed (defence-in-depth check of the panel)
 *   timeout    the SDK call outlasted the prompt's timeout → { ok:false, reason:'timeout', source:'unknown' }
 *   sdk_error  the on-device prompt threw → { ok:false, reason:'sdk_error', source:'unknown' }
 *              (both verified for the guard in packages/ai-local/test/*.browser-sdk.test.ts; the
 *              guard emits NO 'run' event for these two, and neither does this fake)
 * plus, for the source modes, the same content-free 'run' event the guard emits. `sdFakeDelayMs` holds the call (F19: a
 * late result must be rejected after the page changed).
 *
 * Loaded by a dynamic import that build.mjs compiles in only for the TEST variant
 * (__SD_TEST_FAKE_LOCAL__); verify:release fails if its markers reach a release bundle.
 */
import type { InferenceOutcome } from '@sd/domain';
import type { LocalModelPort } from '../src/panel/controller.js';

export type FakeLocalMode = 'in_cloud' | 'undefined' | 'bypass_in_cloud' | 'timeout' | 'sdk_error';
export const FAKE_LOCAL_MODES: readonly FakeLocalMode[] = ['in_cloud', 'undefined', 'bypass_in_cloud', 'timeout', 'sdk_error'];
export const FAKE_LOCAL_BANNER = 'TEST BUILD — fake local adapter, not real inference';
type RunEvent = { type: 'run'; promptId: string; source: string; ok: boolean; durationMs: number; inputChars: number; at: number };

export function parseFakeLocal(search: string): { mode: FakeLocalMode; delayMs: number } | null {
  const q = new URLSearchParams(search);
  const mode = q.get('sdFakeLocal');
  if (!mode || !(FAKE_LOCAL_MODES as readonly string[]).includes(mode)) return null;
  const d = Number(q.get('sdFakeDelayMs') ?? '0');
  return { mode: mode as FakeLocalMode, delayMs: Number.isInteger(d) && d >= 0 && d <= 30_000 ? d : 0 };
}

export function makeFakeSdkResultPort(mode: FakeLocalMode, delayMs: number, onEvent: (e: RunEvent) => void, clock: () => number = () => performance.now()): LocalModelPort {
  return {
    async generate(payload: unknown): Promise<InferenceOutcome<unknown>> {
      const t0 = clock();
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      const inputChars = JSON.stringify({ untrusted_records: payload }).length;
      const durationMs = Math.round(clock() - t0);
      if (mode === 'timeout') return { ok: false, reason: 'timeout', source: 'unknown', detail: 'Error' };
      if (mode === 'sdk_error') return { ok: false, reason: 'sdk_error', source: 'unknown', detail: 'AIError' };
      const source = mode === 'undefined' ? 'undefined' : 'in_cloud';
      onEvent({ type: 'run', promptId: 'N1_extractOffer', source, ok: false, durationMs, inputChars, at: clock() });
      if (mode === 'bypass_in_cloud') return { ok: true, value: null, source: 'in_cloud', durationMs, promptId: 'N1_extractOffer', promptVersion: 'fake' };
      return { ok: false, reason: 'source_mismatch', source: mode === 'in_cloud' ? 'in_cloud' : 'unknown', detail: 'non-local result discarded' };
    },
  };
}
