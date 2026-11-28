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
/** Keys/values the studio may attach beside the allowlisted document (C2 enum tokens only). */
const EXTRA_KEY = /^(templates|fact_\d{1,2})$/;
const EXTRA_VALUE = /^[A-Za-z0-9_.,=]{1,80}$/;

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

  async generate<T>(p: CloudPromptSpec<T>, doc: PublicDoc, extra: Readonly<Record<string, string>> = {}): Promise<InferenceOutcome<T>> {
    if (!(await this.#allowlisted(doc))) {
      return { ok: false, reason: 'capability_missing', source: SOURCE.UNAVAILABLE, detail: 'input_not_in_public_allowlist' };
    }
    // `extra` may only carry ids/enums produced by our own validator, never free text (review M-5):
    // fixed key names, enum-token values, and it can never override the allowlisted document.
    for (const [k, v] of Object.entries(extra)) {
      if (typeof v !== 'string' || v.length > 80) return { ok: false, reason: 'input_too_large', source: SOURCE.UNAVAILABLE, detail: 'extra_field_too_long' };
      if (!EXTRA_KEY.test(k)) return { ok: false, reason: 'capability_missing', source: SOURCE.UNAVAILABLE, detail: 'extra_key_not_allowed' };
      if (!EXTRA_VALUE.test(v)) return { ok: false, reason: 'capability_missing', source: SOURCE.UNAVAILABLE, detail: 'extra_value_not_enum' };
    }
    const t0 = this.#clock();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const body = JSON.stringify({ ...extra, public_document: { id: doc.id, text: doc.text } });
      const res = await Promise.race([
        this.#modelFor(p).generateContent(body),
        new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), p.timeoutMs); }),
      ]);
      const durationMs = Math.round(this.#clock() - t0);
      // F40: the label comes only from the metadata the SDK returned. Missing metadata (undefined;
      // the pinned SDK always sets it on a cloud response) or any other value is contradictory for a
      // cloud call: the result is discarded and NOT labelled in_cloud.
      const src: unknown = res.response.inferenceSource;
      if (src !== InferenceSource.IN_CLOUD) {
        return { ok: false, reason: 'source_mismatch', source: src === InferenceSource.ON_DEVICE ? SOURCE.ON_DEVICE : SOURCE.UNKNOWN, detail: 'expected_in_cloud' };
      }
      let parsed: unknown;
      try { parsed = JSON.parse(res.response.text()); } catch { return { ok: false, reason: 'invalid_output', source: SOURCE.IN_CLOUD, detail: 'json_parse' }; }
      const v = p.schema.safeParse(parsed);
      if (!v.success) return { ok: false, reason: 'invalid_output', source: SOURCE.IN_CLOUD, detail: schemaIssueDetail(v.error) };
      return { ok: true, value: v.data, source: SOURCE.IN_CLOUD, durationMs, promptId: p.id, promptVersion: p.version };
    } catch (e) {
      const timeout = e instanceof Error && e.message === 'timeout';
      return { ok: false, reason: timeout ? 'timeout' : 'sdk_error', source: SOURCE.UNKNOWN, detail: safeErrorDetail(e) };
    } finally { if (timer !== undefined) clearTimeout(timer); }
  }
}

/**
 * Diagnosable but safe error detail: the error name, plus the SDK's error code and HTTP status when
 * present (e.g. "FirebaseError:AI/fetch-error 404"). Never the message body (it may echo request
 * content). Only [A-Za-z0-9/_.: -] survive, capped at 100 characters. A wrapped App Check failure adds its
 * own code, e.g. "appCheck/fetch-status-error 403".
 */
export function safeErrorDetail(e: unknown, prefix = ''): string {
  if (!(e instanceof Error)) return `${prefix}error`;
  const r = e as Error & { code?: unknown; customErrorData?: { status?: unknown } };
  const code = typeof r.code === 'string' ? `:${r.code}` : '';
  const st = r.customErrorData && typeof r.customErrorData.status === 'number' ? ` ${r.customErrorData.status}` : '';
  // A wrapped App Check failure carries its own code in the message, e.g. "(appCheck/fetch-status-error)":
  // only that code is kept, never the URL or the rest of the message.
  const ac = /\((appCheck\/[a-z-]{1,40})\)/.exec(typeof e.message === 'string' ? e.message : '');
  // An HTTP status inside an App Check fetch error ("... HTTP status 403 ...") is kept as a number only.
  const acStatus = ac ? /HTTP status:? (\d{3})/.exec(e.message) : null;
  const acPart = ac ? ` ${ac[1]}${acStatus ? ` ${acStatus[1]}` : ''}` : '';
  // The AI SDK wraps any other failure as "AI: Error fetching from <url>: <cause> (AI/error)". The cause
  // is a browser/network/SDK message (e.g. "Failed to fetch"), never request content (this adapter only
  // ever sends allowlisted PUBLIC documents); it is kept as a short class with URLs removed.
  let cause = '';
  if (!ac && typeof e.message === 'string' && e.message.includes('Error fetching from')) {
    const m = /Error fetching from \S+?:\s+(.*?)\s*(?:\(AI\/[a-z-]+\))?\s*$/.exec(e.message);
    const tail = (m?.[1] ?? '').replace(/https?:\/\/\S+/g, '');
    const words = tail.replace(/[^A-Za-z0-9 _-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48);
    if (words) cause = ` cause=${words.replace(/ /g, '_')}`;
  }
  return `${prefix}${e.name}${code}${st}${acPart}${cause}`.replace(/[^A-Za-z0-9/_.:= -]/g, '').slice(0, 120);
}

/**
 * Which field of a model reply failed the local schema, e.g. "schema options.0.dueNow.value invalid_format".
 * Only the field path and Zod's issue code are kept, never the value, so it is safe to show and log.
 */
export function schemaIssueDetail(error: { issues: readonly { path: readonly PropertyKey[]; code: string }[] }): string {
  const first = error.issues[0];
  if (!first) return 'schema';
  const path = first.path.map((k) => String(k)).join('.').replace(/[^A-Za-z0-9_.]/g, '').slice(0, 60);
  const code = first.code.replace(/[^a-z_]/g, '').slice(0, 30);
  const more = error.issues.length > 1 ? ` +${Math.min(error.issues.length - 1, 99)}` : '';
  return `schema ${path || '(root)'} ${code}${more}`;
}
