/**
 * WP1 F21: the harness report schema (evidence/schema/harness-report.schema.json) and its
 * dependency-free checker. Real G0b (Nano) and G0c (cloud) runs are NOT RUN here; this only proves
 * that a committed report can be checked, and that a fake-adapter report can never pass as real.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCHEMA, checkReport, unsupportedKeywords, validate } from '../../../evidence/schema/validate-harness-report.mjs';

const SAMPLE = JSON.parse(readFileSync('evidence/WP1/harness-report.fake-adapter.sample.json', 'utf8')) as Record<string, unknown>;
/** A shape a real G0c run would have (values synthetic; NOT a recorded run). */
const G0C_SHAPE = {
  schemaVersion: 1, harness: 'G0c-cloud-policy', inferenceSource: 'in_cloud', modelId: 'example-model-id', sdk: { name: 'firebase', version: '13.4.0' },
  timestamp: '2026-11-28T09:00:00Z', syntheticOnly: true, promptId: 'C1_interpretPublicPolicy', promptVersion: 'c1-2026-11-26.1', outcome: 'ok', failureReason: null,
  inputDocIds: ['fictional-fitness-plus-terms-v1'],
};

describe('harness report schema (F21)', () => {
  it('the checker implements every keyword the schema uses', () => {
    expect(unsupportedKeywords(SCHEMA)).toEqual([]);
    expect(unsupportedKeywords({ ...SCHEMA, oneOf: [] })).toEqual(['$.oneOf']);
  });

  it('the committed fake-adapter sample is valid and labelled as a fake', () => {
    expect(checkReport(SAMPLE)).toEqual([]);
    expect(SAMPLE['inferenceSource']).toBe('fake_adapter');
    expect(String(SAMPLE['notes'])).toContain('fake adapter, not real inference');
  });

  it('a well-formed G0c-shaped report passes (shape only; no real run is claimed)', () => {
    expect(checkReport(G0C_SHAPE)).toEqual([]);
  });

  it('rejects: not synthetic, missing model id, bad timestamp, extra field, unknown source, bad SDK version, content-like fields', () => {
    const bad: [Record<string, unknown>, RegExp][] = [
      [{ ...G0C_SHAPE, syntheticOnly: false }, /syntheticOnly: must be true/],
      [Object.fromEntries(Object.entries(G0C_SHAPE).filter(([k]) => k !== 'modelId')), /modelId: required/],
      [{ ...G0C_SHAPE, timestamp: '2026-11-28 09:00' }, /timestamp: does not match/],
      [{ ...G0C_SHAPE, timestamp: '2026-11-28T09:00:00+05:30' }, /timestamp: does not match/],
      [{ ...G0C_SHAPE, pageText: 'Due today $0.00' }, /pageText: not allowed/],
      [{ ...G0C_SHAPE, prompt: 'full prompt text' }, /prompt: not allowed/],
      [{ ...G0C_SHAPE, inferenceSource: 'cloud' }, /inferenceSource: must be one of/],
      [{ ...G0C_SHAPE, sdk: { name: 'firebase', version: 'latest' } }, /sdk.version: does not match/],
      [{ ...G0C_SHAPE, sdk: { name: 'firebase', version: '13.4.0', apiKey: 'x' } }, /sdk.apiKey: not allowed/],
      [{ ...G0C_SHAPE, schemaVersion: 2 }, /schemaVersion: must be 1/],
      [{ ...G0C_SHAPE, durationMs: -1 }, /durationMs: below 0/],
      [{ ...G0C_SHAPE, inputDocIds: ['https://example.test/x'] }, /inputDocIds\[0\]: does not match/],
    ];
    for (const [r, re] of bad) expect(checkReport(r).join('\n')).toMatch(re);
  });

  it('cross-field rules: a fake cannot pose as G0b/G0c; G0b never reports in_cloud; failures carry a reason', () => {
    expect(checkReport({ ...G0C_SHAPE, inferenceSource: 'fake_adapter' })).toContain('a fake adapter result cannot be a G0b/G0c report');
    expect(checkReport({ ...SAMPLE, inferenceSource: 'in_cloud' })).toContain('ci-fake-adapter runs must report inferenceSource fake_adapter');
    expect(checkReport({ ...G0C_SHAPE, harness: 'G0b-nano-local', promptId: 'N1_extract' })).toContain('G0b must never report in_cloud (private lane); record it as a failure, not a pass');
    expect(checkReport({ ...G0C_SHAPE, outcome: 'failed', failureReason: null })).toContain('failed/unavailable outcome needs a failureReason');
    expect(checkReport({ ...G0C_SHAPE, outcome: 'unavailable', failureReason: 'capability_unavailable' })).toEqual([]);
  });

  it('generic checker basics (type unions, integers, items)', () => {
    expect(validate({ type: ['string', 'null'] }, null)).toEqual([]);
    expect(validate({ type: 'integer' }, 1.5)).toEqual(['$: must be integer']);
    expect(validate({ type: 'array', maxItems: 1, items: { type: 'string' } }, ['a', 2])).toEqual(['$: more than 1 items', '$[1]: must be string']);
  });
});
