/**
 * F40: the guarded adapter labels a result only from the inferenceSource the SDK returned.
 *
 * MOCKED SDK (logic only, NOT real inference): the real firebase/ai browser build creates the model
 * (so the real ONLY_ON_DEVICE adapter check runs), then generateContent on that model object is
 * replaced with a canned response whose inferenceSource is set by the test. A fake LanguageModel
 * makes the capability guard report 'available'. Real on_device metadata stays NOT RUN (G0b).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { deleteApp, getApps } from 'firebase/app';
import { CANARY, containsCanary, makeFakeLanguageModel, makeRecordingFetch } from '@sd/testkit';

const mocked = vi.hoisted(() => ({ source: undefined as unknown, generateCalls: 0 }));

vi.mock('firebase/ai', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/ai')>();
  return {
    ...real,
    getGenerativeModel: (...args: Parameters<typeof real.getGenerativeModel>) => {
      const m = real.getGenerativeModel(...args);
      // Replace only the network-facing call; the adapter object the SDK attached is untouched.
      Object.defineProperty(m, 'generateContent', {
        value: async () => {
          mocked.generateCalls++;
          return { response: { inferenceSource: mocked.source, text: () => JSON.stringify({ amount: '11988', quote: 'Renews at $119.88' }) } };
        },
      });
      return m;
    },
  };
});

const { GuardedLocalModel } = await import('../src/index.js');
type Spec = import('../src/index.js').PromptSpec<{ amount: string; quote: string }>;
type Ev = import('../src/index.js').LocalEvent;

const TEST_CONFIG = { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' };
const Out = z.strictObject({ amount: z.string(), quote: z.string() });
const P: Spec = { id: 'N1_test', version: 't1', system: 'Return JSON only.', jsonSchema: z.toJSONSchema(Out) as Record<string, unknown>, schema: Out, maxInputChars: 2000, timeoutMs: 500 };
const payload = [{ evidenceId: 'ev_1', text: `Renews at $119.88 ${CANARY.checkout}` }];

const g = globalThis as { LanguageModel?: unknown };
const realFetch = globalThis.fetch;
let rec: ReturnType<typeof makeRecordingFetch>;
beforeEach(() => {
  rec = makeRecordingFetch(); globalThis.fetch = rec.fetch;
  g.LanguageModel = makeFakeLanguageModel({ availability: 'available' }).LanguageModel;
  mocked.generateCalls = 0;
});
afterEach(async () => { globalThis.fetch = realFetch; delete g.LanguageModel; await Promise.all(getApps().map((a) => deleteApp(a))); });

async function run(source: unknown): Promise<{ r: Awaited<ReturnType<InstanceType<typeof GuardedLocalModel>['generate']>>; events: Ev[] }> {
  mocked.source = source;
  const events: Ev[] = [];
  const r = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG, onEvent: (e) => events.push(e) }).generate(P, payload);
  return { r, events };
}

describe('GuardedLocalModel: non-local inferenceSource is discarded (mocked SDK response)', () => {
  it("inferenceSource 'in_cloud' → {ok:false, reason:'source_mismatch', source:'in_cloud'} plus a failed run event", async () => {
    const { r, events } = await run('in_cloud');
    expect(mocked.generateCalls).toBe(1); // the mocked SDK call was reached (the guard permitted it)
    expect(r).toMatchObject({ ok: false, reason: 'source_mismatch', source: 'in_cloud' });
    expect('value' in r).toBe(false); // the parsed value is never returned
    const runs = events.filter((e) => e.type === 'run');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ type: 'run', promptId: 'N1_test', source: 'in_cloud', ok: false });
    expect(containsCanary(JSON.stringify(events))).toBeNull();
    expect(rec.calls).toHaveLength(0);
  });

  it("inferenceSource undefined → {ok:false, reason:'source_mismatch', source:'unknown'} plus a failed run event", async () => {
    const { r, events } = await run(undefined);
    expect(mocked.generateCalls).toBe(1);
    expect(r).toMatchObject({ ok: false, reason: 'source_mismatch', source: 'unknown' });
    const runs = events.filter((e) => e.type === 'run');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ type: 'run', source: 'undefined', ok: false });
    expect(containsCanary(JSON.stringify(events))).toBeNull();
    expect(rec.calls).toHaveLength(0);
  });

  it('an unrecognised source string is also discarded as unknown', async () => {
    const { r } = await run('ON_DEVICE'); // wrong case: not the SDK enum value
    expect(r).toMatchObject({ ok: false, reason: 'source_mismatch', source: 'unknown' });
  });

  it("control: inferenceSource 'on_device' with the same mock is accepted (so the rejections above are meaningful)", async () => {
    const { r, events } = await run('on_device');
    expect(r).toMatchObject({ ok: true, source: 'on_device', value: { amount: '11988' } });
    expect(events.filter((e) => e.type === 'run')[0]).toMatchObject({ source: 'on_device', ok: true });
  });
});
