/**
 * Public cloud adapter (C1/C2), used ONLY by the hosted policy studio (apps/web), never by the
 * extension (dependency-cruiser `extension-no-cloud`). Sends only allowlisted synthetic public
 * documents (public-corpus.ts), verified by exact text digest. App Check must be initialised by
 * the caller BEFORE constructing this (production reCAPTCHA provider on the hosted origin; debug
 * provider only in dev builds via environment secret — ADR-0005).
 */
import type { FirebaseApp } from 'firebase/app';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceSource, type GenerativeModel } from 'firebase/ai';
import type { z } from 'zod';
import { SOURCE, type InferenceOutcome } from '@sd/domain';
import { PUBLIC_CORPUS, sha256Hex, type PublicDoc } from './public-corpus.js';

export type CloudPromptSpec<T> = {
  id: string; version: string; system: string;
  jsonSchema: Record<string, unknown>; schema: z.ZodType<T>; timeoutMs: number;
};

export type CloudOptions = {
  app: FirebaseApp;
  /** Pinned model id; never rely on the SDK default (REVIEW §2.1). */
  model: string;
  clock?: () => number;
};

const ALLOWED_MODEL = /^gemini-[0-9.]+-[a-z-]+$/;

export class PublicCloudModel {
  readonly #opts: CloudOptions;
  readonly #clock: () => number;
  #digests: Map<string, string> | null = null;
  #models = new Map<string, GenerativeModel>();

  constructor(opts: CloudOptions) {
    if (!ALLOWED_MODEL.test(opts.model)) throw new Error('model id not in allowed pattern');
    this.#opts = opts;
    this.#clock = opts.clock ?? (() => performance.now());
  }

  async #allowlisted(doc: PublicDoc): Promise<boolean> {
    if (!this.#digests) {
      this.#digests = new Map();
      for (const d of PUBLIC_CORPUS) this.#digests.set(d.id, await sha256Hex(d.text));
    }
    const expected = this.#digests.get(doc.id);
    return expected !== undefined && expected === (await sha256Hex(doc.text));
  }

  #modelFor<T>(p: CloudPromptSpec<T>): GenerativeModel {
    const cached = this.#models.get(p.id);
    if (cached) return cached;
    const ai = getAI(this.#opts.app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
    const m = getGenerativeModel(ai, {
      model: this.#opts.model,
      systemInstruction: p.system,
      // Gemini 3.x ignores temperature/topP/topK and rejects penalties: set none (REVIEW §2.1).
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: p.jsonSchema },
    });
    this.#models.set(p.id, m);
    return m;
  }

  async generate<T>(p: CloudPromptSpec<T>, doc: PublicDoc, extra: Record<string, unknown> = {}): Promise<InferenceOutcome<T>> {
    if (!(await this.#allowlisted(doc))) {
      return { ok: false, reason: 'capability_missing', source: SOURCE.UNAVAILABLE, detail: 'input_not_in_public_allowlist' };
    }
    // `extra` may only carry ids/enums produced by our own validator, never free text.
    for (const v of Object.values(extra)) if (typeof v === 'string' && v.length > 80) {
      return { ok: false, reason: 'input_too_large', source: SOURCE.UNAVAILABLE, detail: 'extra_field_too_long' };
    }
    const t0 = this.#clock();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const body = JSON.stringify({ public_document: { id: doc.id, text: doc.text }, ...extra });
      const res = await Promise.race([
        this.#modelFor(p).generateContent(body),
        new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), p.timeoutMs); }),
      ]);
      const durationMs = Math.round(this.#clock() - t0);
      if (res.response.inferenceSource !== undefined && res.response.inferenceSource !== InferenceSource.IN_CLOUD) {
        return { ok: false, reason: 'source_mismatch', source: SOURCE.UNKNOWN, detail: String(res.response.inferenceSource) };
      }
      let parsed: unknown;
      try { parsed = JSON.parse(res.response.text()); } catch { return { ok: false, reason: 'invalid_output', source: SOURCE.IN_CLOUD, detail: 'json_parse' }; }
      const v = p.schema.safeParse(parsed);
      if (!v.success) return { ok: false, reason: 'invalid_output', source: SOURCE.IN_CLOUD, detail: 'schema' };
      return { ok: true, value: v.data, source: SOURCE.IN_CLOUD, durationMs, promptId: p.id, promptVersion: p.version };
    } catch (e) {
      const timeout = e instanceof Error && e.message === 'timeout';
      return { ok: false, reason: timeout ? 'timeout' : 'sdk_error', source: SOURCE.UNKNOWN, detail: e instanceof Error ? `${e.name}` : 'error' };
    } finally { if (timer !== undefined) clearTimeout(timer); }
  }
}
