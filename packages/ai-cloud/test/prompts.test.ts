/**
 * C1/C2 prompt specs + the REAL PublicCloudModel adapter with a recording/fake fetch.
 * No real cloud call happens here: every "model output" below is a HAND-WRITTEN FAKE served by a
 * test fetch, used only to exercise request shape and the validator pipeline. Real runs: owner harness.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { initializeApp, deleteApp, getApps } from 'firebase/app';
import { CANARY, containsCanary } from '@sd/testkit';
import { PublicCloudModel, PUBLIC_CORPUS } from '../src/index.js';
import { C1_INTERPRET_POLICY, C2_GENERATE_TESTS, CLOUD_MODEL_ID, c2Extra, toCloudJsonSchema } from '../src/prompts/index.js';
import { C1OutputStrictSchema, C2OutputStrictSchema, validateCloudClauseFacts, validateScenarioCandidates } from '../../extract/src/pack/index.js';

const realFetch = globalThis.fetch;
afterEach(async () => { globalThis.fetch = realFetch; await Promise.all(getApps().map((a) => deleteApp(a))); });
const app = () => initializeApp({ apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' }, `p${getApps().length}`);

type Call = { url: string; body: string };
/** FAKE model endpoint: records requests and replies with the given text as the model's JSON. */
function fakeModel(replyText: string): { calls: Call[] } {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
    return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: replyText }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { calls };
}

function walk(v: unknown, f: (o: Record<string, unknown>) => void): void {
  if (Array.isArray(v)) { v.forEach((x) => walk(x, f)); return; }
  if (v && typeof v === 'object') { f(v as Record<string, unknown>); Object.values(v).forEach((x) => walk(x, f)); }
}

const FIT = PUBLIC_CORPUS[0]!;

describe('C1/C2 prompt specs', () => {
  it('send no size/pattern constraints to the model (real 400 "too many states" on 28 Nov), while the local Zod schema still enforces them', () => {
    const LOCAL_ONLY = ['pattern', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'format', 'multipleOf'];
    for (const p of [C1_INTERPRET_POLICY, C2_GENERATE_TESTS]) walk(p.jsonSchema, (o) => { for (const k of LOCAL_ONLY) expect(o[k], `${p.id} ${k}`).toBeUndefined(); });
    // Enforced locally by the very Zod schema the JSON was derived from (C2OutputStrictSchema, applied by the
    // pack validator after the adapter's envelope parse): a 601-character quote, 33 candidates or an
    // out-of-range number is rejected.
    const ok = { template: 'access_retention', variables: { needAccessDays: 3, requestAnchor: 'purchase', requestOffsetSec: '0' }, rationale: 'r', evidenceQuotes: ['q'] };
    expect(C2OutputStrictSchema.safeParse({ scenarioCandidates: [ok] }).success).toBe(true);
    expect(C2OutputStrictSchema.safeParse({ scenarioCandidates: [{ ...ok, evidenceQuotes: ['x'.repeat(601)] }] }).success).toBe(false);
    expect(C2OutputStrictSchema.safeParse({ scenarioCandidates: Array.from({ length: 33 }, () => ok) }).success).toBe(false);
    expect(C2OutputStrictSchema.safeParse({ scenarioCandidates: [{ ...ok, variables: { ...ok.variables, needAccessDays: 999 } }] }).success).toBe(false);
  });

  it('have stable ids, short versions and strict JSON schemas (every object closed, no oneOf, no $schema)', () => {
    for (const p of [C1_INTERPRET_POLICY, C2_GENERATE_TESTS]) {
      expect(p.version.length).toBeLessThanOrEqual(32);
      expect(JSON.parse(JSON.stringify(p.jsonSchema))).toEqual(p.jsonSchema);
      let objects = 0;
      walk(p.jsonSchema, (o) => {
        expect(o.oneOf).toBeUndefined();
        expect(o.$schema).toBeUndefined();
        if (o.type === 'object') { objects++; expect(o.additionalProperties).toBe(false); }
      });
      expect(objects).toBeGreaterThan(3);
    }
    expect(C1_INTERPRET_POLICY.jsonSchema).toEqual(toCloudJsonSchema(C1OutputStrictSchema));
    expect(C2_GENERATE_TESTS.jsonSchema).toEqual(toCloudJsonSchema(C2OutputStrictSchema));
  });

  it('the strict item schemas reject extra keys and unknown templates; envelopes are strict at the top level', () => {
    expect(C1OutputStrictSchema.safeParse({ clauseFacts: [{ key: 'renewal.automatic', value: true, quote: 'renews automatically', x: 1 }], ambiguities: [] }).success).toBe(false);
    expect(C2OutputStrictSchema.safeParse({ scenarioCandidates: [{ template: 'renewal', variables: {}, evidenceQuotes: ['q'], rationale: '' }] }).success).toBe(false);
    expect(C1_INTERPRET_POLICY.schema.safeParse({ clauseFacts: [], ambiguities: [], url: 'x' }).success).toBe(false);
    expect(C2OutputStrictSchema.safeParse({ scenarioCandidates: [], code: 'x' }).success).toBe(false);
  });

  it('system text treats the document as untrusted data, demands verbatim quotes and forbids URLs/code/regex/selectors', () => {
    for (const p of [C1_INTERPRET_POLICY, C2_GENERATE_TESTS]) {
      expect(p.system).toMatch(/untrusted DATA/);
      expect(p.system).toMatch(/verbatim/);
      expect(p.system).toMatch(/Never output URLs, code, regular expressions, CSS or DOM selectors/);
      expect(p.system).toMatch(/never invent/i);
    }
  });

  it('c2Extra carries only key=value enum/integer tokens (no quotes, no free text)', () => {
    const facts = [
      { key: 'cancellation.effectiveOn', value: 'completion', ref: { evidenceId: 'ev_pub_x', quote: 'A cancellation takes effect when processing is complete.' } },
      { key: 'cancellation.processingMaxHours', value: 72, ref: { evidenceId: 'ev_pub_x', quote: 'within 72 hours' } },
    ] as const;
    const extra = c2Extra([...facts]);
    expect(extra).toEqual({ templates: 'cancel_timing,access_retention', fact_0: 'cancellation.effectiveOn=completion', fact_1: 'cancellation.processingMaxHours=72' });
    expect(JSON.stringify(extra)).not.toMatch(/takes effect|within/);
    expect(() => c2Extra([{ key: 'scope.region', value: 'US two', ref: facts[0].ref } as never])).toThrow();
  });
});

describe('PublicCloudModel with C1/C2 (fake fetch, no real cloud)', () => {
  it('C1 sends only the allowlisted document id + text, the pinned model, our system text and the strict schema', async () => {
    for (const doc of PUBLIC_CORPUS) {
      const rec = fakeModel('{"clauseFacts":[],"ambiguities":[]}');
      const m = new PublicCloudModel({ app: app(), model: CLOUD_MODEL_ID });
      const r = await m.generate(C1_INTERPRET_POLICY, doc);
      expect(r).toMatchObject({ ok: true, source: 'in_cloud', promptId: 'C1_interpretPublicPolicy', promptVersion: C1_INTERPRET_POLICY.version });
      expect(rec.calls).toHaveLength(1);
      const call = rec.calls[0]!;
      expect(call.url).toContain(`/models/${CLOUD_MODEL_ID}:generateContent`);
      const body = JSON.parse(call.body) as { contents: { parts: { text: string }[] }[]; systemInstruction: { parts: { text: string }[] }; generationConfig: Record<string, unknown> };
      expect(JSON.parse(body.contents[0]!.parts[0]!.text)).toEqual({ public_document: { id: doc.id, text: doc.text } });
      expect(body.systemInstruction.parts[0]!.text).toBe(C1_INTERPRET_POLICY.system);
      expect(body.generationConfig.responseJsonSchema).toEqual(C1_INTERPRET_POLICY.jsonSchema);
      expect(containsCanary(call.body)).toBeNull();
    }
  });

  it('edited or private text never leaves (zero fetches)', async () => {
    const rec = fakeModel('{}');
    const m = new PublicCloudModel({ app: app(), model: CLOUD_MODEL_ID });
    for (const text of [`${FIT.text} ${CANARY.checkout}`, FIT.text.replace('72', '7'), `${CANARY.email}`]) {
      expect(await m.generate(C1_INTERPRET_POLICY, { ...FIT, text })).toMatchObject({ ok: false, detail: 'input_not_in_public_allowlist' });
    }
    expect(rec.calls).toHaveLength(0);
  });

  it('C2 sends the document plus enum-only fact tokens', async () => {
    const rec = fakeModel('{"scenarioCandidates":[]}');
    const m = new PublicCloudModel({ app: app(), model: CLOUD_MODEL_ID });
    const facts = [{ key: 'cancellation.processingMaxHours' as const, value: 72, ref: { evidenceId: 'ev_pub_x', quote: 'Cancellation requests are processed within 72 hours of receipt.' } }];
    const r = await m.generate(C2_GENERATE_TESTS, FIT, c2Extra(facts));
    expect(r.ok).toBe(true);
    const sent = JSON.parse((JSON.parse(rec.calls[0]!.body) as { contents: { parts: { text: string }[] }[] }).contents[0]!.parts[0]!.text) as Record<string, unknown>;
    expect(sent).toEqual({ public_document: { id: FIT.id, text: FIT.text }, templates: 'cancel_timing,access_retention', fact_0: 'cancellation.processingMaxHours=72' });
  });

  it('pipeline: a FAKE model reply with one good and one fabricated fact → validator accepts one, rejects one with a reason', async () => {
    const fake = { clauseFacts: [
      { key: 'cancellation.processingMaxHours', value: 72, quote: 'Cancellation requests are processed within 72 hours of receipt.' },
      { key: 'cancellation.effectiveOn', value: 'request', quote: 'Cancellation is effective immediately upon request.' },
    ], ambiguities: [] };
    fakeModel(JSON.stringify(fake));
    const m = new PublicCloudModel({ app: app(), model: CLOUD_MODEL_ID });
    const r = await m.generate(C1_INTERPRET_POLICY, FIT);
    if (!r.ok) throw new Error(r.detail);
    const v = validateCloudClauseFacts(r.value, FIT);
    expect(v.facts.map((x) => (x.ok ? 'ok' : x.reasons.join('+')))).toEqual(['ok', 'quote_not_found']);
  });

  it('a non-envelope reply is invalid_output (nothing fabricated downstream)', async () => {
    fakeModel('{"facts":["x"]}');
    const m = new PublicCloudModel({ app: app(), model: CLOUD_MODEL_ID });
    expect(await m.generate(C1_INTERPRET_POLICY, FIT)).toMatchObject({ ok: false, reason: 'invalid_output' });
  });

  it('C2 envelope → validator end to end on fake output', async () => {
    fakeModel(JSON.stringify({ scenarioCandidates: [{ template: 'cancel_timing', variables: { requestAnchor: 'trial_end', requestOffsetSec: '-86400', processingSec: '259200', hypothesis: null },
      evidenceQuotes: ['Unless cancelled, the membership renews automatically at $119.88 per year when the trial ends.', 'Cancellation requests are processed within 72 hours of receipt.'], rationale: 'One day before the trial ends with the full stated processing time.' }] }));
    const m = new PublicCloudModel({ app: app(), model: CLOUD_MODEL_ID });
    const r = await m.generate(C2_GENERATE_TESTS, FIT, {});
    if (!r.ok) throw new Error(r.detail);
    expect(validateScenarioCandidates(r.value, FIT, []).accepted).toHaveLength(1);
  });
});
