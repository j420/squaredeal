/**
 * F40: the public cloud adapter labels a result in_cloud ONLY when the SDK response says
 * inferenceSource === 'in_cloud'. Missing (undefined) or contradictory metadata → source_mismatch,
 * never an in_cloud label from a constant.
 *
 * MOCKED SDK RESPONSE (test-only fake; NOT a real cloud call — that is G0c, NOT RUN): the real
 * firebase/ai model object is created, then its generateContent is replaced with a canned response
 * whose inferenceSource is chosen by the test. Only allowlisted synthetic public documents are used.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { deleteApp, getApps, initializeApp } from 'firebase/app';
import { makeRecordingFetch } from '@sd/testkit';

const mocked = vi.hoisted(() => ({ source: undefined as unknown, calls: 0 }));
vi.mock('firebase/ai', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/ai')>();
  return {
    ...real,
    getGenerativeModel: (...args: Parameters<typeof real.getGenerativeModel>) => {
      const m = real.getGenerativeModel(...args);
      Object.defineProperty(m, 'generateContent', {
        value: async () => { mocked.calls++; return { response: { inferenceSource: mocked.source, text: () => JSON.stringify({ facts: ['synthetic'] }) } }; },
      });
      return m;
    },
  };
});

const { PublicCloudModel, PUBLIC_CORPUS } = await import('../src/index.js');
const Out = z.strictObject({ facts: z.array(z.string()).max(5) });
const P = { id: 'C1_test', version: 't', system: 'Extract.', jsonSchema: z.toJSONSchema(Out) as Record<string, unknown>, schema: Out, timeoutMs: 1000 };
const realFetch = globalThis.fetch;
let rec: ReturnType<typeof makeRecordingFetch>;
beforeEach(() => { rec = makeRecordingFetch(); globalThis.fetch = rec.fetch; mocked.calls = 0; });
afterEach(async () => { globalThis.fetch = realFetch; await Promise.all(getApps().map((a) => deleteApp(a))); });
const model = () => new PublicCloudModel({ app: initializeApp({ apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' }, `s${getApps().length}`), model: 'gemini-3.5-flash-lite' });

describe('PublicCloudModel: source label only from the SDK metadata (mocked response, NOT a real cloud call)', () => {
  it("control: inferenceSource 'in_cloud' → ok, labelled in_cloud", async () => {
    mocked.source = 'in_cloud';
    const r = await model().generate(P, PUBLIC_CORPUS[0]!);
    expect(r).toMatchObject({ ok: true, source: 'in_cloud', value: { facts: ['synthetic'] } });
    expect(mocked.calls).toBe(1);
  });

  it('undefined inferenceSource (missing metadata) → source_mismatch, source unknown, never in_cloud', async () => {
    mocked.source = undefined;
    const r = await model().generate(P, PUBLIC_CORPUS[0]!);
    expect(r).toEqual({ ok: false, reason: 'source_mismatch', source: 'unknown', detail: 'expected_in_cloud' });
  });

  it("'on_device' on a cloud call (contradictory) → source_mismatch, labelled with what the SDK said", async () => {
    mocked.source = 'on_device';
    const r = await model().generate(P, PUBLIC_CORPUS[0]!);
    expect(r).toEqual({ ok: false, reason: 'source_mismatch', source: 'on_device', detail: 'expected_in_cloud' });
  });

  it('any other value (wrong case, object, empty) → source_mismatch / unknown; the raw value is never echoed', async () => {
    for (const v of ['IN_CLOUD', '', { s: 'in_cloud' }, null, 'in_cloud ']) {
      mocked.source = v;
      const r = await model().generate(P, PUBLIC_CORPUS[0]!);
      expect(r).toEqual({ ok: false, reason: 'source_mismatch', source: 'unknown', detail: 'expected_in_cloud' });
    }
    expect(rec.calls).toHaveLength(0); // the mocked response never touched the network
  });
});
