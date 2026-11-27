/**
 * F27 failed init: a model download that fails (LanguageModel.create rejects inside the SDK's
 * initializeDeviceModel), or the SDK throwing while the model object is created, fails CLOSED:
 * arm() resolves to an 'error' capability (it never throws and never reports ready), a later
 * generate() refuses before any prompt, and no request leaves (recording fetch sees zero calls).
 *
 * The real firebase/ai browser build is used (aliased in vitest.config.ts); only
 * getGenerativeModel can be made to throw by a test switch. The LanguageModel global is the testkit
 * FAKE (logic only, NOT real inference; a real failed download on device is G0b, NOT RUN).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { deleteApp, getApps } from 'firebase/app';
import { CANARY, makeFakeLanguageModel, makeRecordingFetch } from '@sd/testkit';

const sw = vi.hoisted(() => ({ throwOnCreate: null as Error | null }));

vi.mock('firebase/ai', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/ai')>();
  return {
    ...real,
    getGenerativeModel: (...args: Parameters<typeof real.getGenerativeModel>) => {
      if (sw.throwOnCreate) throw sw.throwOnCreate;
      return real.getGenerativeModel(...args);
    },
  };
});

const { GuardedLocalModel } = await import('../src/index.js');
type Spec = import('../src/index.js').PromptSpec<{ amount: string; quote: string }>;

const TEST_CONFIG = { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' };
const Out = z.strictObject({ amount: z.string(), quote: z.string() });
const P: Spec = { id: 'N1_test', version: 't1', system: 'Return JSON only.', jsonSchema: z.toJSONSchema(Out) as Record<string, unknown>, schema: Out, maxInputChars: 2000, timeoutMs: 500 };
const payload = [{ evidenceId: 'ev_1', text: `Renews at $119.88 ${CANARY.checkout}` }];
const OK = JSON.stringify({ amount: '11988', quote: 'Renews at $119.88' });

const g = globalThis as { LanguageModel?: unknown };
const realFetch = globalThis.fetch;
let rec: ReturnType<typeof makeRecordingFetch>;
beforeEach(() => { rec = makeRecordingFetch(); globalThis.fetch = rec.fetch; sw.throwOnCreate = null; delete g.LanguageModel; });
afterEach(async () => { globalThis.fetch = realFetch; sw.throwOnCreate = null; delete g.LanguageModel; await Promise.all(getApps().map((a) => deleteApp(a))); });

describe('F27 failed init fails closed (fake LanguageModel, NOT real inference)', () => {
  for (const availability of ['downloadable', 'downloading'] as const) {
    it(`${availability}: the download fails (create rejects) → arm() resolves 'error', generate() refuses, zero fetches`, async () => {
      const f = makeFakeLanguageModel({
        availability, respond: () => OK, progress: [0.25, 0.5],
        createError: () => new DOMException('download failed', 'NetworkError'),
      });
      g.LanguageModel = f.LanguageModel;
      const m = new GuardedLocalModel({ firebaseConfig: TEST_CONFIG });
      const progress: number[] = [];
      const cap = await m.arm(P, (x) => progress.push(x));
      expect(cap).toEqual({ state: 'error', message: 'NetworkError' });
      expect(m.capability).toEqual({ state: 'error', message: 'NetworkError' });
      expect(f.log.createCalls.length).toBeGreaterThan(0); // the SDK really tried to download
      expect(progress).toEqual([0.25, 0.5]); // progress was reported, then the failure was not taken as ready

      const r = await m.generate(P, payload);
      // Chrome still says the model is not downloaded: the call is refused before any prompt.
      expect(r).toMatchObject({ ok: false, reason: 'model_unavailable', source: 'unavailable' });
      expect(f.log.promptCalls).toHaveLength(0);
      expect(rec.calls).toHaveLength(0);
    });
  }

  it('the SDK throws while creating the model → arm() resolves sdk_init_<name>, generate() → sdk_error, zero fetches', async () => {
    const f = makeFakeLanguageModel({ availability: 'downloadable', respond: () => OK });
    g.LanguageModel = f.LanguageModel;
    sw.throwOnCreate = new TypeError('sdk init failed');
    const m = new GuardedLocalModel({ firebaseConfig: TEST_CONFIG });
    expect(await m.arm(P)).toEqual({ state: 'error', message: 'sdk_init_TypeError' });
    expect(f.log.createCalls).toHaveLength(0);

    g.LanguageModel = makeFakeLanguageModel({ availability: 'available', respond: () => OK }).LanguageModel;
    const r = await m.generate(P, payload);
    expect(r).toMatchObject({ ok: false, reason: 'sdk_error', source: 'unavailable', detail: 'init:TypeError' });
    expect(rec.calls).toHaveLength(0);
  });

  it('init resolves but Chrome still reports the model as not downloaded → error download_incomplete, never ready', async () => {
    const f = makeFakeLanguageModel({ availability: 'downloadable', respond: () => OK });
    g.LanguageModel = f.LanguageModel;
    const m = new GuardedLocalModel({ firebaseConfig: TEST_CONFIG });
    expect(await m.arm(P)).toEqual({ state: 'error', message: 'download_incomplete' });
    expect(await m.generate(P, payload)).toMatchObject({ ok: false, reason: 'model_unavailable' });
    expect(f.log.promptCalls).toHaveLength(0);
    expect(rec.calls).toHaveLength(0);
  });

  it('F40: the on-device prompt() throws → sdk_error with source unknown (no answer, never a source claim), zero fetches', async () => {
    const f = makeFakeLanguageModel({ availability: 'available', respond: () => { throw new DOMException('model crashed', 'UnknownError'); } });
    g.LanguageModel = f.LanguageModel;
    const r = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(P, payload);
    expect(r).toMatchObject({ ok: false, reason: 'sdk_error', source: 'unknown' });
    expect(f.log.promptCalls).toHaveLength(1);
    expect(rec.calls).toHaveLength(0);
  });

  it('control: the download completes → arm() re-reads the capability (available) and a call runs on device', async () => {
    let downloaded = false;
    const f = makeFakeLanguageModel({ availability: async () => (downloaded ? 'available' : 'downloadable'), respond: () => OK });
    const create = (f.LanguageModel as { create: (o: unknown) => Promise<unknown> }).create;
    (f.LanguageModel as { create: (o: unknown) => Promise<unknown> }).create = async (o) => { const s = await create(o); downloaded = true; return s; };
    g.LanguageModel = f.LanguageModel;
    const m = new GuardedLocalModel({ firebaseConfig: TEST_CONFIG });
    expect(await m.arm(P)).toEqual({ state: 'available' });
    expect(await m.generate(P, payload)).toMatchObject({ ok: true, source: 'on_device' });
    expect(rec.calls).toHaveLength(0);
  });

  it('F26 bounded retry on the same local route: a failed download, then a user retry that succeeds; never a cloud call', async () => {
    let fail = true;
    let downloaded = false;
    const f = makeFakeLanguageModel({ availability: async () => (downloaded ? 'available' : 'downloadable'), respond: () => OK });
    const create = (f.LanguageModel as { create: (o: unknown) => Promise<unknown> }).create;
    (f.LanguageModel as { create: (o: unknown) => Promise<unknown> }).create = async (o) => {
      const s = await create(o);
      if (fail) throw new DOMException('offline', 'NetworkError');
      downloaded = true; return s;
    };
    g.LanguageModel = f.LanguageModel;
    const m = new GuardedLocalModel({ firebaseConfig: TEST_CONFIG });
    expect((await m.arm(P)).state).toBe('error');
    expect((await m.generate(P, payload)).ok).toBe(false);
    fail = false;
    expect(await m.arm(P)).toEqual({ state: 'available' }); // same instance, same ONLY_ON_DEVICE route
    expect(await m.generate(P, payload)).toMatchObject({ ok: true, source: 'on_device' });
    expect(rec.calls).toHaveLength(0);
  });
});
