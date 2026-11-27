/**
 * F41 picture-check availability probe (packages/ai-local/src/preflight.ts checkImageCapability).
 * CI FAKE LanguageModel (@sd/testkit makeFakeLanguageModel), not real inference and not a real
 * device: these tests only prove the probe asks for IMAGE input, maps every answer to an explicit
 * state, and never creates a session, prompts, or fetches. The N6 verdict itself is NOT built (NOT RUN).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkImageCapability, imageCreateOptions } from '../src/index.js';
import { makeFakeLanguageModel, makeRecordingFetch } from '@sd/testkit';

let rec: ReturnType<typeof makeRecordingFetch>;
const realFetch = globalThis.fetch;
beforeEach(() => { rec = makeRecordingFetch(); globalThis.fetch = rec.fetch; });
afterEach(() => { globalThis.fetch = realFetch; });

describe('checkImageCapability (CI fake LanguageModel)', () => {
  it('asks availability() for image + English text input only once; never creates a session or prompts', async () => {
    const f = makeFakeLanguageModel({ availability: 'available' });
    expect(await checkImageCapability({ LanguageModel: f.LanguageModel })).toEqual({ state: 'available' });
    expect(f.log.availabilityCalls).toEqual([imageCreateOptions()]);
    expect(JSON.stringify(f.log.availabilityCalls[0])).toContain('"type":"image"');
    expect(f.log.createCalls).toEqual([]);
    expect(f.log.promptCalls).toEqual([]);
    expect(rec.calls).toEqual([]);
  });

  it.each([
    ['unavailable', { state: 'unavailable' }],
    ['downloadable', { state: 'downloadable' }],
    ['downloading', { state: 'downloading' }],
    ['maybe', { state: 'error', message: 'unexpected_availability_value' }],
  ] as const)('availability %s → %o (no session, no fetch)', async (a, want) => {
    const f = makeFakeLanguageModel({ availability: async () => a });
    expect(await checkImageCapability({ LanguageModel: f.LanguageModel })).toEqual(want);
    expect(f.log.createCalls).toEqual([]);
    expect(rec.calls).toEqual([]);
  });

  it('no LanguageModel global, or availability() missing/throwing → explicit api_missing / error', async () => {
    expect(await checkImageCapability({})).toEqual({ state: 'api_missing' });
    expect(await checkImageCapability({ LanguageModel: {} })).toEqual({ state: 'api_missing' });
    const f = makeFakeLanguageModel({ availability: async () => { throw new DOMException('x', 'NotSupportedError'); } });
    expect(await checkImageCapability({ LanguageModel: f.LanguageModel })).toEqual({ state: 'error', message: 'NotSupportedError' });
    expect(rec.calls).toEqual([]);
  });
});
