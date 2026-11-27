/**
 * TEST-ONLY FAKE generator standing in for HybridFixtureModel (no Firebase, no model). Its replies are
 * hand-made objects supplied by each test and its `source` is whatever the test says the SDK would
 * report. Never shipped (dependency-cruiser excludes test dirs; src may not import test/), and never
 * presented as AI output in production.
 */
import type { InferenceOutcome, ResultSource } from '@sd/domain';
import type { HybridFixtureInput, HybridMode, HybridPromptSpec } from '@sd/ai-cloud';
import type { HybridGenerator } from '../src/route.js';

export type FakeReply = { source: ResultSource; value: unknown } | { fail: 'sdk_error' | 'timeout' };
export type FakeCall = { promptId: string; fixtureId: string; payload: string; mode: HybridMode };

export function fakeHybridGenerator(reply: (input: HybridFixtureInput, mode: HybridMode) => FakeReply): HybridGenerator & { calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  return {
    calls,
    modelId: 'gemini-0.0-fake-test-only',
    async generate<T>(p: HybridPromptSpec<T>, input: HybridFixtureInput, mode: HybridMode): Promise<InferenceOutcome<T>> {
      calls.push({ promptId: p.id, fixtureId: input.fixtureId, payload: input.payload, mode });
      const r = reply(input, mode);
      if ('fail' in r) return { ok: false, reason: r.fail, source: 'unknown', detail: 'FakeError' };
      const v = p.schema.safeParse(r.value);
      if (!v.success) return { ok: false, reason: 'invalid_output', source: r.source, detail: 'schema' };
      return { ok: true, value: v.data, source: r.source, durationMs: 1, promptId: p.id, promptVersion: p.version };
    },
  };
}
