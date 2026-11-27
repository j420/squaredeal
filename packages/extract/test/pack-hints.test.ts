/** packToEngineHints against the REAL deterministic engine (no model involved). */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { HIDDEN_NEXT_TO_CITED_REASON, money, type PolicyPack, type ScenarioCandidate } from '@sd/domain';
import { buildPack, packToEngineHints, validateCloudClauseFacts, validateScenarioCandidates } from '../src/pack/index.js';
import { FITNESS, NOW, Q, cancelTiming, engine, fitnessOffer, goodC1, intent, scope } from './pack-fixtures.js';

async function pack(cands: unknown[], over: { merchantKey?: string; validTo?: string; version?: string } = {}): Promise<PolicyPack> {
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
  it('baseline witnessCount counts distinct (modeled case, requirement) failures: plans shared by verify and the exit search count once', async () => {
    const p = await pack([cancelTiming()]);
    const h = packToEngineHints({ pack: p, trust: 'imported-candidate', offer: fitnessOffer(), intent: intent(), now: NOW, engine });
    const base = { offer: fitnessOffer(), intent: intent(), now: NOW, zone: 'UTC', packVersions: [] as string[], clarify: false };
    const all = [...engine.evaluate(base).witnesses, ...engine.planExits(base).witnesses];
    const distinct = new Set(all.map((w) => `${w.worldId}|${w.constraintId}`)).size;
    expect(all.length).toBeGreaterThan(distinct); // the shared "never cancel" plan is in both runs
    expect(h.baseline.witnessCount).toBe(distinct);
    expect(h.baseline.witnessCount).toBe(6);
  });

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

  it('F25 version scope: a reviewed pack about one terms version never applies to another, and is never "applies" when the offer\'s version is unknown', async () => {
    const p = await pack([cancelTiming()], { version: 'terms-2026-11' });
    const other = fitnessOffer({ scope: { ...fitnessOffer().scope, version: 'terms-2026-12' } });
    const h = packToEngineHints({ pack: p, trust: 'bundled-reviewed', offer: other, intent: intent(), now: NOW, engine });
    expect(h.applicability).toBe('does_not_apply');
    expect(h.appliedFacts).toEqual([]);
    expect(h.candidates.every((c) => c.status === 'not_applicable')).toBe(true);
    const unstated = packToEngineHints({ pack: p, trust: 'bundled-reviewed', offer: fitnessOffer(), intent: intent(), now: NOW, engine });
    expect(unstated.applicability).toBe('unknown');
    expect(unstated.appliedFacts).toEqual([]);
    const same = fitnessOffer({ scope: { ...fitnessOffer().scope, version: 'terms-2026-11' } });
    const ok = packToEngineHints({ pack: p, trust: 'bundled-reviewed', offer: same, intent: intent(), now: NOW, engine });
    expect(ok.applicability).toBe('applies');
    expect(ok.appliedFacts.length).toBeGreaterThan(0);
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

  /**
   * F26: a bundled-REVIEWED pack whose validTo has passed by the clock the hints run at must merge
   * nothing, even when the page itself was read before validTo (scopeCheck compares validTo only
   * with offer.scope.observedAt, so this guard is the one that blocks the merge). Shared exclusive
   * rule: blocked at exactly validTo; one second before it still applies (control).
   */
  it('an expired reviewed pack merges no clause facts and cites no pack version (observedAt < validTo <= now)', async () => {
    const VALID_TO = '2026-12-01T00:00:00Z';
    const p = await pack([cancelTiming()], { validTo: VALID_TO });
    const offer = fitnessOffer(); // read at NOW = 2026-11-26, before validTo
    expect(Date.parse(offer.scope.observedAt) < Date.parse(VALID_TO)).toBe(true);
    const run = (now: string) => {
      const seen: (string[] | undefined)[] = [];
      const rec: typeof engine = {
        evaluate: (i) => { seen.push(i.packVersions); return engine.evaluate(i); },
        planExits: (i) => { seen.push(i.packVersions); return engine.planExits(i); },
      };
      return { h: packToEngineHints({ pack: p, trust: 'bundled-reviewed', offer, intent: intent(), now, engine: rec }), seen };
    };
    for (const now of [VALID_TO, '2026-12-02T00:00:00Z']) {
      const { h, seen } = run(now);
      expect(h.applicability).toBe('does_not_apply');
      expect(h.appliedFacts).toEqual([]);
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((v) => Array.isArray(v) && v.length === 0)).toBe(true); // packVersions empty in every engine call
      expect(h.candidates.every((c) => c.status === 'not_applicable')).toBe(true);
    }
    // Control: one second before validTo the same pack applies and its reviewed facts are merged.
    const { h, seen } = run('2026-11-30T23:59:59Z');
    expect(h.applicability).toBe('applies');
    expect(h.appliedFacts.length).toBeGreaterThan(0);
    expect(seen.every((v) => Array.isArray(v) && v.length === 1 && v[0] === 'pk_fitness-test@0.1.0')).toBe(true);
  });
});

describe('trial-end anchor: "no trial" only when the page evidences it (unknown is not absence)', () => {
  const withOpt = (patch: Record<string, unknown>) => { const o = fitnessOffer(); return fitnessOffer({ options: [{ ...o.options[0]!, ...patch }] }); };
  const candidateFor = async (offer: ReturnType<typeof fitnessOffer>) => {
    const h = packToEngineHints({ pack: await pack([cancelTiming()]), trust: 'imported-candidate', offer, intent: intent(), now: NOW, engine });
    return h.candidates[0]!;
  };

  it('free today + evidenced renewal → the timing test runs', async () => {
    expect((await candidateFor(fitnessOffer())).status).toBe('tested');
  });
  it('renewal unknown (e.g. possibly-hidden text next to it) → trial end not evidenced, NOT "no free trial"', async () => {
    const c = await candidateFor(withOpt({ recurring: { kind: 'unknown', missing: 'recurring', reason: HIDDEN_NEXT_TO_CITED_REASON } }));
    expect(c).toMatchObject({ status: 'not_applicable', reason: 'trial_end_not_evidenced' });
  });
  it("today's charge unknown → trial end not evidenced", async () => {
    const c = await candidateFor(withOpt({ dueNow: { kind: 'unknown', missing: 'dueNow', reason: 'not stated on the captured page' } }));
    expect(c).toMatchObject({ status: 'not_applicable', reason: 'trial_end_not_evidenced' });
  });
  it('evidenced charge today → no evidenced free trial', async () => {
    const c = await candidateFor(withOpt({ dueNow: { kind: 'observed', value: money('USD', 999n), refs: [{ evidenceId: 'ev_demo_checkout', quote: '$9.99 due today' }] } }));
    expect(c).toMatchObject({ status: 'not_applicable', reason: 'offer_has_no_evidenced_trial' });
  });
  it('evidenced no-renewal → no evidenced trial', async () => {
    const c = await candidateFor(withOpt({ recurring: { kind: 'not_applicable', refs: [{ evidenceId: 'ev_demo_checkout', quote: 'one-time purchase' }] } }));
    expect(c).toMatchObject({ status: 'not_applicable', reason: 'offer_has_no_evidenced_trial' });
  });
});

describe('next-charge anchor: an evidenced "no next charge" is not "couldn\'t be read"', () => {
  const withOpt = (patch: Record<string, unknown>) => { const o = fitnessOffer(); return fitnessOffer({ options: [{ ...o.options[0]!, ...patch }] }); };
  const candidateFor = async (offer: ReturnType<typeof fitnessOffer>) => {
    const h = packToEngineHints({ pack: await pack([cancelTiming({}, { requestAnchor: 'next_charge' })]), trust: 'imported-candidate', offer, intent: intent(), now: NOW, engine });
    return h.candidates[0]!;
  };
  const na = { kind: 'not_applicable', refs: [{ evidenceId: 'ev_demo_checkout', quote: 'one-time purchase' }] };

  it('evidenced renewal → the test runs', async () => {
    expect((await candidateFor(fitnessOffer())).status).toBe('tested');
  });
  it('no renewal and no other charges, both evidenced → offer_has_no_next_charge', async () => {
    expect(await candidateFor(withOpt({ recurring: na, fixedCharges: na }))).toMatchObject({ status: 'not_applicable', reason: 'offer_has_no_next_charge' });
  });
  it('renewal unknown → next_charge_not_evidenced (could not be read)', async () => {
    const c = await candidateFor(withOpt({ recurring: { kind: 'unknown', missing: 'recurring', reason: HIDDEN_NEXT_TO_CITED_REASON }, fixedCharges: na }));
    expect(c).toMatchObject({ status: 'not_applicable', reason: 'next_charge_not_evidenced' });
  });
});
