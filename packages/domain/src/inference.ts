/**
 * Inference contract shared by local and cloud adapters (F40). `rules` and `unavailable` are
 * not AI sources; a result's source is read from the SDK response, never asserted by our code.
 */
export const SOURCE = { ON_DEVICE: 'on_device', IN_CLOUD: 'in_cloud', RULES: 'rules', UNAVAILABLE: 'unavailable', UNKNOWN: 'unknown' } as const;
export type ResultSource = (typeof SOURCE)[keyof typeof SOURCE];

export type LocalCapability =
  | { state: 'api_missing' }
  | { state: 'unavailable' }
  | { state: 'downloadable' }
  | { state: 'downloading' }
  | { state: 'available' }
  | { state: 'error'; message: string };

export type InferenceOutcome<T> =
  | { ok: true; value: T; source: ResultSource; durationMs: number; promptId: string; promptVersion: string }
  | { ok: false; reason: InferenceFailure; source: ResultSource; detail: string };

export type InferenceFailure =
  | 'capability_missing'      // guard refused before model creation
  | 'model_unavailable'
  | 'source_mismatch'         // SDK reported a non-local source on a private call: result discarded
  | 'invalid_output'          // parse/schema/evidence validation failed
  | 'timeout'
  | 'stale'                   // page revision changed while generating
  | 'input_too_large'
  | 'sdk_error';
