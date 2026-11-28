/**
 * HybridFixtureModel against the REAL firebase@13.4.0 SDK (browser ESM build), with a FAKE
 * LanguageModel global (test kit) and a recording fetch. No real Nano and no real cloud call:
 * this proves our wiring of InferenceMode.PREFER_ON_DEVICE / ONLY_IN_CLOUD, that the reported
 * source is the SDK's own `inferenceSource`, and that a non-allowlisted input never reaches the SDK.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { cloudSafeJsonSchema } from '../src/prompts/json-schema.js';
import { initializeApp, deleteApp, getApps } from 'firebase/app';
import { HybridFixtureModel, fixtureAllowed, sha256Hex, type HybridPromptSpec } from '../src/index.js';
import { makeFakeLanguageModel } from '@sd/testkit';

const TEST_CONFIG = { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' };
const Out = z.strictObject({ amount: z.string().max(20) });
const P: HybridPromptSpec<z.infer<typeof Out>> = {
  id: 'H_test', version: 't1', system: 'Return JSON only.', jsonSchema: z.toJSONSchema(Out) as Record<string, unknown>,
  schema: Out, maxInputChars: 2000, timeoutMs: 1000,
};
const PAYLOAD = JSON.stringify({ untrusted_records: { records: [{ evidenceId: 'ev_1', role: 'price', text: 'Synthetic fixture: $119.88 per year' }], controls: [] } });
const g = globalThis as { LanguageModel?: unknown };
const realFetch = globalThis.fetch;
let calls: { url: string; body: string }[] = [];
let cloudText = '{"amount":"119.88"}';

beforeEach(() => {
  calls = [];
  cloudText = '{"amount":"119.88"}';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, body: typeof init?.body === 'string' ? init.body : '' });
    return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: cloudText }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  delete g.LanguageModel;
});
afterEach(async () => { globalThis.fetch = realFetch; delete g.LanguageModel; await Promise.all(getApps().map((a) => deleteApp(a))); });

async function model(): Promise<HybridFixtureModel> {
  return new HybridFixtureModel({ app: initializeApp(TEST_CONFIG, `h${getApps().length}`), model: 'gemini-3.5-flash-lite', allowlist: { fx: await sha256Hex(PAYLOAD) } });
}

describe('HybridFixtureModel (real SDK, fake LanguageModel, recording fetch)', () => {
  it('PREFER_ON_DEVICE with an available on-device model → inferenceSource on_device, zero fetches', async () => {
    const fake = makeFakeLanguageModel({ availability: 'available', respond: () => '{"amount":"119.88"}' });
    g.LanguageModel = fake.LanguageModel;
    const m = await model();
    const r = await m.generate(P, { fixtureId: 'fx', payload: PAYLOAD });
    expect(r).toMatchObject({ ok: true, source: 'on_device', value: { amount: '119.88' } });
    expect(calls).toHaveLength(0);
    expect(fake.log.promptCalls).toHaveLength(1);
    expect(JSON.stringify(fake.log.promptCalls[0]!.input)).toContain('Synthetic fixture: $119.88 per year');
    // System text goes through initialPrompts on device; the response constraint is our JSON Schema.
    expect(JSON.stringify(fake.log.createCalls[0])).toContain('Return JSON only.');
    expect(fake.log.promptCalls[0]!.options).toMatchObject({ responseConstraint: P.jsonSchema });
  });

  it.each([['no LanguageModel global', null], ['model only downloadable', 'downloadable'], ['model unavailable', 'unavailable']] as const)(
    'PREFER_ON_DEVICE with %s → the SDK falls back to the cloud and reports in_cloud', async (_name, availability) => {
      if (availability) g.LanguageModel = makeFakeLanguageModel({ availability }).LanguageModel;
      const m = await model();
      const r = await m.generate(P, { fixtureId: 'fx', payload: PAYLOAD });
      expect(r).toMatchObject({ ok: true, source: 'in_cloud', value: { amount: '119.88' } });
      expect(calls).toHaveLength(1);
      const call = calls[0]!;
      expect(new URL(call.url).host).toBe('firebasevertexai.googleapis.com');
      expect(call.url).toContain('/models/gemini-3.5-flash-lite:generateContent');
      const body = JSON.parse(call.body) as { contents: { parts: { text: string }[] }[]; systemInstruction: unknown; generationConfig: Record<string, unknown> };
      expect(body.contents[0]!.parts[0]!.text).toBe(PAYLOAD);
      expect(JSON.stringify(body.systemInstruction)).toContain('Return JSON only.');
      // Cloud gets the cloud-safe schema (no size/pattern constraints; real 400 'too many states' on 28 Nov).
      expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', responseJsonSchema: cloudSafeJsonSchema(P.jsonSchema) });
      expect(JSON.stringify(body.generationConfig.responseJsonSchema)).not.toMatch(/"(maxLength|minLength|pattern|maxItems|minItems|minimum|maximum)"/);
    });

  it('ONLY_IN_CLOUD (comparison run) never prompts the on-device model, even when it is available', async () => {
    const fake = makeFakeLanguageModel({ availability: 'available', respond: () => '{"amount":"119.88"}' });
    g.LanguageModel = fake.LanguageModel;
    const m = await model();
    expect(await m.generate(P, { fixtureId: 'fx', payload: PAYLOAD }, 'only_in_cloud')).toMatchObject({ ok: true, source: 'in_cloud' });
    expect(fake.log.promptCalls).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });

  it('a non-allowlisted payload or id is refused before the SDK: no model, no availability probe, no prompt, no fetch', async () => {
    const fake = makeFakeLanguageModel({ availability: 'available', respond: () => '{"amount":"0.00"}' });
    g.LanguageModel = fake.LanguageModel;
    const m = await model();
    for (const input of [{ fixtureId: 'fx', payload: `${PAYLOAD} ` }, { fixtureId: 'fx', payload: PAYLOAD.replace('119.88', '119.89') }, { fixtureId: 'other', payload: PAYLOAD }, { fixtureId: '__proto__', payload: PAYLOAD }]) {
      expect(await m.generate(P, input)).toMatchObject({ ok: false, reason: 'capability_missing', source: 'unavailable', detail: 'input_not_in_fixture_allowlist' });
    }
    expect(await m.generate(P, { fixtureId: 'fx', payload: PAYLOAD }, 'only_on_device' as never)).toMatchObject({ ok: false, detail: 'mode_not_allowed' });
    expect(calls).toHaveLength(0);
    expect(fake.log).toEqual({ availabilityCalls: [], createCalls: [], promptCalls: [] });
  });

  it('schema-invalid output is rejected and still carries the real source', async () => {
    g.LanguageModel = makeFakeLanguageModel({ availability: 'available', respond: () => '{"amount":119.88,"extra":1}' }).LanguageModel;
    const m = await model();
    expect(await m.generate(P, { fixtureId: 'fx', payload: PAYLOAD })).toMatchObject({ ok: false, reason: 'invalid_output', source: 'on_device', detail: expect.stringMatching(/^schema (amount|\(root\)) (invalid_type|unrecognized_keys)( \+\d+)?$/) });
    delete g.LanguageModel;
    cloudText = 'not json';
    const c = await model();
    expect(await c.generate(P, { fixtureId: 'fx', payload: PAYLOAD })).toMatchObject({ ok: false, reason: 'invalid_output', source: 'in_cloud', detail: 'json_parse' });
  });

  it('rejects malformed allowlists, unpinned model ids, and reports device availability for display only', async () => {
    const app = initializeApp(TEST_CONFIG, 'cfg');
    expect(() => new HybridFixtureModel({ app, model: 'gemini-3.5-flash-lite', allowlist: { fx: 'abc' } })).toThrow();
    expect(() => new HybridFixtureModel({ app, model: 'https://evil.example/m', allowlist: {} })).toThrow();
    expect(await fixtureAllowed({}, { fixtureId: 'toString', payload: PAYLOAD })).toBe(false);
    const m = new HybridFixtureModel({ app, model: 'gemini-3.5-flash-lite', allowlist: {} });
    expect(await m.deviceAvailability()).toBe('api_missing');
    g.LanguageModel = makeFakeLanguageModel({ availability: 'downloadable' }).LanguageModel;
    expect(await m.deviceAvailability()).toBe('downloadable');
  });
});
