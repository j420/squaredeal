/**
 * Regression tests for the lane-F four-eyes review (H-1, M-1..M-3, L-1..L-4). Every probe below
 * was ACCEPTED (or crashed) before the fix. Synthetic text only; fake model outputs, labelled.
 */
import { describe, expect, it } from 'vitest';
import type { PolicyPack } from '@sd/domain';
import {
  buildPack, candidateId, importPack, packDigest, packToEngineHints, sha256Hex, sha256HexSync,
  validateCloudClauseFacts, validateScenarioCandidates,
} from '../src/pack/index.js';
import { FITNESS, NOW, Q, cancelTiming, engine, fitnessOffer, goodC1, intent, scope } from './pack-fixtures.js';

/** Validate one fact against a one-sentence synthetic document that contains exactly the quote. */
const one = (key: string, value: unknown, quote: string) => {
  const v = validateCloudClauseFacts({ clauseFacts: [{ key, value, quote }], ambiguities: [] }, { id: 'probe-doc', text: quote });
  const f = v.facts[0]!;
  return f.ok ? 'ok' : f.reasons.join('+');
};
const enc = (s: string) => new TextEncoder().encode(s);

describe('H-1: values contradicted, conditioned or misread by the quote are rejected', () => {
  const probes: [string, unknown, string][] = [
    ['cancellation.effectiveOn', 'request', 'Cancellation does not under any circumstances become effective upon request.'],
    ['cancellation.effectiveOn', 'request', 'Cancellation is never, as some assume, effective on request.'],
    ['cancellation.effectiveOn', 'request', 'Cancellation is effective on request only if you are a premium member.'],
    ['cancellation.processingMaxHours', 120, 'Cancellation requests are processed within 1.5 days.'],
    ['cancellation.processingMaxHours', 36, 'Cancellation requests are processed within 1.5 days.'],
    ['cancellation.processingMaxHours', 72, 'Cancellation requests take at least 72 hours to be processed.'],
    ['cancellation.processingMaxHours', 72, 'Cancellation requests are not processed within 72 hours.'],
    ['cancellation.processingMaxHours', 160, 'Cancellation requests are processed within 2,160 hours.'],
    ['cancellation.processingMaxHours', 2160, 'Cancellation requests are processed within 2,160 hours.'],
    ['cancellation.processingMaxHours', 72, 'Refunds are processed within 72 hours.'],
    ['cancellation.processingMaxHours', 72, 'Cancellation requests are processed within 72 hours or more.'],
    ['cancellation.processingMaxHours', 72, 'Cancellation requests are processed within 72 hours unless we are busy.'],
    ['renewal.automatic', true, 'The plan will not, after the first year, renew automatically.'],
    ['scope.region', 'US', 'This plan is not offered in the United States.'],
    ['scope.region', 'US', 'This plan is offered everywhere except the United States.'],
    ['cancellation.accessEnd', 'at_period_end', 'Members keep access until the end of the period only if they paid in advance.'],
  ];
  for (const [key, value, quote] of probes) {
    it(`rejects ${key}=${String(value)} from "${quote}"`, () => {
      expect(one(key, value, quote)).not.toBe('ok');
    });
  }

  it('each reviewer probe is rejected for the intended reason', () => {
    expect([
      one('cancellation.effectiveOn', 'request', 'Cancellation does not under any circumstances become effective upon request.'),
      one('cancellation.effectiveOn', 'request', 'Cancellation is effective on request only if you are a premium member.'),
      one('cancellation.processingMaxHours', 120, 'Cancellation requests are processed within 1.5 days.'),
      one('cancellation.processingMaxHours', 72, 'Cancellation requests take at least 72 hours to be processed.'),
      one('cancellation.processingMaxHours', 72, 'Cancellation requests are not processed within 72 hours.'),
      one('cancellation.processingMaxHours', 160, 'Cancellation requests are processed within 2,160 hours.'),
      one('cancellation.processingMaxHours', 72, 'Refunds are processed within 72 hours.'),
      one('renewal.automatic', true, 'The plan will not, after the first year, renew automatically.'),
      one('scope.region', 'US', 'This plan is not offered in the United States.'),
    ]).toEqual([
      'negation_or_condition_in_quote', 'negation_or_condition_in_quote', 'number_format_unsupported', 'bound_direction_unclear',
      'negation_or_condition_in_quote', 'number_format_unsupported', 'quote_off_topic', 'negation_or_condition_in_quote', 'negation_or_condition_in_quote',
    ]);
  });

  it('still accepts the plain, unconditioned statements (no over-correction on the corpus)', () => {
    const v = validateCloudClauseFacts(goodC1(), FITNESS);
    expect(v.facts.map((f) => f.ok)).toEqual([true, true, true, true, true]);
    expect(one('renewal.automatic', false, 'The plan does not automatically renew.')).toBe('ok');
    expect(one('cancellation.processingMaxHours', 96, 'Cancellation requests are processed in no more than 96 hours.')).toBe('ok');
    expect(one('cancellation.processingMaxHours', 72, 'Cancellation requests are processed within 3 days.')).toBe('ok');
  });

  it('C2 processing probes use the same strict bound derivation', () => {
    const doc = { id: 'probe-c2', text: `${Q.renew} Cancellation requests take at least 72 hours to be processed.` };
    const v = validateScenarioCandidates({ scenarioCandidates: [cancelTiming({ evidenceQuotes: [Q.renew, 'Cancellation requests take at least 72 hours to be processed.'] })] }, doc, []);
    expect(v.verdicts[0]!.ok ? 'ok' : v.verdicts[0]!.reasons).toEqual(['processing_not_derivable']);
  });
});

async function built(over: Partial<Parameters<typeof buildPack>[0]> = {}) {
  const f = validateCloudClauseFacts(goodC1(), FITNESS);
  const c = validateScenarioCandidates({ scenarioCandidates: [cancelTiming()] }, FITNESS, f.accepted);
  return buildPack({ packId: 'pk_fitness-test', version: '0.1.0', scope: scope(), docs: [{ ...FITNESS, rightsNote: 'Synthetic text.' }],
    clauseFacts: f.accepted, scenarioCandidates: c.accepted, createdWith: { modelId: 'fake-model-for-tests', promptVersion: 'test', generatedAt: NOW }, now: NOW, ...over });
}
async function pack(): Promise<PolicyPack> { const r = await built(); if (!r.ok) throw new Error(r.issues.join()); return r.pack; }
const redigest = async (p: PolicyPack): Promise<PolicyPack> => ({ ...p, digest: await packDigest(p) });

describe('M-1: non-canonical values fail closed instead of throwing', () => {
  it('importPack: lone surrogate or -0 → non_canonical_value', async () => {
    const p = await pack();
    const json = JSON.stringify(p);
    const surrogate = json.replace('"Synthetic text."', '"Synthetic \\ud800 text."');
    expect(await importPack(enc(surrogate), [], { now: NOW })).toEqual({ ok: false, reasons: ['non_canonical_value'] });
    const negZero = json.replace('"schemaVersion":1', '"schemaVersion":1').replace(/"start":(\d+)/, '"start":-0');
    const r = await importPack(enc(negZero), [], { now: NOW });
    expect(r.ok).toBe(false);
  });
  it('buildPack: explicit undefined in scope is dropped, not thrown', async () => {
    const r = await built({ scope: { ...scope(), validFrom: undefined } as never });
    expect(r.ok).toBe(true);
  });
});

describe('M-2: packs must expire', () => {
  it('rejects a pack without validTo and one valid for longer than 366 days', async () => {
    const p = await pack();
    const noExpiry: Record<string, unknown> = { ...p.scope }; delete noExpiry['validTo'];
    const a = await importPack(enc(JSON.stringify(await redigest({ ...p, scope: { ...noExpiry, observedAt: '2000-01-01T00:00:00Z' } as PolicyPack['scope'] }))), [], { now: NOW });
    expect(!a.ok && a.reasons).toContain('scope:validTo_required');
    const b = await importPack(enc(JSON.stringify(await redigest({ ...p, scope: { ...p.scope, validTo: '2030-01-01T00:00:00Z' } }))), [], { now: NOW });
    expect(!b.ok && b.reasons).toContain('scope:validity_too_long');
  });
});

describe('M-3: region facts cannot be bypassed', () => {
  it('verify requires scope.region to equal the region fact', async () => {
    const p = await pack();
    const noRegion: Record<string, unknown> = { ...p.scope }; delete noRegion['region'];
    const r = await importPack(enc(JSON.stringify(await redigest({ ...p, scope: noRegion as PolicyPack['scope'] }))), [], { now: NOW });
    expect(!r.ok && r.reasons).toContain('scope:region_missing');
  });
  it('an offer with unknown region gets "unknown" applicability, so reviewed facts are not merged', async () => {
    const p = await pack();
    const offerScope: Record<string, unknown> = { ...fitnessOffer().scope }; delete offerScope['region'];
    const h = packToEngineHints({ pack: p, trust: 'bundled-reviewed', offer: fitnessOffer({ scope: offerScope as PolicyPack['scope'] }), intent: intent(), now: NOW, engine });
    expect(h.applicability).toBe('unknown');
    expect(h.appliedFacts).toEqual([]);
  });
});

describe('L-1..L-4', () => {
  it('L-1: an imported scope.zone is refused', async () => {
    const p = await pack();
    const z = await redigest({ ...p, scope: { ...p.scope, zone: { kind: 'observed', value: 'UTC', refs: [{ evidenceId: 'ev_x', quote: 'anything' }] } } });
    const r = await importPack(enc(JSON.stringify(z)), [], { now: NOW });
    expect(!r.ok && r.reasons).toContain('scope:zone_not_supported');
  });
  it('L-2: leading zeros cannot bypass dedupe; non-canonical numbers in a pack are refused', async () => {
    const v = validateScenarioCandidates({ scenarioCandidates: [cancelTiming(), cancelTiming({}, { processingSec: '0259200' }), cancelTiming({}, { requestOffsetSec: '-086400' })] }, FITNESS, []);
    expect(v.verdicts.map((x) => (x.ok ? 'ok' : x.reasons.join()))).toEqual(['ok', 'duplicate', 'duplicate']);
    const p = await pack();
    const c0 = p.scenarioCandidates[0]!;
    if (c0.template !== 'cancel_timing') throw new Error('fixture');
    const padded = { ...c0, variables: { ...c0.variables, processingSec: '0259200' } };
    const r = await importPack(enc(JSON.stringify(await redigest({ ...p, scenarioCandidates: [{ ...padded, id: candidateId(padded) }] }))), [], { now: NOW });
    expect(!r.ok && r.reasons).toContain('scenarioCandidates[0]:non_canonical_number');
  });
  it('L-3: assurance words are refused in rationale and in pack prose fields', async () => {
    const v = validateScenarioCandidates({ scenarioCandidates: [cancelTiming({ rationale: 'This exit is guaranteed safe.' })] }, FITNESS, []);
    expect(v.verdicts[0]!.ok ? 'ok' : v.verdicts[0]!.reasons).toEqual(['prose_forbidden_content']);
    const p = await pack();
    for (const bad of [{ ...p, assumptions: ['Verified by the merchant.'] }, { ...p, unsupported: ['approved'] }, { ...p, sourceDocs: [{ ...p.sourceDocs[0]!, rightsNote: 'Safe to use.' }] }]) {
      const r = await importPack(enc(JSON.stringify(await redigest(bad))), [], { now: NOW });
      expect(r.ok).toBe(false);
    }
  });
  it('L-4: candidate ids are 64-bit SHA-256 prefixes; the sync SHA-256 matches WebCrypto', async () => {
    for (const s of ['', 'abc', 'é😀', 'x'.repeat(1000), JSON.stringify(goodC1())]) expect(sha256HexSync(s)).toBe(await sha256Hex(s));
    expect(sha256HexSync('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(candidateId({ template: 'cancel_timing', variables: { a: 1 } })).toMatch(/^sc_cancel_timing_[0-9a-f]{16}$/);
  });
});
