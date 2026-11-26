/**
 * Fail-closed tests against the REAL firebase@13.4.0 SDK in Node, with a fake LanguageModel and a
 * recording fetch. Each test asserts zero fetch attempts; the control test proves the recorder
 * sees the SDK's cloud fallthrough, so a green result is meaningful.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { initializeApp, deleteApp, getApps } from 'firebase/app';
import { getAI, getGenerativeModel, InferenceMode } from 'firebase/ai';
import { GuardedLocalModel, type PromptSpec } from '../src/index.js';
import { CANARY, containsCanary, makeFakeLanguageModel, makeRecordingFetch } from '@sd/testkit';

// Synthetic, test-only Firebase config. ONLY_ON_DEVICE never contacts it; the recorder proves that.
const TEST_CONFIG = { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' };

const Out = z.strictObject({ amount: z.string(), quote: z.string() });
const P: PromptSpec<z.infer<typeof Out>> = {
  id: 'N1_test', version: 't1', system: 'Return JSON only.', jsonSchema: z.toJSONSchema(Out) as Record<string, unknown>,
  schema: Out, maxInputChars: 2000, timeoutMs: 500,
};
const payload = [{ evidenceId: 'ev_1', text: `Renews at $119.88 ${CANARY.checkout}` }];

let rec: ReturnType<typeof makeRecordingFetch>;
const realFetch = globalThis.fetch;
const g = globalThis as { LanguageModel?: unknown };

beforeEach(() => { rec = makeRecordingFetch(); globalThis.fetch = rec.fetch; delete g.LanguageModel; });
afterEach(async () => { globalThis.fetch = realFetch; delete g.LanguageModel; await Promise.all(getApps().map((a) => deleteApp(a))); });

describe('control: the SDK defect is real and the recorder detects it', () => {
  it('raw ONLY_ON_DEVICE with no LanguageModel sends the prompt to the cloud (firebase-js-sdk#10635)', async () => {
    const app = initializeApp(TEST_CONFIG, 'control');
    const m = getGenerativeModel(getAI(app), { mode: InferenceMode.ONLY_ON_DEVICE });
    const r = await m.generateContent(`private ${CANARY.checkout}`);
    expect(r.response.inferenceSource).toBe('in_cloud');
    expect(rec.calls.length).toBe(1);
    expect(rec.calls[0]!.url).toContain('firebasevertexai.googleapis.com');
    expect(containsCanary(rec.calls[0]!.body)).toBe(CANARY.checkout);
  });
});

describe('GuardedLocalModel fails closed', () => {
  it('LanguageModel missing → capability_missing, SDK never reached, zero fetches', async () => {
    const events: string[] = [];
    const m = new GuardedLocalModel({ firebaseConfig: TEST_CONFIG, onEvent: (e) => events.push(e.type) });
    const r = await m.generate(P, payload);
    expect(r).toMatchObject({ ok: false, reason: 'capability_missing', source: 'unavailable' });
    expect(rec.calls).toHaveLength(0);
    expect(getApps()).toHaveLength(0); // no Firebase app was even created
    expect(events).toContain('guard_refused');
  });

  it('arm() with LanguageModel missing reports api_missing (does not trust initializeDeviceModel)', async () => {
    const m = new GuardedLocalModel({ firebaseConfig: TEST_CONFIG });
    expect(await m.arm(P)).toEqual({ state: 'api_missing' });
    expect(getApps()).toHaveLength(0);
    expect(rec.calls).toHaveLength(0);
  });

  it('availability unavailable → model_unavailable, no create, zero fetches', async () => {
    const f = makeFakeLanguageModel({ availability: 'unavailable' });
    g.LanguageModel = f.LanguageModel;
    const r = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(P, payload);
    expect(r).toMatchObject({ ok: false, reason: 'model_unavailable' });
    expect(f.log.createCalls).toHaveLength(0);
    expect(rec.calls).toHaveLength(0);
  });

  it('availability throws → error state, refuses', async () => {
    const f = makeFakeLanguageModel({ availability: async () => { throw new DOMException('x', 'NotSupportedError'); } });
    g.LanguageModel = f.LanguageModel;
    const r = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(P, payload);
    expect(r.ok).toBe(false);
    expect(rec.calls).toHaveLength(0);
  });

  it('LanguageModel removed after model creation → refused before the SDK call', async () => {
    const f = makeFakeLanguageModel({ availability: 'available', respond: () => JSON.stringify({ amount: '11988', quote: 'Renews at $119.88' }) });
    g.LanguageModel = f.LanguageModel;
    const m = new GuardedLocalModel({ firebaseConfig: TEST_CONFIG });
    expect((await m.generate(P, payload)).ok).toBe(true);
    delete g.LanguageModel;
    const r = await m.generate(P, payload);
    expect(r).toMatchObject({ ok: false, reason: 'capability_missing' });
    expect(rec.calls).toHaveLength(0);
  });

  it('oversized input is refused before any session is created', async () => {
    const f = makeFakeLanguageModel({ availability: 'available' });
    g.LanguageModel = f.LanguageModel;
    const r = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(P, [{ text: 'x'.repeat(5000) }]);
    expect(r).toMatchObject({ ok: false, reason: 'input_too_large' });
    expect(f.log.createCalls).toHaveLength(0);
  });
});

describe('GuardedLocalModel happy path (fake model: logic only, NOT real inference)', () => {
  it('passes text-only options, system prompt and JSON-Schema constraint; validates output', async () => {
    const f = makeFakeLanguageModel({ availability: 'available', respond: () => JSON.stringify({ amount: '11988', quote: 'Renews at $119.88' }) });
    g.LanguageModel = f.LanguageModel;
    const r = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(P, payload);
    expect(r).toMatchObject({ ok: true, source: 'on_device', value: { amount: '11988' } });
    expect(rec.calls).toHaveLength(0);
    const create = f.log.createCalls[0] as { expectedInputs: unknown; initialPrompts: unknown };
    expect(create.expectedInputs).toEqual([{ type: 'text', languages: ['en'] }]);
    expect(create.initialPrompts).toEqual([{ role: 'system', content: [{ type: 'text', value: 'Return JSON only.' }] }]);
    expect((f.log.promptCalls[0]!.options as { responseConstraint: unknown }).responseConstraint).toEqual(P.jsonSchema);
    expect(JSON.stringify(f.log.availabilityCalls[0])).not.toContain('image');
  });

  it('invalid JSON and schema-violating output are rejected', async () => {
    for (const out of ['not json', JSON.stringify({ amount: 1, quote: 'x' }), JSON.stringify({ amount: '1', quote: 'x', extra: true })]) {
      const f = makeFakeLanguageModel({ availability: 'available', respond: () => out });
      g.LanguageModel = f.LanguageModel;
      const r = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(P, payload);
      expect(r).toMatchObject({ ok: false, reason: 'invalid_output' });
      await Promise.all(getApps().map((a) => deleteApp(a)));
    }
    expect(rec.calls).toHaveLength(0);
  });

  it('timeout yields a timeout failure, not a fallback', async () => {
    const f = makeFakeLanguageModel({ availability: 'available', respond: () => new Promise((res) => setTimeout(() => res('{}'), 2000)) });
    g.LanguageModel = f.LanguageModel;
    const r = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(P, payload);
    expect(r).toMatchObject({ ok: false, reason: 'timeout' });
    expect(rec.calls).toHaveLength(0);
  });

  it('audit events never contain payload text', async () => {
    const f = makeFakeLanguageModel({ availability: 'available', respond: () => JSON.stringify({ amount: '1', quote: 'q' }) });
    g.LanguageModel = f.LanguageModel;
    const events: unknown[] = [];
    await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG, onEvent: (e) => events.push(e) }).generate(P, payload);
    expect(containsCanary(JSON.stringify(events))).toBeNull();
  });
});

describe('model cache (review M5)', () => {
  it('a changed prompt version/system/schema creates a new model with the new configuration', async () => {
    const f = makeFakeLanguageModel({ availability: 'available', respond: () => JSON.stringify({ amount: '1', quote: 'q' }) });
    g.LanguageModel = f.LanguageModel;
    const m = new GuardedLocalModel({ firebaseConfig: TEST_CONFIG });
    await m.generate(P, payload);
    await m.generate({ ...P, version: 't2', system: 'Changed system.' }, payload);
    const systems = f.log.createCalls.map((c) => JSON.stringify((c as { initialPrompts: unknown }).initialPrompts));
    expect(systems.some((x) => x.includes('Changed system.'))).toBe(true);
    expect(rec.calls).toHaveLength(0);
  });
});

