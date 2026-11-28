/** Validator tests for untrusted C1/C2 output (fake, hand-written model outputs — not AI). */
import { describe, expect, it } from 'vitest';
import { MAX_SCENARIO_CANDIDATES, validateCloudClauseFacts, validateScenarioCandidates, matchedValues, EFFECTIVE_ON, RENEWAL_AUTOMATIC, durationsIn } from '../src/pack/index.js';
import { FITNESS, MEAL, Q, cancelTiming, goodC1 } from './pack-fixtures.js';

const reasonsOf = (v: { facts?: { ok: boolean; reasons: string[] }[]; verdicts?: { ok: boolean; reasons: string[] }[] }) => (v.facts ?? v.verdicts ?? []).map((x) => (x.ok ? 'ok' : x.reasons.join('+')));

describe('validateCloudClauseFacts', () => {
  it('accepts facts whose values re-derive from verbatim quotes, with located offsets', () => {
    const v = validateCloudClauseFacts(goodC1(), FITNESS);
    expect(v.envelopeOk).toBe(true);
    expect(reasonsOf(v)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(v.accepted.map((f) => `${f.key}=${String(f.value)}`)).toEqual([
      'cancellation.effectiveOn=completion', 'cancellation.processingMaxHours=72', 'cancellation.accessEnd=at_period_end', 'renewal.automatic=true', 'scope.region=US',
    ]);
    for (const f of v.accepted) {
      expect(f.ref.evidenceId).toBe('ev_pub_fictional-fitness-plus-terms-v1');
      expect(FITNESS.text.slice(f.ref.start, f.ref.end)).toBe(f.ref.quote);
    }
    expect(v.ambiguities).toHaveLength(1);
  });

  it('rejects bogus quotes, wrong values, wrong enums, unknown keys, extra keys and off-topic quotes with reasons', () => {
    const out = { ambiguities: [], clauseFacts: [
      { key: 'cancellation.effectiveOn', value: 'completion', quote: 'Cancellation is effective once processing is complete.' }, // paraphrase, not verbatim
      { key: 'cancellation.processingMaxHours', value: 48, quote: Q.processing },
      { key: 'cancellation.accessEnd', value: 'on_request', quote: Q.access },
      { key: 'cancellation.refundPolicy', value: 'none', quote: Q.access },
      { key: 'renewal.automatic', value: true, quote: Q.renew, confidence: 0.9 },
      { key: 'scope.region', value: 'GB', quote: Q.region },
      { key: 'scope.region', value: 'ZZ', quote: Q.region },
      { key: 'cancellation.effectiveOn', value: 'completion', quote: 'processing' },
    ] };
    expect(reasonsOf(validateCloudClauseFacts(out, FITNESS))).toEqual([
      'quote_not_found', 'value_not_in_quote', 'enum_not_supported_by_quote', 'unknown_key', 'schema',
      'enum_not_supported_by_quote', 'region_not_in_table', 'quote_too_short',
    ]);
  });

  it('rejects a duration cited for the wrong topic (trial length is not a processing bound)', () => {
    const v = validateCloudClauseFacts({ clauseFacts: [{ key: 'cancellation.processingMaxHours', value: 168, quote: Q.trial }], ambiguities: [] }, FITNESS);
    expect(reasonsOf(v)).toEqual(['quote_off_topic']);
  });

  it('conflicting values for one key reject every member; exact duplicates keep the first', () => {
    const out = { ambiguities: [], clauseFacts: [
      { key: 'cancellation.processingMaxHours', value: 72, quote: Q.processing },
      { key: 'cancellation.processingMaxHours', value: 72, quote: Q.processing },
      { key: 'cancellation.effectiveOn', value: 'completion', quote: Q.effect },
    ] };
    expect(reasonsOf(validateCloudClauseFacts(out, FITNESS))).toEqual(['ok', 'duplicate', 'ok']);
    // A conflict needs two derivable values; synthesise one with a second document sentence.
    const doc = { id: 'synthetic-conflict', text: 'Cancellation requests are processed within 72 hours. Cancellation requests may take up to 96 hours to be processed.' };
    const c = validateCloudClauseFacts({ ambiguities: [], clauseFacts: [
      { key: 'cancellation.processingMaxHours', value: 72, quote: 'Cancellation requests are processed within 72 hours.' },
      { key: 'cancellation.processingMaxHours', value: 96, quote: 'Cancellation requests may take up to 96 hours to be processed.' },
    ] }, doc);
    expect(reasonsOf(c)).toEqual(['conflicting_values', 'conflicting_values']);
  });

  it('rejects a malformed envelope as a whole and ignores nothing silently', () => {
    expect(validateCloudClauseFacts({ clauseFacts: [], ambiguities: [], extra: 1 }, FITNESS).envelopeOk).toBe(false);
    expect(validateCloudClauseFacts({ clauseFacts: new Array(41).fill(null), ambiguities: [] }, FITNESS).envelopeOk).toBe(false);
    expect(validateCloudClauseFacts('{}', FITNESS).envelopeOk).toBe(false);
  });

  it('keyword derivation handles negation and longest-phrase masking', () => {
    expect([...matchedValues('The plan does not automatically renew.', RENEWAL_AUTOMATIC)]).toEqual(['false']);
    expect([...matchedValues('If you do not cancel, the plan renews automatically.', RENEWAL_AUTOMATIC)]).toEqual(['true']);
    expect([...matchedValues('Cancellation takes effect immediately upon request.', EFFECTIVE_ON)]).toEqual(['request']);
    expect(durationsIn('processed within 3 business days').map((d) => d.fixed)).toEqual([false]);
    expect(durationsIn('a 7-day trial').map((d) => d.seconds)).toEqual([604800n]);
    const v = validateCloudClauseFacts({ ambiguities: [], clauseFacts: [{ key: 'cancellation.processingMaxHours', value: 72, quote: 'Cancellation requests are processed within 3 business days of receipt.' }] }, { id: 'x-doc', text: 'Cancellation requests are processed within 3 business days of receipt.' });
    expect(reasonsOf(v)).toEqual(['unit_not_fixed_length']);
  });
});

describe('validateScenarioCandidates', () => {
  const facts = () => validateCloudClauseFacts(goodC1(), FITNESS).accepted;

  it('accepts a template-bound candidate and assigns a deterministic id from template + JCS(variables)', () => {
    const v = validateScenarioCandidates({ scenarioCandidates: [cancelTiming()] }, FITNESS, facts());
    expect(reasonsOf(v)).toEqual(['ok']);
    const c = v.accepted[0]!;
    expect(c.id).toMatch(/^sc_cancel_timing_[0-9a-f]{16}$/);
    expect(c.evidenceRefs.map((r) => r.quote)).toEqual([Q.renew, Q.processing]);
    const again = validateScenarioCandidates({ scenarioCandidates: [{ ...cancelTiming(), variables: { hypothesis: null, processingSec: '259200', requestOffsetSec: '-86400', requestAnchor: 'trial_end' } }] }, FITNESS, facts());
    expect(again.accepted[0]!.id).toBe(c.id);
  });

  it('rejects unknown templates, out-of-range values, extra keys, bad hypotheses, forbidden prose, duplicates', () => {
    const out = { scenarioCandidates: [
      { ...cancelTiming(), template: 'renewal' },
      cancelTiming({}, { processingSec: '400000' }),
      cancelTiming({}, { requestOffsetSec: '-999999999' }),
      cancelTiming({}, { selector: '#cancel' }),
      cancelTiming({}, { hypothesis: { field: 'effectiveOn', value: 'sometimes' } }),
      cancelTiming({ rationale: 'See https://example.invalid/terms for details.' }),
      cancelTiming({ evidenceQuotes: ['Members may cancel at any time without notice.'] }),
      cancelTiming({ evidenceQuotes: [Q.region] }, { processingSec: null }),
      cancelTiming(),
      cancelTiming(),
      { template: 'access_retention', variables: { needAccessDays: 400, requestAnchor: 'purchase', requestOffsetSec: '0' }, evidenceQuotes: [Q.access], rationale: 'x' },
      { template: 'access_retention', variables: { needAccessDays: 5, requestAnchor: 'trial_end', requestOffsetSec: '0' }, evidenceQuotes: [Q.access, Q.trial], rationale: 'Access through the trial.' },
    ] };
    expect(reasonsOf(validateScenarioCandidates(out, FITNESS, facts()))).toEqual([
      'unknown_template', 'processing_exceeds_stated_bound', 'out_of_range', 'schema', 'hypothesis_value_not_in_enum',
      'prose_forbidden_content', 'quote_not_found', 'anchor_not_supported_by_quote+cancellation_not_in_quote', 'ok', 'duplicate', 'schema', 'ok',
    ]);
  });

  it('processing probes need a stated bound when no validated fact exists', () => {
    const v = validateScenarioCandidates({ scenarioCandidates: [cancelTiming({ evidenceQuotes: [Q.renew] })] }, FITNESS, []);
    expect(reasonsOf(v)).toEqual(['processing_not_derivable']);
    const w = validateScenarioCandidates({ scenarioCandidates: [cancelTiming()] }, FITNESS, []);
    expect(reasonsOf(w)).toEqual(['ok']); // bound re-derived from the cited processing quote
  });

  it('caps the number of accepted candidates and rejects the rest with over_max_count', () => {
    const many = Array.from({ length: MAX_SCENARIO_CANDIDATES + 3 }, (_, i) => cancelTiming({}, { requestOffsetSec: String(-3600 * (i + 1)) }));
    const v = validateScenarioCandidates({ scenarioCandidates: many }, FITNESS, facts());
    expect(v.accepted).toHaveLength(MAX_SCENARIO_CANDIDATES);
    expect(reasonsOf(v).slice(-3)).toEqual(['over_max_count', 'over_max_count', 'over_max_count']);
  });

  it('quotes must come from the document being validated (a fitness quote is not in the meal-box terms)', () => {
    expect(reasonsOf(validateScenarioCandidates({ scenarioCandidates: [cancelTiming()] }, MEAL, []))).toEqual(['quote_not_found']);
  });

  it('real C2 run (28 Nov 2026): a cancel_timing test must cite cancellation wording; a price sentence is rejected', () => {
    const priceOnly = cancelTiming({ evidenceQuotes: ['The Fictional Meal Box introductory offer costs $9.99 for the first box.'] }, { requestAnchor: 'purchase', requestOffsetSec: '0', processingSec: null });
    expect(reasonsOf(validateScenarioCandidates({ scenarioCandidates: [priceOnly] }, MEAL, []))).toEqual(['cancellation_not_in_quote']);
    // control: the existing fitness candidate cites the processing sentence ('Cancellation requests …')
    expect(reasonsOf(validateScenarioCandidates({ scenarioCandidates: [cancelTiming()] }, FITNESS, facts()))).toEqual(['ok']);
  });
});
