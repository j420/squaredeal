/** Studio orchestration with a labelled FAKE generator (no cloud) and the real validator/engine. */
import { describe, expect, it } from 'vitest';
import { PUBLIC_CORPUS } from '@sd/ai-cloud';
import { assemblePack, compare, runC1, runC2 } from '../src/logic.js';
import { FAKE_C1, FAKE_C2, fakeGenerator } from './fake-generator.js';

const FIT = PUBLIC_CORPUS[0]!;
const clock = () => Date.parse('2026-11-26T10:00:00Z');

describe('studio logic', () => {
  it('a failed cloud call yields no items and no validation (nothing fabricated)', async () => {
    const run = await runC1(fakeGenerator({}), 'gemini-3.5-flash-lite', FIT, clock);
    expect(run.outcome.ok).toBe(false);
    expect(run.rawItems).toEqual([]);
    expect(run.validation).toBeNull();
    expect(await assemblePack(FIT, run, null, '2026-11-26T10:00:00Z')).toEqual({ ok: false, issues: ['no_valid_c1_output'] });
  });

  it('C1 → C2 (enum-only extra) → validator → pack (imported-candidate) → local comparison with honest counts', async () => {
    const gen = fakeGenerator({ C1_interpretPublicPolicy: FAKE_C1, C2_generateTestCandidates: FAKE_C2 });
    const c1 = await runC1(gen, 'gemini-3.5-flash-lite', FIT, clock);
    expect(c1.receivedAt).toBe('2026-11-26T10:00:00Z');
    expect(c1.validation!.facts.map((f) => f.ok)).toEqual([true, true, true, false]);
    const c2 = await runC2(gen, 'gemini-3.5-flash-lite', FIT, c1.validation!.accepted, clock);
    expect(gen.calls[1]!.extra).toEqual({ templates: 'cancel_timing,access_retention', fact_0: 'cancellation.effectiveOn=completion', fact_1: 'cancellation.processingMaxHours=72', fact_2: 'cancellation.accessEnd=at_period_end' });
    expect(c2.validation!.verdicts.map((v) => (v.ok ? 'ok' : v.reasons.join()))).toEqual(['ok', 'ok', 'unknown_template']);
    const p = await assemblePack(FIT, c1, c2, '2026-11-26T10:00:00Z');
    if (!p.ok) throw new Error(p.issues.join());
    expect(p.trust).toBe('imported-candidate');
    expect(p.pack.reviewState).toBe('candidate');
    expect(p.pack.createdWith).toMatchObject({ provider: 'firebase-ai-logic', modelId: 'gemini-3.5-flash-lite' });
    const cmp = compare(p.pack, p.trust, FIT.id, '2026-11-26T10:00:00Z')!;
    expect(cmp).toHaveLength(2);
    for (const row of cmp) expect(Number.isInteger(row.hints.material.count)).toBe(true);
    // Intent 1 has no access need: the timing probe is already covered by the baseline → 0.
    expect(cmp[0]!.hints.material.count).toBe(0);
    // Intent 2 needs access through the trial: under the cloud's accessEnd=on_request hypothesis a request
    // two days early ends access before then — one conditional pair the baseline (accessEnd unknown → UNK) lacks.
    expect(cmp[1]!.hints.material).toEqual({ count: 1, pairs: ['cancel_timing|access'] });
    expect(cmp.every((r) => r.hints.candidates.every((c) => c.witnesses.every((w) => !w.definite)))).toBe(true);
  });
});

describe('M-4 review regression: runs are bound to their document', () => {
  it('assemblePack refuses to mix a C1 run of one document with another document', async () => {
    const MEAL = PUBLIC_CORPUS[1]!;
    const gen = fakeGenerator({ C1_interpretPublicPolicy: FAKE_C1 });
    const c1 = await runC1(gen, 'gemini-3.5-flash-lite', FIT, clock);
    expect(c1.docId).toBe(FIT.id);
    expect(await assemblePack(MEAL, c1, null, '2026-11-26T10:00:00Z')).toEqual({ ok: false, issues: ['run_document_mismatch'] });
    await expect(runC2(gen, 'gemini-3.5-flash-lite', MEAL, c1.validation!.accepted, clock)).rejects.toThrow(/another document/);
  });
});
