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
    expect(checkReport({ ...G0C_SHAPE, harness: 'G0b-nano-local', promptId: 'N1_extract', browser: { name: 'chrome', version: '138.0.1' } })).toContain('G0b must never report in_cloud (private lane); record it as a failure, not a pass');
    expect(checkReport({ ...G0C_SHAPE, outcome: 'failed', failureReason: null })).toContain('failed/unavailable outcome needs a failureReason');
    expect(checkReport({ ...G0C_SHAPE, outcome: 'unavailable', failureReason: 'capability_unavailable' })).toEqual([]);
  });

  it('a relabelled fake or an unproven source never passes as G0b/G0c', () => {
    const G0B_SHAPE = { ...G0C_SHAPE, harness: 'G0b-nano-local', inferenceSource: 'on_device', promptId: 'N1_extract', browser: { name: 'chrome', version: '138.0.7204.0' } };
    expect(checkReport(G0B_SHAPE)).toEqual([]);
    const has = (r: Record<string, unknown>, msg: string) => expect(checkReport(r)).toContain(msg);
    const SDK = 'G0b/G0c reports need sdk.name firebase with a real semver version';
    // The committed fake sample, relabelled as G0c: sdk none, fake model, fake source.
    const relabelled = { ...SAMPLE, harness: 'G0c-cloud-policy' };
    has(relabelled, SDK);
    has(relabelled, 'G0b/G0c reports cannot name a fake model');
    has(relabelled, 'a fake adapter result cannot be a G0b/G0c report');
    // Relabelled with the source changed too: still caught by sdk and model id.
    has({ ...relabelled, inferenceSource: 'in_cloud' }, SDK);
    has({ ...relabelled, inferenceSource: 'in_cloud', sdk: { name: 'firebase', version: '13.4.0' } }, 'G0b/G0c reports cannot name a fake model');
    has({ ...G0C_SHAPE, sdk: { name: 'none', version: 'none' } }, SDK);
    has({ ...G0C_SHAPE, sdk: { name: 'firebase', version: 'none' } }, SDK);
    has({ ...G0C_SHAPE, modelId: 'FAKE-gemini' }, 'G0b/G0c reports cannot name a fake model');
    // G0b needs a real browser.
    const { browser: _b, ...noBrowser } = G0B_SHAPE;
    void _b;
    has(noBrowser, 'G0b reports need browser.name chrome or chromium');
    has({ ...G0B_SHAPE, browser: { name: 'none', version: 'none' } }, 'G0b reports need browser.name chrome or chromium');
    // ok requires the proven source; an unknown source must be recorded as a failure.
    has({ ...G0B_SHAPE, inferenceSource: 'unknown' }, 'an ok G0b-nano-local run must report inferenceSource on_device; otherwise record it as failed or unavailable with a failureReason');
    has({ ...G0C_SHAPE, inferenceSource: 'unknown' }, 'an ok G0c-cloud-policy run must report inferenceSource in_cloud; otherwise record it as failed or unavailable with a failureReason');
    has({ ...G0C_SHAPE, inferenceSource: 'on_device' }, 'an ok G0c-cloud-policy run must report inferenceSource in_cloud; otherwise record it as failed or unavailable with a failureReason');
    expect(checkReport({ ...G0B_SHAPE, inferenceSource: 'unknown', outcome: 'failed', failureReason: 'source_unproven' })).toEqual([]);
    // ci-fake-adapter must not claim a real SDK.
    has({ ...SAMPLE, sdk: { name: 'firebase', version: '13.4.0' } }, 'ci-fake-adapter runs must report sdk.name none (no real SDK ran)');
  });

  it('review 4: Object.prototype names never slip past additionalProperties:false (top level and nested)', () => {
    const PROTO_NAMES = ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString'];
    for (const k of PROTO_NAMES) {
      // JSON.parse makes each one an OWN property (including "__proto__"), exactly as a committed report would.
      const top = JSON.parse(JSON.stringify(G0C_SHAPE).replace(/^\{/, `{${JSON.stringify(k)}:"x",`)) as Record<string, unknown>;
      expect(Object.keys(top)).toContain(k);
      expect(checkReport(top), k).toContain(`$.${k}: not allowed`);
      for (const nested of ['sdk', 'counts'] as const) {
        const base = { ...G0C_SHAPE, counts: { accepted: 1, rejected: 0 } };
        const json = JSON.stringify(base).replace(`"${nested}":{`, `"${nested}":{${JSON.stringify(k)}:"x",`);
        const r = JSON.parse(json) as Record<string, Record<string, unknown>>;
        expect(Object.keys(r[nested] ?? {}), `${nested}.${k}`).toContain(k);
        expect(checkReport(r), `${nested}.${k}`).toContain(`$.${nested}.${k}: not allowed`);
      }
    }
    expect(validate({ type: 'object', additionalProperties: false, properties: {} }, JSON.parse('{"__proto__":{"a":1}}'))).toEqual(['$.__proto__: not allowed']);
  });

  it('review 5: the fake sample relabelled in EVERY field (harness, source, sdk, model id) never passes as G0c or G0b', () => {
    const fully = { ...SAMPLE, harness: 'G0c-cloud-policy', inferenceSource: 'in_cloud', sdk: { name: 'firebase', version: '13.4.0' }, modelId: 'gemini-2.5-flash-fake' };
    expect(checkReport(fully)).toContain('G0b/G0c reports cannot name a fake model');
    for (const m of ['model-fake-1', 'mock-gemini', 'gemini-STUB', 'dummy', 'cloud/Mocked-model']) {
      expect(checkReport({ ...G0C_SHAPE, modelId: m }), m).toContain('G0b/G0c reports cannot name a fake model');
    }
    // Model id cleaned too: the sample's own notes still say it is a fake.
    const notes = 'G0b/G0c reports cannot say they are a fake adapter or not real inference';
    expect(checkReport({ ...fully, modelId: 'gemini-2.5-flash' })).toEqual([notes]);
    expect(checkReport({ ...G0C_SHAPE, notes: 'Replayed with the Fake Adapter in CI' })).toContain(notes);
    expect(checkReport({ ...G0C_SHAPE, notes: 'this is NOT REAL INFERENCE' })).toContain(notes);
    // Placeholder SDK version.
    expect(checkReport({ ...G0C_SHAPE, sdk: { name: 'firebase', version: '0.0.0' } })).toContain('G0b/G0c reports cannot name SDK version 0.0.0 (placeholder, not a real SDK release)');
    const G0B = { ...G0C_SHAPE, harness: 'G0b-nano-local', inferenceSource: 'on_device', promptId: 'N1_extract', browser: { name: 'chrome', version: '138.0.7204.0' } };
    expect(checkReport({ ...G0B, modelId: 'nano-mock' })).toContain('G0b/G0c reports cannot name a fake model');
    expect(checkReport({ ...G0B, sdk: { name: 'firebase', version: '0.0.0' } })).toContain('G0b/G0c reports cannot name SDK version 0.0.0 (placeholder, not a real SDK release)');
    // Controls: honest notes and a real-looking version still pass; the CI sample itself is still valid.
    expect(checkReport({ ...G0C_SHAPE, notes: 'synthetic fictional terms only', sdk: { name: 'firebase', version: '0.0.1' } })).toEqual([]);
    expect(checkReport(SAMPLE)).toEqual([]);
  });

  it('review 6: a correctly recorded G0b cloud-fallback FAILURE is accepted; an ok in_cloud G0b is still rejected', () => {
    const G0B = { ...G0C_SHAPE, harness: 'G0b-nano-local', promptId: 'N1_extract', browser: { name: 'chrome', version: '138.0.7204.0' } };
    expect(checkReport({ ...G0B, inferenceSource: 'in_cloud', outcome: 'failed', failureReason: 'cloud_fallback_detected' })).toEqual([]);
    expect(checkReport({ ...G0B, inferenceSource: 'in_cloud', outcome: 'unavailable', failureReason: 'cloud_fallback_detected' })).toEqual([]);
    expect(checkReport({ ...G0B, inferenceSource: 'in_cloud', outcome: 'ok' })).toContain('G0b must never report in_cloud (private lane); record it as a failure, not a pass');
    expect(checkReport({ ...G0B, inferenceSource: 'in_cloud', outcome: 'failed', failureReason: null })).toContain('failed/unavailable outcome needs a failureReason');
  });

  it('review of a161f85: sdk.version must be strict semver MAJOR.MINOR.PATCH; 0.0.0 rejected with or without a pre-release', () => {
    const SDK = 'G0b/G0c reports need sdk.name firebase with a real semver version';
    const PH = 'G0b/G0c reports cannot name SDK version 0.0.0 (placeholder, not a real SDK release)';
    const at = (version: string) => checkReport({ ...G0C_SHAPE, sdk: { name: 'firebase', version } });
    for (const v of ['01.2.3', '1.02.3', '1.2.03', '00.0.1', '1.2.3-01', '1.2.3-rc..1', '1.2.3-', '1.2.3-rc.01']) expect(at(v), v).toContain(SDK);
    for (const v of ['0.0.0', '0.0.0-rc.1', '0.0.0-alpha', '0.0.0-0']) expect(at(v), v).toContain(PH);
    for (const v of ['13.4.0', '0.0.1', '1.0.0-rc.1', '12.10.0-beta.2', '1.2.3-alpha.beta.1', '1.2.3-0', '1.2.3-x-1']) expect(at(v), v).toEqual([]);
  });

  it('review of a161f85: notes are normalised (case, whitespace, hyphens, underscores) before the fake-phrase check', () => {
    const msg = 'G0b/G0c reports cannot say they are a fake adapter or not real inference';
    for (const n of ['Fake-Adapter replay', 'FAKE_ADAPTER', 'fake   adapter', 'fake\tadapter', 'fake\nadapter', 'not-real-inference', 'NOT_REAL__INFERENCE', 'not  real inference', 'fake - adapter'])
      expect(checkReport({ ...G0C_SHAPE, notes: n }), JSON.stringify(n)).toContain(msg);
    expect(checkReport({ ...G0C_SHAPE, notes: 'real run on the owner machine; adapter: firebase' })).toEqual([]);
  });

  it('the timestamp must be a real instant that round-trips', () => {
    const msg = 'timestamp is not a real UTC instant (it must round-trip)';
    expect(checkReport({ ...G0C_SHAPE, timestamp: '2026-02-30T10:00:00Z' })).toContain(msg);
    expect(checkReport({ ...G0C_SHAPE, timestamp: '2026-11-28T24:00:00Z' })).toContain(msg);
    expect(checkReport({ ...G0C_SHAPE, timestamp: '2026-13-01T00:00:00Z' })).toContain(msg);
    expect(checkReport({ ...G0C_SHAPE, timestamp: '2026-11-28T09:00:60Z' })).toContain(msg);
    expect(checkReport({ ...G0C_SHAPE, timestamp: '2028-02-29T00:00:00Z' })).toEqual([]);
  });

  it('generic checker basics (type unions, integers, items)', () => {
    expect(validate({ type: ['string', 'null'] }, null)).toEqual([]);
    expect(validate({ type: 'integer' }, 1.5)).toEqual(['$: must be integer']);
    expect(validate({ type: 'array', maxItems: 1, items: { type: 'string' } }, ['a', 2])).toEqual(['$: more than 1 items', '$[1]: must be string']);
  });
});
