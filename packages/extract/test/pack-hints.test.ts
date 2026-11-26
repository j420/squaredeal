/** packToEngineHints against the REAL deterministic engine (no model involved). */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { PolicyPack, ScenarioCandidate } from '@sd/domain';
import { buildPack, packToEngineHints, validateCloudClauseFacts, validateScenarioCandidates } from '../src/pack/index.js';
import { FITNESS, NOW, Q, cancelTiming, engine, fitnessOffer, goodC1, intent, scope } from './pack-fixtures.js';

async function pack(cands: unknown[], over: { merchantKey?: string } = {}): Promise<PolicyPack> {
  const f = validateCloudClauseFacts(goodC1(), FITNESS);
  const c = validateScenarioCandidates({ scenarioCandidates: cands }, FITNESS, f.accepted);
  expect(c.verdicts.every((v) => v.ok)).toBe(true);
  const b = await buildPack({ packId: 'pk_fitness-test', version: '0.1.0', scope: scope(over), docs: [{ ...FITNESS, rightsNote: 'synthetic' }],
    clauseFacts: f.accepted, scenarioCandidates: c.accepted, createdWith: { modelId: 'fake-model-for-tests', promptVersion: 'test', generatedAt: NOW }, now: NOW });
  if (!b.ok) throw new Error(b.issues.join(','));
  return b.pack;
}
const accessHyp = () => cancelTiming({ evidenceQuotes: [Q.access, Q.trial] }, { hypothesis: { field: 'accessEnd', value: 'on_request' }, processingSec: null, requestOffsetSec: '-172800' });
const needAccess = () => intent({ accessUntil: '2026-12-05T00:00:00Z' });

describe('packToEngineHints', () => {
  it('imported-candidate: clause facts are NOT applied; state equals the plain engine result; no definite witnesses', async () => {
    const p = await pack([cancelTiming(), accessHyp()]);
    for (const it of [intent(), needAccess()]) {
      const h = packToEngineHints({ pack: p, trust: 'imported-candidate', offer: fitnessOffer(), intent: it, now: NOW, engine });
      const plain = engine.evaluate({ offer: fitnessOffer(), intent: it, now: NOW, clarify: false });
      expect(h.state).toBe(plain.state);
      expect(h.appliedFacts).toEqual([]);
      expect(h.candidateFacts).toContain('cancellation.effectiveOn=completion');
      expect(h.candidates.flatMap((c) => c.witnesses).every((w) => !w.definite)).toBe(true);
    }
  });

  it('a cloud hypothesis can add a MATERIAL conditional witness the deterministic baseline lacks (counted honestly)', async () => {
    const p = await pack([cancelTiming(), accessHyp()]);
    const h = packToEngineHints({ pack: p, trust: 'imported-candidate', offer: fitnessOffer(), intent: needAccess(), now: NOW, engine });
    expect(h.baseline.pairs).not.toContain('cancel_timing|access'); // unknown accessEnd → UNK, never VIOL, in the baseline
    const hyp = h.candidates.find((c) => c.hypothesisInjected.includes('cancellation.accessEnd'))!;
    expect(hyp.violated).toContain('access');
    expect(h.material).toEqual({ count: 1, pairs: ['cancel_timing|access'] });
    expect(hyp.witnesses.every((w) => !w.definite)).toBe(true);
  });

  it('a monotone timing probe the baseline already explores adds ZERO material witnesses (reported as 0)', async () => {
    const p = await pack([cancelTiming()]);
    const h = packToEngineHints({ pack: p, trust: 'bundled-reviewed', offer: fitnessOffer(), intent: intent(), now: NOW, engine });
    expect(h.candidates[0]!.violated).toEqual(expect.arrayContaining(['max_total']));
    expect(h.material).toEqual({ count: 0, pairs: [] });
  });

  it('F23: the same reviewed pack gives different results for two intents, and changes the exit plan vs no pack', async () => {
    const p = await pack([cancelTiming()]);
    const strict = packToEngineHints({ pack: p, trust: 'bundled-reviewed', offer: fitnessOffer(), intent: intent(), now: NOW, engine });
    const relaxed = packToEngineHints({ pack: p, trust: 'bundled-reviewed', offer: fitnessOffer(), intent: intent({ recurrencePolicy: 'recurring_ok', maxTotal: { currency: 'USD', minor: '20000' } }), now: NOW, engine });
    expect(strict.appliedFacts).toEqual(['cancellation.effectiveOn', 'cancellation.processingMaxHours', 'cancellation.accessEnd']);
    expect(strict.state).toBe('VIOLATION_FOUND');
    expect(relaxed.state).toBe('SUPPORTED_IN_MODEL');
    // Exit planning: with reviewed facts a robust exit exists; the same offer without the pack cannot be planned robustly.
    const unreviewed = packToEngineHints({ pack: p, trust: 'imported-candidate', offer: fitnessOffer(), intent: intent(), now: NOW, engine });
    expect(strict.exitState).toBe('SUPPORTED_IN_MODEL');
    expect(unreviewed.exitState).not.toBe('SUPPORTED_IN_MODEL');
  });

  it('a reviewed fact that disagrees with observed checkout evidence becomes a conflict, never an override', async () => {
    const p = await pack([]);
    const offer = fitnessOffer();
    offer.cancellation.effectiveOn = { kind: 'observed', value: 'request', refs: [{ evidenceId: 'ev_demo_checkout', quote: 'effective on request' }] };
    const h = packToEngineHints({ pack: p, trust: 'bundled-reviewed', offer, intent: intent(), now: NOW, engine });
    expect(h.state).not.toBe('SUPPORTED_IN_MODEL');
  });

  it('a pack for another merchant or region does not apply', async () => {
    const p = await pack([cancelTiming()], { merchantKey: 'another-fictional-merchant' });
    const h = packToEngineHints({ pack: p, trust: 'bundled-reviewed', offer: fitnessOffer(), intent: intent(), now: NOW, engine });
    expect(h.applicability).toBe('does_not_apply');
    expect(h.appliedFacts).toEqual([]);
    expect(h.candidates.every((c) => c.status === 'not_applicable')).toBe(true);
    const gb = fitnessOffer({ scope: { ...fitnessOffer().scope, region: 'GB' } });
    expect(packToEngineHints({ pack: await pack([]), trust: 'bundled-reviewed', offer: gb, intent: intent(), now: NOW, engine }).applicability).toBe('does_not_apply');
  });

  it('property: arbitrary imported candidates never change the state and never yield a definite witness', async () => {
    const base = await pack([]);
    const offset = fc.integer({ min: -400 * 86400, max: 400 * 86400 }).map(String);
    const cand: fc.Arbitrary<ScenarioCandidate> = fc.oneof(
      fc.record({
        requestAnchor: fc.constantFrom('purchase' as const, 'trial_end' as const, 'next_charge' as const), requestOffsetSec: offset,
        processingSec: fc.option(fc.integer({ min: 0, max: 2160 * 3600 }).map(String), { nil: null }),
        hypothesis: fc.option(fc.oneof(
          fc.record({ field: fc.constant('effectiveOn' as const), value: fc.constantFrom('request', 'completion') }),
          fc.record({ field: fc.constant('accessEnd' as const), value: fc.constantFrom('on_request', 'on_completion', 'at_period_end') }),
          fc.record({ field: fc.constant('inclusivity' as const), value: fc.constantFrom('before', 'at_or_before') })), { nil: null }),
      }).map((variables): ScenarioCandidate => ({ id: 'sc_prop', template: 'cancel_timing', variables, evidenceRefs: [base.clauseFacts[0]!.ref], rationale: 'p' })),
      fc.record({ needAccessDays: fc.integer({ min: 0, max: 366 }), requestAnchor: fc.constantFrom('purchase' as const, 'trial_end' as const), requestOffsetSec: offset })
        .map((variables): ScenarioCandidate => ({ id: 'sc_prop', template: 'access_retention', variables, evidenceRefs: [base.clauseFacts[0]!.ref], rationale: 'p' })),
    );
    const intents = [intent(), needAccess(), intent({ recurrencePolicy: 'recurring_ok', maxTotal: { currency: 'USD', minor: '20000' } })];
    const plain = intents.map((it) => engine.evaluate({ offer: fitnessOffer(), intent: it, now: NOW, clarify: false }).state);
    fc.assert(fc.property(fc.array(cand, { minLength: 1, maxLength: 3 }), fc.integer({ min: 0, max: 2 }), (cands, k) => {
      const h = packToEngineHints({ pack: { ...base, scenarioCandidates: cands }, trust: 'imported-candidate', offer: fitnessOffer(), intent: intents[k]!, now: NOW, engine });
      return h.state === plain[k] && h.candidates.every((c) => c.witnesses.every((w) => !w.definite));
    }), { numRuns: 40, seed: 20261126 });
  }, 60000);
});
