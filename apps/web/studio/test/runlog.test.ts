// @vitest-environment node
/**
 * F22: the studio's "Download run log" is a reproducible persisted proof of a run. Every run here
 * uses the labelled FAKE generator (test-only, not real inference). A real Firebase AI Logic (G0c)
 * run is NOT RUN; that is the owner's step.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PUBLIC_CORPUS } from '@sd/ai-cloud';
import type { InferenceOutcome } from '@sd/domain';
import { checkReport } from '../../../../evidence/schema/validate-harness-report.mjs';
import { replay, type RunLog } from '../../../../packages/extract/test/c2-replay.js';
import { runC1, runC2, type CloudRun } from '../src/logic.js';
import { buildRunLog, FAKE_LABEL, FIREBASE_SDK_VERSION } from '../src/runlog.js';
import type { ClauseFactValidation, ScenarioValidation } from '../src/deps.js';
import { FAKE_C1, FAKE_C2, fakeGenerator } from './fake-generator.js';

const FIT = PUBLIC_CORPUS[0]!;
const clock = () => Date.parse('2026-11-26T10:00:00Z');

async function fakeRuns(): Promise<{ c1: CloudRun<ClauseFactValidation>; c2: CloudRun<ScenarioValidation> }> {
  const gen = fakeGenerator({ C1_interpretPublicPolicy: FAKE_C1, C2_generateTestCandidates: FAKE_C2 });
  const c1 = await runC1(gen, 'gemini-3.5-flash-lite', FIT, clock);
  const c2 = await runC2(gen, 'gemini-3.5-flash-lite', FIT, c1.validation!.accepted, clock);
  return { c1, c2 };
}

describe('F22 studio run log (fake adapter, not real inference)', () => {
  it('a fake-adapter export passes the harness checker and replay() reproduces its accepted/rejected counts', async () => {
    const { c1, c2 } = await fakeRuns();
    const f = buildRunLog('fake', c1, c2);
    if (!f.ok) throw new Error(f.reason);
    const log = JSON.parse(f.json) as RunLog & { observed: { c1: unknown; c2: unknown } };
    expect(log.label).toBe(FAKE_LABEL);
    expect(checkReport(log.report)).toEqual([]);
    expect(log.report).toMatchObject({ harness: 'ci-fake-adapter', inferenceSource: 'fake_adapter', sdk: { name: 'none', version: 'none' }, syntheticOnly: true, outcome: 'ok', inputDocIds: [FIT.id] });
    // The raw envelopes are what the adapter returned, and both accepted and rejected items are recorded.
    expect(log.c1).toEqual(FAKE_C1);
    expect(log.c2).toEqual(FAKE_C2);
    expect(log.observed).toEqual({ c1: { accepted: 3, rejected: { quote_not_found: 1 } }, c2: { accepted: 2, rejected: { unknown_template: 1 } } });
    expect(log.report['counts']).toEqual({ accepted: 2, rejected: 1 });
    // Replaying the persisted file through the real validator reproduces the studio's own verdicts.
    const r = await replay(log);
    expect(r.pins.c1).toEqual(log.observed.c1);
    expect(r.pins.c2).toEqual(log.observed.c2);
    expect((await replay(JSON.parse(f.json) as RunLog)).pack?.digest).toBe(r.pack?.digest);
    expect(f.filename).toMatch(/^fake-adapter-runlog-fictional-fitness-plus-terms-v1-20261126T100000z\.json$/);
  });

  it('a fake adapter can never claim G0c or in_cloud, even when its outcomes say in_cloud', async () => {
    const { c1, c2 } = await fakeRuns();
    expect(c2.outcome.source).toBe('in_cloud'); // the test fake reports in_cloud…
    const f = buildRunLog('fake', c1, c2);
    if (!f.ok) throw new Error(f.reason);
    expect(f.log.report['harness']).toBe('ci-fake-adapter'); // …but the log is still a fake-adapter log
    expect(f.log.report['inferenceSource']).toBe('fake_adapter');
    expect(f.log.report['modelId']).toBe('fake-model-not-real-inference');
    expect(f.json).not.toMatch(/G0c|"in_cloud"|"firebase"/);
    // Relabelling it as G0c is caught by the checker.
    expect(checkReport({ ...f.log.report, harness: 'G0c-cloud-policy' }).length).toBeGreaterThan(0);
  });

  it('real adapter kind: source copied from the outcome; a non-cloud source is recorded as failed, never a pass', async () => {
    const { c1, c2 } = await fakeRuns();
    const real = buildRunLog('firebase-ai-logic', c1, c2);
    if (!real.ok) throw new Error(real.reason);
    expect(real.log.report).toMatchObject({ harness: 'G0c-cloud-policy', inferenceSource: 'in_cloud', sdk: { name: 'firebase', version: FIREBASE_SDK_VERSION }, outcome: 'ok', modelId: 'gemini-3.5-flash-lite' });
    expect(checkReport(real.log.report)).toEqual([]);
    const unknownSrc = { ...c2, outcome: { ...c2.outcome, source: 'unknown' } as InferenceOutcome<unknown> };
    const r2 = buildRunLog('firebase-ai-logic', c1, unknownSrc);
    if (!r2.ok) throw new Error(r2.reason);
    expect(r2.log.report).toMatchObject({ inferenceSource: 'unknown', outcome: 'failed', failureReason: 'source_not_in_cloud' });
    expect(checkReport(r2.log.report)).toEqual([]);
    const failedC2: CloudRun<ScenarioValidation> = { ...c2, outcome: { ok: false, reason: 'timeout', source: 'unknown', detail: 'Error' }, rawItems: [], validation: null };
    const r3 = buildRunLog('firebase-ai-logic', c1, failedC2);
    if (!r3.ok) throw new Error(r3.reason);
    expect(r3.log.report).toMatchObject({ outcome: 'failed', failureReason: 'timeout' });
    expect(r3.log.c2).toBeNull();
    expect(checkReport(r3.log.report)).toEqual([]);
  });

  it('no token, key, header or config patterns in the file; no free-text error details', async () => {
    const { c1 } = await fakeRuns();
    const failedC2: CloudRun<ScenarioValidation> = { ...c1, promptId: 'C2_generateTestCandidates', outcome: { ok: false, reason: 'sdk_error', source: 'unknown', detail: 'FirebaseError: AIza-secret-detail X-Firebase-AppCheck' }, rawItems: [], validation: null };
    for (const kind of ['fake', 'firebase-ai-logic'] as const) {
      const f = buildRunLog(kind, c1, failedC2);
      if (!f.ok) throw new Error(f.reason);
      expect(f.json).not.toMatch(/AIza|apiKey|api_key|appCheck|App-?Check|x-goog|Bearer|token|authorization|projectId|appId|FirebaseError/i);
    }
  });

  it('refuses without a run and never mixes documents', async () => {
    const { c1, c2 } = await fakeRuns();
    expect(buildRunLog('fake', null, null)).toEqual({ ok: false, reason: 'no_runs' });
    expect(buildRunLog('fake', c1, { ...c2, docId: 'fictional-meal-box-terms-v1' })).toEqual({ ok: false, reason: 'run_document_mismatch' });
  });

  it('FIREBASE_SDK_VERSION equals the firebase version pinned for the studio build', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['firebase']).toBe(FIREBASE_SDK_VERSION);
  });
});
