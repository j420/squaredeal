/**
 * Guarded local inference adapter (F21 local half, F27, F40).
 *
 * Invariants (each covered by tests):
 *  1. No Firebase model object is created unless checkLocalCapability() permits it.
 *  2. Every generate() re-checks the LanguageModel global immediately before calling the SDK.
 *  3. Only InferenceMode.ONLY_ON_DEVICE is ever used; there is no parameter to choose a mode.
 *  4. A response whose inferenceSource is not 'on_device' is DISCARDED (source_mismatch). This is
 *     detection, not prevention; prevention is (1)+(2) plus the extension CSP.
 *  5. countTokens is never called (lint-banned). No retries across inference paths.
 *  6. Output is parsed as JSON and validated by a strict schema before it is returned; the
 *     caller must still validate evidence refs (models propose, the engine decides).
 *  7. After model creation the SDK must have attached an on-device adapter in ONLY_ON_DEVICE mode.
 *     If not (e.g. the Node build of @firebase/ai, which never registers the Chrome adapter
 *     factory, or a missing global at creation time) the model is discarded and generateContent
 *     is never called. This reads an SDK-internal field of the exactly pinned version; if a
 *     future SDK renames it, the check fails CLOSED (local AI unavailable), never open.
 */
import { initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getAI, getGenerativeModel, InferenceMode, InferenceSource, type GenerativeModel } from 'firebase/ai';
import type { z } from 'zod';
import { SOURCE, type InferenceOutcome, type LocalCapability } from '@sd/domain';
import { checkLocalCapability, languageModelGlobal, permitsModelCreation, textOnlyCreateOptions } from './preflight.js';

export type PromptSpec<T> = {
  id: string;
  version: string;
  /** System text, delivered via createOptions.initialPrompts (systemInstruction is ignored on device). */
  system: string;
  /** Plain JSON Schema for Chrome's responseConstraint (from z.toJSONSchema, not Schema.toJSON). */
  jsonSchema: Record<string, unknown>;
  schema: z.ZodType<T>;
  /** Character budget for the serialized user payload (ADR-020). */
  maxInputChars: number;
  timeoutMs: number;
};

export type LocalEvent =
  | { type: 'capability'; state: LocalCapability['state']; at: number }
  | { type: 'guard_refused'; promptId: string; state: LocalCapability['state']; at: number }
  | { type: 'run'; promptId: string; source: string; ok: boolean; durationMs: number; inputChars: number; at: number };

export type GuardedLocalOptions = {
  firebaseConfig: FirebaseOptions;
  /** Injected for tests; defaults to globalThis. */
  global?: object;
  /** Monotonic clock in ms for durations (performance.now in browsers). */
  clock?: () => number;
  /** Content-free audit sink for the privacy meter (F39). Never receives prompt text. */
  onEvent?: (e: LocalEvent) => void;
};

export class GuardedLocalModel {
  readonly #opts: GuardedLocalOptions;
  readonly #g: object;
  readonly #clock: () => number;
  #app: FirebaseApp | null = null;
  #models = new Map<string, GenerativeModel>();
  #capability: LocalCapability = { state: 'api_missing' };

  constructor(opts: GuardedLocalOptions) {
    this.#opts = opts;
    this.#g = opts.global ?? globalThis;
    this.#clock = opts.clock ?? (() => performance.now());
  }

  get capability(): LocalCapability { return this.#capability; }

  async refreshCapability(): Promise<LocalCapability> {
    this.#capability = await checkLocalCapability(this.#g);
    this.#opts.onEvent?.({ type: 'capability', state: this.#capability.state, at: this.#clock() });
    return this.#capability;
  }

  /** Invariant 7: the SDK attached an on-device adapter for ONLY_ON_DEVICE. */
  static hasLocalAdapter(m: GenerativeModel): boolean {
    const adapter = (m as unknown as { chromeAdapter?: { mode?: unknown } }).chromeAdapter;
    return typeof adapter === 'object' && adapter !== null && adapter.mode === InferenceMode.ONLY_ON_DEVICE;
  }

  static #cacheKey<T>(p: PromptSpec<T>): string {
    // Review M5: a changed version, system text or schema must never reuse a stale model object.
    return JSON.stringify([p.id, p.version, p.system, p.jsonSchema]);
  }

  #modelFor<T>(p: PromptSpec<T>): GenerativeModel | null {
    const key = GuardedLocalModel.#cacheKey(p);
    const existing = this.#models.get(key);
    if (existing) return existing;
    if (!this.#app) {
      // Unique app name avoids colliding with any other Firebase app in the same document.
      this.#app = initializeApp(this.#opts.firebaseConfig, { name: 'sd-private-local', automaticDataCollectionEnabled: false });
    }
    const ai = getAI(this.#app);
    const m = getGenerativeModel(ai, {
      mode: InferenceMode.ONLY_ON_DEVICE,
      onDeviceParams: {
        createOptions: {
          ...textOnlyCreateOptions(),
          initialPrompts: [{ role: 'system', content: [{ type: 'text', value: p.system }] }],
        },
        // omitResponseConstraintInput: Chrome still enforces the schema while decoding, but does not also
        // paste the ~9.5k-char schema into the model's input (the system prompt describes the fields).
        // On the owner's laptop the full N1 request was ~5.7k tokens before any output (28 Nov 2026).
        promptOptions: { responseConstraint: p.jsonSchema, omitResponseConstraintInput: true } as { responseConstraint: object },
      },
    });
    if (!GuardedLocalModel.hasLocalAdapter(m)) return null;
    this.#models.set(key, m);
    return m;
  }

  /**
   * Arm: must be called from a user gesture. Returns the capability AFTER init; a resolved
   * initializeDeviceModel() is NOT treated as readiness (it resolves silently with no API).
   */
  async arm<T>(p: PromptSpec<T>, onProgress?: (fraction: number) => void): Promise<LocalCapability> {
    const before = await this.refreshCapability();
    if (!permitsModelCreation(before)) return before;
    let model: GenerativeModel | null;
    try { model = this.#modelFor(p); } catch (e) {
      this.#capability = { state: 'error', message: e instanceof Error ? `sdk_init_${e.name}` : 'sdk_init_failed' };
      return this.#capability;
    }
    if (!model) { this.#capability = { state: 'error', message: 'sdk_adapter_absent' }; return this.#capability; }
    if (before.state !== 'available') {
      try { await model.initializeDeviceModel(onProgress); } catch (e) {
        this.#capability = { state: 'error', message: e instanceof Error ? e.name : 'init_failed' };
        return this.#capability;
      }
    }
    const after = await this.refreshCapability();
    // initializeDeviceModel() resolves when Chrome's create() resolved, i.e. the model is ready. If
    // Chrome still reports it as not downloaded, the download did not complete (@firebase/ai 3.1.0
    // also loses a create() rejection that happens before it awaits the download): report an
    // error, never readiness. generate() refuses either way (it requires 'available').
    if (before.state !== 'available' && (after.state === 'downloadable' || after.state === 'downloading')) {
      this.#capability = { state: 'error', message: 'download_incomplete' };
    }
    return this.#capability;
  }

  async generate<T>(p: PromptSpec<T>, payload: unknown): Promise<InferenceOutcome<T>> {
    const cap = await this.refreshCapability();
    if (cap.state !== 'available') {
      this.#opts.onEvent?.({ type: 'guard_refused', promptId: p.id, state: cap.state, at: this.#clock() });
      return { ok: false, reason: cap.state === 'api_missing' ? 'capability_missing' : 'model_unavailable', source: SOURCE.UNAVAILABLE, detail: cap.state };
    }
    const text = JSON.stringify({ untrusted_records: payload });
    if (text.length > p.maxInputChars) return { ok: false, reason: 'input_too_large', source: SOURCE.UNAVAILABLE, detail: `${text.length}>${p.maxInputChars}` };
    // Re-check the global immediately before the SDK call (invariant 2).
    if (!languageModelGlobal(this.#g)) {
      this.#opts.onEvent?.({ type: 'guard_refused', promptId: p.id, state: 'api_missing', at: this.#clock() });
      return { ok: false, reason: 'capability_missing', source: SOURCE.UNAVAILABLE, detail: 'api_missing_at_call' };
    }
    let model: GenerativeModel | null;
    try { model = this.#modelFor(p); } catch (e) {
      return { ok: false, reason: 'sdk_error', source: SOURCE.UNAVAILABLE, detail: e instanceof Error ? `init:${e.name}` : 'init' };
    }
    if (!model) {
      this.#opts.onEvent?.({ type: 'guard_refused', promptId: p.id, state: 'api_missing', at: this.#clock() });
      return { ok: false, reason: 'capability_missing', source: SOURCE.UNAVAILABLE, detail: 'sdk_adapter_absent' };
    }
    const t0 = this.#clock();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        model.generateContent(text),
        new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), p.timeoutMs); }),
      ]);
      const durationMs = Math.round(this.#clock() - t0);
      const src = res.response.inferenceSource;
      if (src !== InferenceSource.ON_DEVICE) {
        this.#opts.onEvent?.({ type: 'run', promptId: p.id, source: String(src), ok: false, durationMs, inputChars: text.length, at: this.#clock() });
        return { ok: false, reason: 'source_mismatch', source: src === InferenceSource.IN_CLOUD ? SOURCE.IN_CLOUD : SOURCE.UNKNOWN, detail: 'non-local result discarded' };
      }
      let parsed: unknown;
      try { parsed = JSON.parse(res.response.text()); } catch {
        this.#opts.onEvent?.({ type: 'run', promptId: p.id, source: SOURCE.ON_DEVICE, ok: false, durationMs, inputChars: text.length, at: this.#clock() });
        return { ok: false, reason: 'invalid_output', source: SOURCE.ON_DEVICE, detail: 'json_parse' };
      }
      const v = p.schema.safeParse(parsed);
      this.#opts.onEvent?.({ type: 'run', promptId: p.id, source: SOURCE.ON_DEVICE, ok: v.success, durationMs, inputChars: text.length, at: this.#clock() });
      if (!v.success) return { ok: false, reason: 'invalid_output', source: SOURCE.ON_DEVICE, detail: 'schema' };
      return { ok: true, value: v.data, source: SOURCE.ON_DEVICE, durationMs, promptId: p.id, promptVersion: p.version };
    } catch (e) {
      const timeout = e instanceof Error && e.message === 'timeout';
      // Diagnosable without content: the error class and a short letters-only form of Chrome's message
      // (e.g. "QuotaExceededError: The input is too large"). Chrome's messages never echo the prompt.
      const detail = e instanceof Error ? `${e.name}: ${e.message.replace(/[^A-Za-z .]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)}` : 'error';
      if (!timeout) console.warn(`[Square Deal] on-device model error: ${detail}`);
      return { ok: false, reason: timeout ? 'timeout' : 'sdk_error', source: SOURCE.UNKNOWN, detail };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
}
