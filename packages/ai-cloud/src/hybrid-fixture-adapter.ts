/**
 * Hybrid fixture adapter (spec prompt D1; F40/F28/F21). Used ONLY by the hosted hybrid route
 * (apps/web/hybrid), never by the extension (dependency-cruiser `extension-no-cloud`).
 *
 * It runs Firebase AI Logic in `InferenceMode.PREFER_ON_DEVICE` (Gemini Nano in Chrome when the
 * on-device model is available, otherwise cloud Gemini), or `ONLY_IN_CLOUD` for a side-by-side
 * comparison. The ONLY inputs it will send are fixed, fictional, synthetic fixtures bundled with the
 * page, named by id, whose exact serialized payload must match a BUILD-TIME SHA-256 allowlist that
 * the caller passes in. The check runs before any Firebase model object is created, so a tampered or
 * unknown input never reaches the SDK (zero model creation, zero prompt, zero fetch — tested).
 *
 * The response's `inferenceSource` is read from the SDK and reported for transparency. It is NOT a
 * privacy safeguard: with PREFER_ON_DEVICE the SDK may legitimately answer from the cloud. The
 * privacy property of this route is that nothing but allowlisted synthetic fixtures can be sent.
 * App Check must be initialised by the caller on `app` BEFORE constructing this (ADR-0005).
 */
import { safeErrorDetail, schemaIssueDetail } from './cloud-adapter.js';
import { cloudSafeJsonSchema } from './prompts/json-schema.js';
import type { FirebaseApp } from 'firebase/app';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, InferenceSource, type GenerativeModel } from 'firebase/ai';
import type { z } from 'zod';
import { SOURCE, type InferenceOutcome } from '@sd/domain';
import { sha256Hex } from './public-corpus.js';

/** Closed set of modes this route may use. There is no private mode here and no ONLY_ON_DEVICE. */
export const HYBRID_MODES = { PREFER_ON_DEVICE: InferenceMode.PREFER_ON_DEVICE, ONLY_IN_CLOUD: InferenceMode.ONLY_IN_CLOUD } as const;
export type HybridMode = (typeof HYBRID_MODES)[keyof typeof HYBRID_MODES];

export type HybridPromptSpec<T> = {
  id: string; version: string;
  /** System text: `systemInstruction` in the cloud, `initialPrompts` on device (systemInstruction is ignored there; ADR-0003 fact 4). */
  system: string;
  /** Plain JSON Schema: cloud `responseJsonSchema` and on-device `responseConstraint`. */
  jsonSchema: Record<string, unknown>;
  schema: z.ZodType<T>;
  maxInputChars: number;
  timeoutMs: number;
};

/** One fixture request: the allowlisted id and the EXACT text that will be sent. */
export type HybridFixtureInput = { fixtureId: string; payload: string };

/** fixtureId → lowercase hex SHA-256 of the exact UTF-8 payload. Compiled in at build time. */
export type HybridAllowlist = Readonly<Record<string, string>>;

export type HybridOptions = {
  app: FirebaseApp;
  /** Pinned cloud model id; never the SDK default (REVIEW §2.1). */
  model: string;
  allowlist: HybridAllowlist;
  clock?: () => number;
  /** Injected for tests; defaults to globalThis (the SDK reads `LanguageModel` from there). */
  global?: object;
};

export type DeviceAvailability = 'api_missing' | 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'error';

const ALLOWED_MODEL = /^gemini-[0-9.]+-[a-z-]+$/;
const HEX64 = /^[0-9a-f]{64}$/;
const TEXT_ONLY = { expectedInputs: [{ type: 'text' as const, languages: ['en'] }], expectedOutputs: [{ type: 'text' as const, languages: ['en'] }] };

/** Pure allowlist check: unknown id, malformed entry or any byte difference → false. */
export async function fixtureAllowed(allowlist: HybridAllowlist, input: HybridFixtureInput): Promise<boolean> {
  if (!Object.hasOwn(allowlist, input.fixtureId)) return false;
  const expected = allowlist[input.fixtureId];
  if (typeof expected !== 'string' || !HEX64.test(expected) || typeof input.payload !== 'string') return false;
  return (await sha256Hex(input.payload)) === expected;
}

export class HybridFixtureModel {
  readonly #opts: HybridOptions;
  readonly #clock: () => number;
  readonly #g: object;
  #models = new Map<string, GenerativeModel>();

  constructor(opts: HybridOptions) {
    if (!ALLOWED_MODEL.test(opts.model)) throw new Error('model id not in allowed pattern');
    for (const v of Object.values(opts.allowlist)) if (!HEX64.test(v)) throw new Error('allowlist entry is not a sha256 hex digest');
    this.#opts = opts;
    this.#clock = opts.clock ?? (() => performance.now());
    this.#g = opts.global ?? globalThis;
  }

  get modelId(): string { return this.#opts.model; }

  /** Informational only (shown in the UI): what Chrome reports for a text-only English session. */
  async deviceAvailability(): Promise<DeviceAvailability> {
    const lm = (this.#g as { LanguageModel?: { availability?: (o: unknown) => Promise<string> } }).LanguageModel;
    if (!lm || typeof lm.availability !== 'function') return 'api_missing';
    try {
      const a = await lm.availability(TEXT_ONLY);
      return a === 'available' || a === 'downloadable' || a === 'downloading' || a === 'unavailable' ? a : 'error';
    } catch { return 'error'; }
  }

  #modelFor<T>(p: HybridPromptSpec<T>, mode: HybridMode): GenerativeModel {
    const key = JSON.stringify([mode, p.id, p.version, p.system, p.jsonSchema]);
    const cached = this.#models.get(key);
    if (cached) return cached;
    const ai = getAI(this.#opts.app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
    const m = getGenerativeModel(ai, {
      mode,
      onDeviceParams: {
        createOptions: { ...TEXT_ONLY, initialPrompts: [{ role: 'system', content: [{ type: 'text', value: p.system }] }] },
        // Same as the extension: the schema is enforced but not also pasted into Nano's input.
        promptOptions: { responseConstraint: p.jsonSchema, omitResponseConstraintInput: true } as { responseConstraint: object },
      },
      inCloudParams: {
        model: this.#opts.model,
        systemInstruction: p.system,
        // Gemini 3.x ignores temperature/topP/topK and rejects penalties: set none (REVIEW §2.1).
        // Cloud only: size/pattern constraints are enforced locally (same 'too many states' HTTP 400 as C2
        // on the first real ONLY_IN_CLOUD run, 28 Nov 2026). On device keeps the full constraint.
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: cloudSafeJsonSchema(p.jsonSchema) },
      },
    });
    this.#models.set(key, m);
    return m;
  }

  /**
   * Download/prepare the on-device model. Must be called from a user gesture (SDK requirement).
   * Sends nothing: no prompt is made. Resolving is NOT treated as readiness; read deviceAvailability().
   */
  async prepareDevice<T>(p: HybridPromptSpec<T>, onProgress?: (fraction: number) => void): Promise<DeviceAvailability> {
    try { await this.#modelFor(p, HYBRID_MODES.PREFER_ON_DEVICE).initializeDeviceModel(onProgress); } catch { return 'error'; }
    return this.deviceAvailability();
  }

  async generate<T>(p: HybridPromptSpec<T>, input: HybridFixtureInput, mode: HybridMode = HYBRID_MODES.PREFER_ON_DEVICE): Promise<InferenceOutcome<T>> {
    if (mode !== HYBRID_MODES.PREFER_ON_DEVICE && mode !== HYBRID_MODES.ONLY_IN_CLOUD) {
      return { ok: false, reason: 'capability_missing', source: SOURCE.UNAVAILABLE, detail: 'mode_not_allowed' };
    }
    // Allowlist BEFORE any model object exists (no SDK state is touched for a rejected input).
    if (!(await fixtureAllowed(this.#opts.allowlist, input))) {
      return { ok: false, reason: 'capability_missing', source: SOURCE.UNAVAILABLE, detail: 'input_not_in_fixture_allowlist' };
    }
    if (input.payload.length > p.maxInputChars) return { ok: false, reason: 'input_too_large', source: SOURCE.UNAVAILABLE, detail: `${input.payload.length}>${p.maxInputChars}` };
    let model: GenerativeModel;
    try { model = this.#modelFor(p, mode); } catch (e) {
      return { ok: false, reason: 'sdk_error', source: SOURCE.UNAVAILABLE, detail: safeErrorDetail(e, 'init:') };
    }
    const t0 = this.#clock();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        model.generateContent(input.payload),
        new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), p.timeoutMs); }),
      ]);
      const durationMs = Math.round(this.#clock() - t0);
      const raw = res.response.inferenceSource;
      // Source comes from the SDK response only. Missing/unknown metadata is never labelled.
      const source = raw === InferenceSource.ON_DEVICE ? SOURCE.ON_DEVICE : raw === InferenceSource.IN_CLOUD ? SOURCE.IN_CLOUD : null;
      if (source === null) return { ok: false, reason: 'source_mismatch', source: SOURCE.UNKNOWN, detail: 'inference_source_missing' };
      if (mode === HYBRID_MODES.ONLY_IN_CLOUD && source !== SOURCE.IN_CLOUD) return { ok: false, reason: 'source_mismatch', source, detail: 'expected_in_cloud' };
      let parsed: unknown;
      try { parsed = JSON.parse(res.response.text()); } catch { return { ok: false, reason: 'invalid_output', source, detail: 'json_parse' }; }
      const v = p.schema.safeParse(parsed);
      if (!v.success) return { ok: false, reason: 'invalid_output', source, detail: schemaIssueDetail(v.error) };
      return { ok: true, value: v.data, source, durationMs, promptId: p.id, promptVersion: p.version };
    } catch (e) {
      const timeout = e instanceof Error && e.message === 'timeout';
      return { ok: false, reason: timeout ? 'timeout' : 'sdk_error', source: SOURCE.UNKNOWN, detail: safeErrorDetail(e) };
    } finally { if (timer !== undefined) clearTimeout(timer); }
  }
}
