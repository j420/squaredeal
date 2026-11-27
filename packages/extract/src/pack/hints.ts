/**
 * packToEngineHints (F22/F23): map a validated pack onto a PRIVATE offer, locally (no cloud).
 *
 * - Clause facts are merged into the offer ONLY when trust === 'bundled-reviewed' and the pack's
 *   scope applies; they fill `unknown`/`conflict`-free gaps only and never override observed
 *   facts (a disagreement becomes a `conflict`, which can only weaken a result).
 * - Scenario candidates become concrete engine plans (cancel request instant from anchor+offset).
 *   Hypotheses (field readings, processing delays) are injected as NON-EXHAUSTIVE 'hypothesis'
 *   alternatives, so the engine itself can neither reach SUPPORTED_IN_MODEL (non_exhaustive gap)
 *   nor a definite violation that depends on them (the unlisted reading must also violate).
 *   On top of that, every witness from a candidate run is reported with definite:false unless the
 *   pack is bundled-reviewed AND the run injected no hypothesis.
 * - The returned `state` is ALWAYS the deterministic baseline's state: candidates add tests and
 *   (conditional) witnesses; they never change the decision.
 * - "Material" (REVIEW §3.11): a distinct (template, constraint) violation pair not already found
 *   by the deterministic baseline (verify + engine-generated exit plans). Zero is a valid answer.
 *
 * The engine is injected (extract stays dependency-free of @sd/engine per the boundary rules);
 * callers pass `{ evaluate, planExits }` from @sd/engine.
 */
import {
  CONSTRAINT_IDS, addDuration, epochSec, instantFromEpochSec, isDeterminate, minorOf, scopeApplies, validToReached,
  type Applicability, type Cancellation, type ClauseFact, type ConstraintId, type Decision, type EvidenceRef, type Fact,
  type Instant, type Intent, type Offer, type OfferOption, type PackTrust, type Plan, type PolicyPack, type ScenarioCandidate, type TimeRef,
} from '@sd/domain';

export type HintEngineInput = { offer: Offer; intent: Intent; now: Instant; plans?: Plan[]; packVersions?: string[]; clarify?: boolean; zone?: string };
export type HintEngine = {
  evaluate: (i: HintEngineInput) => Decision;
  planExits: (i: HintEngineInput) => Decision;
};

export type CandidateHint = {
  id: string;
  template: ScenarioCandidate['template'];
  status: 'tested' | 'not_applicable';
  reason: string | null;
  plan: Plan | null;
  hypothesisInjected: string[];
  /** Constraints violated in worlds attributable to this candidate. */
  violated: ConstraintId[];
  witnesses: { worldId: string; constraintId: ConstraintId; definite: boolean; conditions: string[] }[];
  materialPairs: string[];
  /** F01: the condition this candidate changes (anchor, offset, processing, reading), as validated. */
  variables: ScenarioCandidate['variables'];
  /** F01: the pack's own evidence for this candidate (validated quotes from its public source text). */
  evidenceRefs: EvidenceRef[];
  /** F01: the pack's rationale (validated free text; shown as the pack's assumption, never as a fact). */
  rationale: string;
};

export type EngineHints = {
  trust: PackTrust;
  applicability: Applicability;
  packVersion: string;
  /** Clause facts merged into the offer (bundled-reviewed + applies only). */
  appliedFacts: string[];
  /** Clause facts shown as candidates only (not used as facts). */
  candidateFacts: string[];
  /** The decision state of the deterministic baseline (never changed by candidates). */
  state: Decision['state'];
  /** State of the deterministic exit-plan search (planExits) on the same offer. */
  exitState: Decision['state'];
  baseline: { witnessCount: number; pairs: string[] };
  candidates: CandidateHint[];
  material: { count: number; pairs: string[] };
};

const HYP_ALT = 'cloud_hyp';
const PROC_ALT = 'cloud_proc';

const packRef = (f: ClauseFact): EvidenceRef[] => [f.ref];

/** Merge one reviewed fact into a cancellation field: fill unknown; disagree with observed → conflict. */
function mergeFact<T>(cur: Fact<T>, value: T, refs: EvidenceRef[], same: (a: T, b: T) => boolean): Fact<T> {
  if (cur.kind === 'unknown') return { kind: 'observed', value, refs };
  if (isDeterminate(cur)) return same(cur.value, value) ? cur : { kind: 'conflict', refs: [...cur.refs, ...refs].slice(0, 8), reason: 'checkout evidence and reviewed policy pack disagree' };
  return cur; // alternatives / conflict / not_applicable: leave to the page evidence
}

function applyReviewedFacts(offer: Offer, facts: readonly ClauseFact[]): { offer: Offer; applied: string[] } {
  let c: Cancellation = offer.cancellation;
  const applied: string[] = [];
  for (const f of facts) {
    switch (f.key) {
      case 'cancellation.effectiveOn': c = { ...c, effectiveOn: mergeFact(c.effectiveOn, f.value, packRef(f), (a, b) => a === b) }; applied.push(f.key); break;
      case 'cancellation.accessEnd': c = { ...c, accessEnd: mergeFact(c.accessEnd, f.value, packRef(f), (a, b) => a === b) }; applied.push(f.key); break;
      case 'cancellation.processingMaxHours':
        c = { ...c, processing: mergeFact(c.processing, { maxSec: String(BigInt(f.value) * 3600n), maxClosed: true }, packRef(f), (a, b) => a.maxSec === b.maxSec && a.maxClosed === b.maxClosed) };
        applied.push(f.key); break;
      default: break; // renewal.automatic / scope.region: informational for the engine (no offer field)
    }
  }
  return { offer: { ...offer, cancellation: c }, applied };
}

function resolveRef(t: TimeRef, purchaseAt: Instant, zone: string): Instant {
  return t.kind === 'absolute' ? t.at : addDuration(purchaseAt, t.offset, zone);
}

function anchorInstant(option: OfferOption, anchor: 'purchase' | 'trial_end' | 'next_charge', purchaseAt: Instant, zone: string): { at: Instant } | { reason: string } {
  if (anchor === 'purchase') return { at: purchaseAt };
  const rec = isDeterminate(option.recurring) ? resolveRef(option.recurring.value.first, purchaseAt, zone) : null;
  if (anchor === 'trial_end') {
    // "No trial" only when the page evidences it (something is charged today, or it states no renewal);
    // a today's charge or renewal that could not be read is NOT "no trial" (unknown is not absence).
    if (option.recurring.kind === 'not_applicable' || (isDeterminate(option.dueNow) && minorOf(option.dueNow.value) !== 0n)) return { reason: 'offer_has_no_evidenced_trial' };
    if (!isDeterminate(option.dueNow) || rec === null) return { reason: 'trial_end_not_evidenced' };
    return { at: rec };
  }
  const fixed = isDeterminate(option.fixedCharges) ? resolveRef(option.fixedCharges.value.first, purchaseAt, zone) : null;
  const cands = [rec, fixed].filter((x): x is Instant => x !== null && x > purchaseAt).sort();
  if (cands[0] !== undefined) return { at: cands[0] };
  // Evidenced absence of every further charge is not the same as an unreadable next charge.
  if (option.recurring.kind === 'not_applicable' && option.fixedCharges.kind === 'not_applicable') return { reason: 'offer_has_no_next_charge' };
  return { reason: 'next_charge_not_evidenced' };
}

const ENUMS: Readonly<Record<'effectiveOn' | 'accessEnd' | 'inclusivity', readonly string[]>> = {
  effectiveOn: ['request', 'completion'], accessEnd: ['on_request', 'on_completion', 'at_period_end'], inclusivity: ['before', 'at_or_before'],
};

/** Inject a hypothesis as a non-exhaustive alternatives fact. Returns null if it adds nothing. */
function hypothesize<T>(cur: Fact<T>, value: T, domain: readonly T[], altPrefix: string): Fact<T> | null {
  if (isDeterminate(cur)) {
    if (cur.value === value) return null;
    return { kind: 'alternatives', exhaustive: false, candidates: [
      { altId: 'evidenced', value: cur.value, refs: cur.refs.slice(0, 8), source: 'wording' },
      { altId: HYP_ALT, value, refs: [], source: 'hypothesis' },
    ] };
  }
  if (cur.kind === 'alternatives') {
    if (cur.candidates.some((c) => c.value === value) || cur.candidates.length >= 4) return null;
    return { kind: 'alternatives', exhaustive: false, candidates: [...cur.candidates, { altId: HYP_ALT, value, refs: [], source: 'hypothesis' }] };
  }
  // unknown / conflict / not_applicable: the hypothesis plus the other enum readings, all hypotheses.
  const others = domain.filter((d) => d !== value).slice(0, 3).map((d, i) => ({ altId: `${altPrefix}${i}`, value: d, refs: [], source: 'hypothesis' as const }));
  return { kind: 'alternatives', exhaustive: false, candidates: [{ altId: HYP_ALT, value, refs: [], source: 'hypothesis' }, ...others] };
}

function pairsOf(d: Decision, template: string, attributed: (w: Decision['worlds'][number]) => boolean, needCancel: boolean): Set<string> {
  const out = new Set<string>();
  for (const w of d.worlds) {
    if (needCancel && w.plan.cancelRequestAt === null) continue;
    if (!attributed(w)) continue;
    for (const c of CONSTRAINT_IDS) if (w.constraints[c].verdict === 'VIOL') out.add(`${template}|${c}`);
  }
  return out;
}

export type PackToEngineHintsInput = {
  pack: PolicyPack;
  trust: PackTrust;
  offer: Offer;
  intent: Intent;
  now: Instant;
  engine: HintEngine;
  zone?: string;
};

export function packToEngineHints(inp: PackToEngineHintsInput): EngineHints {
  const { pack, trust, intent, now, engine } = inp;
  const zone = inp.zone ?? 'UTC';
  const packVersion = `${pack.packId}@${pack.version}`;
  const regionFact = pack.clauseFacts.find((f) => f.key === 'scope.region');
  let applicability = scopeApplies(pack.scope, inp.offer.scope);
  if (applicability !== 'does_not_apply' && regionFact && inp.offer.scope.region !== undefined && inp.offer.scope.region !== regionFact.value) applicability = 'does_not_apply';
  // F26: a pack whose validTo has passed by the clock the tests run at applies nothing (same rule as the importer).
  if (pack.scope.validTo !== undefined && validToReached(pack.scope.validTo, now)) applicability = 'does_not_apply';
  const canMerge = trust === 'bundled-reviewed' && applicability === 'applies';
  const merged = canMerge ? applyReviewedFacts(inp.offer, pack.clauseFacts) : { offer: inp.offer, applied: [] };
  const offer = merged.offer;
  // Baseline uses the pack only when its facts were merged; candidate runs always cite it.
  const base = { offer, intent, now, zone, packVersions: canMerge ? [packVersion] : [], clarify: false } as const;

  const verify = engine.evaluate(base);
  const exits = engine.planExits(base);
  const baselinePairs = new Set<string>();
  for (const d of [verify, exits]) {
    for (const p of pairsOf(d, 'cancel_timing', () => true, true)) baselinePairs.add(p);
    for (const w of d.worlds) if (w.plan.cancelRequestAt !== null && w.constraints.access.verdict === 'VIOL') baselinePairs.add('access_retention|access');
  }
  const result: EngineHints = {
    trust, applicability, packVersion,
    appliedFacts: merged.applied,
    candidateFacts: canMerge ? [] : pack.clauseFacts.map((f) => `${f.key}=${String(f.value)}`),
    state: verify.state,
    exitState: exits.state,
    // Distinct (modeled case, requirement) failures: the verify and exit-plan runs share plans (e.g.
    // "never cancel"), so the same world can appear in both and must be counted once.
    baseline: { witnessCount: new Set([...verify.witnesses, ...exits.witnesses].map((w) => `${w.worldId}|${w.constraintId}`)).size, pairs: [...baselinePairs].sort() },
    candidates: [],
    material: { count: 0, pairs: [] },
  };
  if (applicability === 'does_not_apply') {
    result.candidates = pack.scenarioCandidates.map((c) => na(c, 'pack_scope_does_not_apply'));
    return result;
  }

  const option = offer.options.find((o) => o.id === offer.selectedOptionId);
  const materialSeen = new Set<string>();
  for (const c of pack.scenarioCandidates) {
    if (!option) { result.candidates.push(na(c, 'selected_option_missing')); continue; }
    if (c.template === 'access_retention' && intent.accessUntil === undefined) { result.candidates.push(na(c, 'intent_has_no_access_need')); continue; }
    const anchor = anchorInstant(option, c.variables.requestAnchor, now, zone);
    if ('reason' in anchor) { result.candidates.push(na(c, anchor.reason)); continue; }
    const r = epochSec(anchor.at) + BigInt(c.variables.requestOffsetSec);
    if (r < epochSec(now) || r >= epochSec(intent.horizonEnd)) { result.candidates.push(na(c, 'request_outside_horizon')); continue; }
    const plan: Plan = {
      optionId: option.id,
      addOnIds: offer.addOns.filter((a) => a.initiallySelected).map((a) => a.id).sort(),
      purchaseAt: now,
      cancelRequestAt: instantFromEpochSec(r),
    };
    // Hypotheses.
    let testOffer = offer;
    const injected: string[] = [];
    if (c.template === 'cancel_timing') {
      const h = c.variables.hypothesis;
      if (h) {
        const field = h.field;
        const domain = ENUMS[field];
        if (domain.includes(h.value)) {
          const cur = offer.cancellation[field] as Fact<string>;
          const f = hypothesize(cur, h.value, domain, 'alt_');
          if (f) { testOffer = { ...testOffer, cancellation: { ...testOffer.cancellation, [field]: f } }; injected.push(`cancellation.${field}`); }
        }
      }
      const ps = c.variables.processingSec;
      if (ps !== null) {
        const cur = testOffer.cancellation.processing;
        const covered = isDeterminate(cur) && BigInt(cur.value.maxSec) - (cur.value.maxClosed ? 0n : 1n) >= BigInt(ps);
        if (!covered) {
          const hyp = { maxSec: ps, maxClosed: true };
          const f: Fact<{ maxSec: string; maxClosed: boolean }> = isDeterminate(cur)
            ? { kind: 'alternatives', exhaustive: false, candidates: [
              { altId: 'evidenced', value: cur.value, refs: cur.refs.slice(0, 8), source: 'wording' },
              { altId: PROC_ALT, value: hyp, refs: [], source: 'hypothesis' }] }
            : { kind: 'alternatives', exhaustive: false, candidates: [
              { altId: PROC_ALT, value: hyp, refs: [], source: 'hypothesis' },
              { altId: 'proc_zero', value: { maxSec: '0', maxClosed: true }, refs: [], source: 'hypothesis' }] };
          testOffer = { ...testOffer, cancellation: { ...testOffer.cancellation, processing: f } };
          injected.push('cancellation.processing');
        }
      }
    }
    const d = engine.evaluate({ ...base, offer: testOffer, plans: [plan], packVersions: [packVersion] });
    const attributed = (w: Decision['worlds'][number]): boolean => injected.every((field) => w.interpretation[field] === (field === 'cancellation.processing' ? PROC_ALT : HYP_ALT));
    const ids = new Set(d.worlds.filter(attributed).map((w) => w.worldId));
    const violated = CONSTRAINT_IDS.filter((k) => d.worlds.some((w) => ids.has(w.worldId) && w.constraints[k].verdict === 'VIOL'));
    const keepDefinite = trust === 'bundled-reviewed' && injected.length === 0;
    const witnesses = d.witnesses.filter((w) => ids.has(w.worldId)).map((w) => ({ worldId: w.worldId, constraintId: w.constraintId, definite: keepDefinite && w.definite, conditions: w.conditions }));
    const pairs = new Set<string>();
    for (const k of violated) {
      if (c.template === 'access_retention' && k !== 'access') continue;
      pairs.add(`${c.template}|${k}`);
    }
    const materialPairs = [...pairs].filter((p) => !baselinePairs.has(p) && !materialSeen.has(p)).sort();
    for (const p of materialPairs) materialSeen.add(p);
    result.candidates.push({ id: c.id, template: c.template, status: 'tested', reason: null, plan, hypothesisInjected: injected, violated, witnesses, materialPairs, variables: c.variables, evidenceRefs: c.evidenceRefs.map((r) => ({ ...r })), rationale: c.rationale });
  }
  result.material = { count: materialSeen.size, pairs: [...materialSeen].sort() };
  return result;
}

function na(c: ScenarioCandidate, reason: string): CandidateHint {
  return { id: c.id, template: c.template, status: 'not_applicable', reason, plan: null, hypothesisInjected: [], violated: [], witnesses: [], materialPairs: [], variables: c.variables, evidenceRefs: c.evidenceRefs.map((r) => ({ ...r })), rationale: c.rationale };
}
