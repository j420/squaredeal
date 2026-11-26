/**
 * @sd/engine public API (F24). Pure, deterministic; see README.md for the contract and semantics.
 */
import { CONSTRAINT_IDS, ENGINE_VERSION, type Decision, type DecisionState, type Offer } from '@sd/domain';
import { missingOf } from './aggregate.js';
import { rankClarifications } from './clarify.js';
import { corePlan, coreVerify, makeEnv, prepare, type Core } from './core.js';
import { baselinePlan, generateCandidates } from './plan.js';
import type { EngineDecision, EngineInput, ExpectationCheck, PlanSearchInput } from './types.js';
import { normalizePlan, sortGaps } from './util.js';

export * from './types.js';
export { validateInput } from './validate.js';
export { trueTotal } from './total.js';
export { QUESTION_TEMPLATES } from './clarify.js';
export { fieldDescriptors, optionField, cancelField, addOnField } from './fields.js';

export const ASSUMPTIONS: readonly string[] = [
  'Horizon is half-open [purchase, intent.horizonEnd); only cashflows inside it are totalled.',
  'Calendar arithmetic uses the explicit zone input (default UTC); month-end overflow is constrained (Jan 31 + 1 month = Feb 28/29).',
  'Time tick is 1 second; processing delay is integer seconds within its evidenced bound.',
  'Extra mandatory fees are charged once at purchase.',
  'The cutoff fact applies to the first renewal; later cutoffs are inferred only when the cutoff equals the renewal instant.',
  'Unknown amounts are never zero: totals with unknown components are null; known parts are a lower bound only.',
  'Modelled outcomes are not merchant guarantees, actual charge predictions or legal advice.',
];

function staleState(input: EngineInput): DecisionState | null {
  if (input.stale) return 'STALE';
  if (input.unavailable) return 'UNAVAILABLE';
  const vt = input.offer.scope.validTo;
  if (vt !== undefined && vt < input.now) return 'STALE';
  return null;
}

function assemble(input: EngineInput, query: 'verify' | 'plan', core: Core | null, state: DecisionState, rerun: ((o: Offer) => Core) | null): EngineDecision {
  const base = {
    query,
    offerRevision: input.offer.revision,
    intentRevision: input.intent.revision,
    packVersions: [...(input.packVersions ?? [])].sort(),
    engineVersion: ENGINE_VERSION,
    computedAt: input.now,
    assumptions: [...ASSUMPTIONS],
  };
  if (!core) {
    return { ...base, state, worlds: [], witnesses: [], coverage: { complete: false, gaps: [] }, missing: [], nextQuestion: null, breakpoints: [], nonMonotone: [], clarifications: [], uncertainty: null, planSearch: null, steps: 0 };
  }
  const gaps = sortGaps(core.coverageGaps);
  const clarifications = rerun && input.clarify !== false ? rankClarifications(input.offer, core.worlds, (o) => { const c = rerun(o); return { state: c.state, worlds: c.worlds }; }) : [];
  return {
    ...base,
    state,
    worlds: core.worlds,
    witnesses: core.witnesses,
    coverage: { complete: gaps.length === 0, gaps },
    missing: missingOf(gaps),
    nextQuestion: clarifications[0] ?? null,
    breakpoints: core.breakpoints,
    nonMonotone: core.nonMonotone,
    clarifications,
    uncertainty: core.uncertainty,
    planSearch: core.planSearch,
    steps: core.steps,
  };
}

/** Verify (0–1 plan) or plan query over ≥2 caller-given plans. Throws EngineInputError on invalid input. */
export function evaluate(input: EngineInput): EngineDecision {
  const plans = (input.plans ?? []).map(normalizePlan);
  const query = plans.length >= 2 ? 'plan' : 'verify';
  const pre = staleState(input);
  if (pre) return assemble(input, query, null, pre, null);
  prepare(input);
  const run = (offer: Offer): Core => {
    const env = makeEnv(input, offer);
    const base = baselinePlan(offer, input.now);
    return query === 'plan' ? corePlan(env, plans, base, [], []) : coreVerify(env, plans[0] ?? base);
  };
  const core = run(input.offer);
  return assemble(input, query, core, core.state, run);
}

/** Plan query with engine-generated candidates (cancel timing, add-on toggles, optionally options). */
export function planExits(input: PlanSearchInput): EngineDecision {
  const pre = staleState(input);
  const noPlans: PlanSearchInput = { ...input, plans: [] };
  if (pre) return assemble(noPlans, 'plan', null, pre, null);
  prepare(noPlans);
  const run = (offer: Offer): Core => {
    const env = makeEnv(noPlans, offer);
    const cand = generateCandidates(env, input.now, input.searchOptions ?? false);
    return corePlan(env, cand.plans, baselinePlan(offer, input.now), cand.gaps, cand.blockedToggleGaps);
  };
  const core = run(input.offer);
  return assemble(noPlans, 'plan', core, core.state, run);
}

/** F15: confirmed expectations vs modelled consequences. Neutral wording; never attributes intent. */
export function reconcileExpectations(d: EngineDecision): ExpectationCheck[] {
  return CONSTRAINT_IDS.map((c): ExpectationCheck => {
    const viol = d.witnesses.find((w) => w.constraintId === c);
    if (viol?.definite) return { constraintId: c, status: 'mismatch', detail: `Evidenced terms conflict with the confirmed expectation (${c}).` };
    if (viol || d.worlds.some((w) => w.constraints[c].verdict === 'UNK')) return { constraintId: c, status: 'uncertain', detail: `Whether the confirmed expectation (${c}) holds depends on unresolved terms.` };
    if (d.worlds.length === 0) return { constraintId: c, status: 'uncertain', detail: 'No current modelled result.' };
    return { constraintId: c, status: 'consistent', detail: `Consistent with the confirmed expectation (${c}) in all modelled worlds.` };
  });
}

/** Narrow an engine result to the domain Decision contract (compile-time assignability check). */
export const asDecision = (d: EngineDecision): Decision => d;
