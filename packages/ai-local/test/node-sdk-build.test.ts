/**
 * Under Node export conditions @firebase/ai resolves to index.node.mjs, which never registers the
 * Chrome adapter factory: every call would go to the cloud regardless of mode. Invariant 7 must
 * refuse here even though the (fake) LanguageModel reports 'available'.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { deleteApp, getApps } from 'firebase/app';
import { GuardedLocalModel, type PromptSpec } from '../src/index.js';
import { CANARY, makeFakeLanguageModel, makeRecordingFetch } from '@sd/testkit';

const TEST_CONFIG = { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' };
const Out = z.strictObject({ amount: z.string() });
const P: PromptSpec<z.infer<typeof Out>> = { id: 'N1_test', version: 't1', system: 's', jsonSchema: z.toJSONSchema(Out) as Record<string, unknown>, schema: Out, maxInputChars: 2000, timeoutMs: 500 };
const g = globalThis as { LanguageModel?: unknown };
const realFetch = globalThis.fetch;
let rec: ReturnType<typeof makeRecordingFetch>;
beforeEach(() => { rec = makeRecordingFetch(); globalThis.fetch = rec.fetch; });
afterEach(async () => { globalThis.fetch = realFetch; delete g.LanguageModel; await Promise.all(getApps().map((a) => deleteApp(a))); });

describe('SDK build without Chrome adapter (Node build)', () => {
  it('refuses with sdk_adapter_absent and makes zero fetches even when LanguageModel is available', async () => {
    const f = makeFakeLanguageModel({ availability: 'available', respond: () => '{"amount":"1"}' });
    g.LanguageModel = f.LanguageModel;
    const m = new GuardedLocalModel({ firebaseConfig: TEST_CONFIG });
    const r = await m.generate(P, [{ text: CANARY.checkout }]);
    expect(r).toMatchObject({ ok: false, reason: 'capability_missing', detail: 'sdk_adapter_absent' });
    expect(rec.calls).toHaveLength(0);
    expect(f.log.promptCalls).toHaveLength(0);
    expect(await m.arm(P)).toEqual({ state: 'error', message: 'sdk_adapter_absent' });
    expect(rec.calls).toHaveLength(0);
  });
});
