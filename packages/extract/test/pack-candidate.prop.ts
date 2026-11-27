/**
 * WP1 property (F21/F23): for ANY validated pack content, ANY non-reviewed trust, ANY offer reading
 * and ANY confirmed intent, results from a candidate pack are never definite, never merge a fact and
 * never change the deterministic baseline decision. And a user import can never produce any trust
 * other than 'imported-candidate', whatever reviewState the file claims.
 * Packs are built from HAND-WRITTEN FAKE cloud output (fake adapter, not real inference).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { money, type Fact, type Intent, type Offer, type PackTrust, type PolicyPack } from '@sd/domain';
import { buildPack, importCandidatePack, packDigest, packToEngineHints, validateCloudClauseFacts, validateScenarioCandidates } from '../src/pack/index.js';
import { FITNESS, NOW, Q, cancelTiming, engine, fitnessOffer, goodC1, intent, scope } from './pack-fixtures.js';

/** Every C2 candidate shape the validator accepts on the fitness text (fake adapter output). */
const CANDIDATE_POOL = [
  cancelTiming(),
  cancelTiming({ evidenceQuotes: [Q.access, Q.trial], rationale: 'If access ended on request, two days early would cut access.' }, { requestOffsetSec: '-172800', processingSec: null, hypothesis: { field: 'accessEnd', value: 'on_request' } }),
  cancelTiming({ evidenceQuotes: [Q.renew, Q.effect], rationale: 'Read when the cancellation takes effect as the request moment.' }, { requestOffsetSec: '-3600', processingSec: null, hypothesis: { field: 'effectiveOn', value: 'request' } }),
  cancelTiming({ evidenceQuotes: [Q.renew, Q.access], rationale: 'Request at the trial end itself.' }, { requestOffsetSec: '0', processingSec: null, hypothesis: { field: 'inclusivity', value: 'at_or_before' } }),
  { template: 'access_retention', variables: { needAccessDays: 7, requestAnchor: 'purchase', requestOffsetSec: '0' }, evidenceQuotes: [Q.access, Q.trial], rationale: 'Request right after signing up and check access through the trial.' },
  { template: 'access_retention', variables: { needAccessDays: 3, requestAnchor: 'trial_end', requestOffsetSec: '-259200' }, evidenceQuotes: [Q.access, Q.trial], rationale: 'Request three days before the trial ends and check access.' },
];

async function packFrom(cands: readonly unknown[], withFacts: boolean): Promise<PolicyPack> {
  const facts = withFacts ? validateCloudClauseFacts(goodC1(), FITNESS).accepted : [];
  const v = validateScenarioCandidates({ scenarioCandidates: cands }, FITNESS, facts);
  const r = await buildPack({
    packId: 'pk_fitness-prop', version: '0.1.0', scope: scope(),
    docs: [{ ...FITNESS, rightsNote: 'Synthetic text written for this project.' }],
    clauseFacts: facts, scenarioCandidates: v.accepted,
    createdWith: { modelId: 'fake-model-for-tests', promptVersion: 'test', generatedAt: NOW }, now: NOW,
  });
  if (!r.ok) throw new Error(r.issues.join(','));
  return r.pack;
}

const ref = (quote: string) => [{ evidenceId: 'ev_demo_checkout', quote }];
const factArb = <T extends string>(values: readonly T[]): fc.Arbitrary<Fact<T>> => fc.oneof(
  fc.constant<Fact<T>>({ kind: 'unknown', missing: 'not on checkout', reason: 'not evidenced' }),
  fc.constantFrom(...values).map((v): Fact<T> => ({ kind: 'observed', value: v, refs: ref(`reads as ${v}`) })),
);
const offerArb: fc.Arbitrary<Offer> = fc.record({
  effectiveOn: factArb(['request', 'completion'] as const),
  accessEnd: factArb(['on_request', 'on_completion', 'at_period_end'] as const),
  inclusivity: factArb(['before', 'at_or_before'] as const),
  processingH: fc.option(fc.integer({ min: 0, max: 96 }), { nil: null }),
}).map(({ effectiveOn, accessEnd, inclusivity, processingH }) => {
  const base = fitnessOffer();
  return {
    ...base,
    cancellation: {
      ...base.cancellation, effectiveOn, accessEnd, inclusivity,
      processing: processingH === null ? { kind: 'unknown', missing: 'not on checkout', reason: 'not evidenced' } : { kind: 'observed', value: { maxSec: String(processingH * 3600), maxClosed: true }, refs: ref(`within ${processingH} hours`) },
    },
  } as Offer;
});
const intentArb: fc.Arbitrary<Intent> = fc.record({
  horizonDays: fc.integer({ min: 2, max: 400 }),
  maxMinor: fc.option(fc.integer({ min: 0, max: 20_000 }), { nil: null }),
  accessDays: fc.option(fc.integer({ min: 1, max: 30 }), { nil: null }),
}).map(({ horizonDays, maxMinor, accessDays }) => {
  const at = (d: number) => new Date(Date.parse(NOW) + d * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return intent({
    horizonEnd: at(horizonDays),
    ...(maxMinor === null ? { maxTotal: undefined } : { maxTotal: money('USD', BigInt(maxMinor)) }),
    ...(accessDays === null ? {} : { accessUntil: at(accessDays) }),
  });
});

describe('candidate packs are never definite (property; fake adapter, not real inference)', () => {
  it('any candidate subset × any non-reviewed trust × any offer reading × any intent', async () => {
    // Pre-build packs for subsets (async build outside the sync property).
    const subsets = [[0], [1], [2], [3], [4], [5], [0, 1, 4], [1, 2, 3, 5], [0, 1, 2, 3, 4, 5]];
    const packs: PolicyPack[] = [];
    for (const s of subsets) for (const withFacts of [false, true]) packs.push(await packFrom(s.map((i) => CANDIDATE_POOL[i]), withFacts));
    expect(packs.every((p) => p.scenarioCandidates.length > 0)).toBe(true);
    let witnesses = 0;
    fc.assert(fc.property(
      fc.constantFrom(...packs), fc.constantFrom<PackTrust>('imported-candidate', 'bundled-unreviewed'), offerArb, intentArb,
      (pack, trust, offer, i) => {
        const h = packToEngineHints({ pack, trust, offer, intent: i, now: NOW, engine });
        const baseline = engine.evaluate({ offer, intent: i, now: NOW, zone: 'UTC', clarify: false });
        expect(h.state).toBe(baseline.state);
        expect(h.appliedFacts).toEqual([]);
        for (const c of h.candidates) for (const w of c.witnesses) { witnesses++; expect(w.definite).toBe(false); }
        // Every tested candidate carries the pack's own validated evidence and rationale (F01).
        for (const c of h.candidates) expect(c.evidenceRefs.length).toBeGreaterThan(0);
      },
    ), { numRuns: 150 });
    // Not vacuous: the generated cases do produce candidate witnesses.
    expect(witnesses).toBeGreaterThan(0);
  });

  it('a user import is imported-candidate for any claimed reviewState (re-signed)', async () => {
    const base = await packFrom([CANDIDATE_POOL[0], CANDIDATE_POOL[4]], true);
    await fc.assert(fc.asyncProperty(fc.constantFrom('candidate', 'validated', 'reviewed', 'rejected') as fc.Arbitrary<PolicyPack['reviewState']>, async (rs) => {
      const forged = { ...base, reviewState: rs };
      const signed = { ...forged, digest: await packDigest(forged) };
      const r = await importCandidatePack(new TextEncoder().encode(JSON.stringify(signed)), { now: NOW });
      expect(r.ok).toBe(true);
      if (r.ok) { expect(r.trust).toBe('imported-candidate'); expect(r.ignoredReviewState).toBe(rs === 'candidate' ? null : rs); }
    }), { numRuns: 20 });
  });
});
