/**
 * F29 N2 classifyPattern through the REAL GuardedLocalModel and the real firebase browser SDK build,
 * with the testkit FAKE LanguageModel global — fake: not real inference. Proves the N2 prompt runs
 * only on the guarded on-device route (zero fetches) and that every adapter failure leaves the rules
 * findings unchanged. Real Gemini Nano N2 is NOT RUN (owner G0b).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, getApps } from 'firebase/app';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { makeFakeLanguageModel, makeRecordingFetch } from '@sd/testkit';
import { GuardedLocalModel, type PromptSpec } from '../src/index.js';
import { applyN2, buildN2Payload, compileOffer, N2_CLASSIFY_PROMPT, rulesExtract, scanPage, validateProposal, type N2Output } from '../../extract/src/index.js';

const TEST_CONFIG = { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' };
const N2: PromptSpec<N2Output> = N2_CLASSIFY_PROMPT;
const RENEW_Q = 'Your membership renews automatically every year at $119.88 until you cancel';

const page = (): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision: `sha256:${'ab'.repeat(32)}`,
  capturedAt: '2026-11-26T00:00:00Z', language: 'en', title: 'Fictional checkout', controls: [],
  snippets: [
    { role: 'heading', text: 'Fictional Yoga Club' },
    { role: 'price', text: 'Try 7 days free, then $119.88' },
    { role: 'total', text: 'Due today: $0.00' },
    { role: 'notice', text: 'Price includes all taxes and fees.' },
    { role: 'terms', text: `${RENEW_Q}. Cancel before your trial ends to avoid being charged.` },
    { role: 'notice', text: 'All times are UTC.' },
  ].map((s, i) => ({ evidenceId: `ev_s${i}`, ...s, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

let rec: ReturnType<typeof makeRecordingFetch>;
const realFetch = globalThis.fetch;
const g = globalThis as { LanguageModel?: unknown };
beforeEach(() => { rec = makeRecordingFetch(); globalThis.fetch = rec.fetch; delete g.LanguageModel; });
afterEach(async () => { globalThis.fetch = realFetch; delete g.LanguageModel; await Promise.all(getApps().map((a) => deleteApp(a))); });

async function rules() {
  const c = page();
  const r = await compileOffer(validateProposal(rulesExtract(c), c).proposal!, c, { now: c.capturedAt, merchantKey: 'fictional-store', zone: 'UTC' });
  const s = scanPage({ capture: c, offer: r.offer, firstCapture: c });
  if (s.status !== 'checked') throw new Error('checked');
  const payload = buildN2Payload(c, s.findings);
  if (!payload) throw new Error('payload');
  return { c, findings: s.findings, payload };
}

describe('N2 via GuardedLocalModel (fake LanguageModel: not real inference)', () => {
  it('a valid on-device answer adds a model explanation to the observed rules finding; zero fetches; text-only session', async () => {
    const { c, findings, payload } = await rules();
    const i = findings.findIndex((f) => f.category === 'renewal_not_near_price' && f.status === 'observed');
    expect(i).toBeGreaterThanOrEqual(0);
    const f = makeFakeLanguageModel({ availability: 'available', respond: () => JSON.stringify({ items: [{ findingIndex: i, category: 'renewal_not_near_price', explanation: 'The renewal is only stated in the terms.', evidenceRefs: [{ evidenceId: 'ev_s4', quote: RENEW_Q }] }] }) });
    g.LanguageModel = f.LanguageModel;
    const out = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(N2, payload.input);
    expect(out).toMatchObject({ ok: true, source: 'on_device', promptId: 'N2_classifyPattern' });
    const applied = applyN2(findings, out, c, payload);
    expect(applied.findings[i]?.modelNote).toMatchObject({ kind: 'explanation', source: 'on_device' });
    expect(applied.findings[i]?.status).toBe('observed');
    expect(rec.calls).toHaveLength(0);
    expect((f.log.createCalls[0] as { expectedInputs: unknown }).expectedInputs).toEqual([{ type: 'text', languages: ['en'] }]);
  });

  it('no LanguageModel, timeout, invalid JSON, oversized input → rules findings unchanged, zero fetches', async () => {
    const { c, findings, payload } = await rules();
    // capability missing
    expect(applyN2(findings, await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(N2, payload.input), c, payload).findings).toBe(findings);
    // timeout
    g.LanguageModel = makeFakeLanguageModel({ availability: 'available', respond: () => new Promise((r) => setTimeout(() => r('{"items":[]}'), 1000)) }).LanguageModel;
    const slow = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate({ ...N2, timeoutMs: 50 }, payload.input);
    expect(slow).toMatchObject({ ok: false, reason: 'timeout' });
    expect(applyN2(findings, slow, c, payload).findings).toBe(findings);
    await Promise.all(getApps().map((a) => deleteApp(a)));
    // invalid output
    g.LanguageModel = makeFakeLanguageModel({ availability: 'available', respond: () => 'this page is fine' }).LanguageModel;
    const bad = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(N2, payload.input);
    expect(bad).toMatchObject({ ok: false, reason: 'invalid_output' });
    expect(applyN2(findings, bad, c, payload).findings).toBe(findings);
    // oversized
    const big = await new GuardedLocalModel({ firebaseConfig: TEST_CONFIG }).generate(N2, { ...payload.input, records: [{ evidenceId: 'ev_x', role: 'terms', text: 'x'.repeat(N2.maxInputChars) }] });
    expect(big).toMatchObject({ ok: false, reason: 'input_too_large' });
    expect(applyN2(findings, big, c, payload).findings).toBe(findings);
    expect(rec.calls).toHaveLength(0);
  });
});
