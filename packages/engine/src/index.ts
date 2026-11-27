/**
 * @sd/engine public API (F24). Pure, deterministic; see README.md for the contract and semantics.
 */
import { CONSTRAINT_IDS, ENGINE_VERSION, epochSec, type ConstraintId, type CoverageGap, type Decision, type DecisionState, type EvidenceRef, type Offer, type Plan } from '@sd/domain';
import { missingOf } from './aggregate.js';
import { rankClarifications } from './clarify.js';
import { corePlan, coreVerify, guarded, makeEnv, newBudget, prepare, type Core } from './core.js';
import { baselinePlan, generateCandidates } from './plan.js';
import type { EngineDecision, EngineInput, ExpectationCheck, PlanSearchInput } from './types.js';
import { canonicalRefs, cmpStr, normalizePlan, planId, sortGaps, uniqSorted } from './util.js';
import type { Budget } from './worlds.js';

export * from './types.js';
export { validateInput } from './validate.js';
export { trueTotal } from './total.js';
export { QUESTION_TEMPLATES } from './clarify.js';
export { fieldDescriptors, optionField, cancelField, addOnField } from './fields.js';
export * from './compare.js';
export { testPromise, PROMISE_KINDS, PROMISE_CASE_IDS, type PromiseKind, type PromiseInput, type PromiseTestInput, type PromiseCaseId, type PromiseStatus, type PromiseReason, type PromiseExitFee, type PromiseCase, type PromiseTest } from './promise.js';

export const ASSUMPTIONS: readonly string[] = [
  'Horizon is half-open [purchase, intent.horizonEnd); only cashflows inside it are totalled. The 24-month horizon cap is engine policy computed in UTC.',
  'Calendar arithmetic uses the evidenced offer.scope.zone; without one, values are modelled in the computing zone (input zone, default UTC) and a scope.zone coverage gap withholds definite assurance.',
  'Month-end overflow is constrained (Jan 31 + 1 month = Feb 28/29); this is an unevidenced interpretation recorded on the trace, so violations resting on it are not definite.',
  'Time tick is 1 second; processing delay is integer seconds within its evidenced bound; the top of an open bound also stands for delays just below the bound.',
  'Extra mandatory fees are charged once at purchase.',
  'The cutoff fact applies to the first renewal; later cutoffs are inferred only when the cutoff equals the renewal instant.',
  'A remaining-fraction exit fee without evidenced rounding is a floor..ceil range, never the consumer-favourable floor.',
  'Unknown amounts are never zero: totals with unknown components are null; known parts are a lower bound only.',
  'Modelled outcomes are not merchant guarantees, actual charge predictions or legal advice.',
];

/** Called after validation: scope instants are schema-valid and compared as instants (FR-6/SEM-9). */
function staleState(input: EngineInput): DecisionState | null {
  if (input.stale) return 'STALE';
  if (input.unavailable) return 'UNAVAILABLE';
  const now = epochSec(input.now);
  const { validTo, validFrom } = input.offer.scope;
  if (validTo !== undefined && epochSec(validTo) < now) return 'STALE';
  if (validFrom !== undefined && epochSec(validFrom) > now) return 'STALE';
  return null;
}

function assemble(input: EngineInput, query: 'verify' | 'plan', core: Core | null, state: DecisionState, rerun: ((o: Offer) => Core) | null, budget: Budget): EngineDecision {
  const base = {
    query,
    offerRevision: input.offer.revision,
    intentRevision: input.intent.revision,
    packVersions: [...(input.packVersions ?? [])].sort(cmpStr),
    engineVersion: ENGINE_VERSION,
    computedAt: input.now,
    assumptions: [...ASSUMPTIONS],
  };
  if (!core) {
    return { ...base, state, worlds: [], witnesses: [], coverage: { complete: false, gaps: [] }, missing: [], nextQuestion: null, breakpoints: [], nonMonotone: [], valueBreakpoints: [], valueNonMonotone: [], clarifications: [], uncertainty: null, planSearch: null, steps: 0 };
  }
  const extra: CoverageGap[] = [];
  // Clarifications are ranked only for UNRESOLVED decisions, within the decision's single step
  // budget (SEM-5): when it runs out, ranking stops and a cap gap is reported.
  let clarifications: EngineDecision['clarifications'] = [];
  if (rerun && input.clarify !== false && state === 'UNRESOLVED') {
    const ranked = rankClarifications(input.offer, core.worlds, (o) => { const c = rerun(o); return { state: c.state, worlds: c.worlds }; }, budget);
    clarifications = ranked.clarifications;
    if (ranked.truncated) extra.push({ kind: 'cap', factor: 'clarification_steps', limit: budget.maxSteps, actual: budget.steps });
  }
  const gaps = sortGaps([...core.coverageGaps, ...extra]);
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
    valueBreakpoints: core.valueBreakpoints,
    valueNonMonotone: core.valueNonMonotone,
    clarifications,
    uncertainty: core.uncertainty,
    planSearch: core.planSearch,
    steps: budget.steps,
  };
}

/** Caller plans normalised, deduplicated and ordered by plan id (output independent of input order, SEM-11). */
function canonicalPlans(plans: readonly Plan[]): Plan[] {
  const m = new Map<string, Plan>();
  for (const p of plans.map(normalizePlan)) m.set(planId(p), p);
  return [...m.entries()].sort((a, b) => cmpStr(a[0], b[0])).map(([, p]) => p);
}

/** Verify (0–1 plan) or plan query over ≥2 caller-given plans. Throws EngineInputError on invalid input. */
export function evaluate(input: EngineInput): EngineDecision {
  return guarded(() => {
    const budget = newBudget(input);
    prepare(input, budget);
    const plans = canonicalPlans(input.plans ?? []);
    const query = plans.length >= 2 ? 'plan' : 'verify';
    const pre = staleState(input);
    if (pre) return assemble(input, query, null, pre, null, budget);
    const run = (offer: Offer): Core => {
      const env = makeEnv(input, offer, budget);
      const base = baselinePlan(offer, input.now);
      return query === 'plan' ? corePlan(env, plans, base, [], []) : coreVerify(env, plans[0] ?? base);
    };
    const core = run(input.offer);
    return assemble(input, query, core, core.state, run, budget);
  });
}

/** Plan query with engine-generated candidates (cancel timing, add-on toggles, optionally options). */
export function planExits(input: PlanSearchInput): EngineDecision {
  return guarded(() => {
    const noPlans: PlanSearchInput = { ...input, plans: [] };
    const budget = newBudget(noPlans);
    prepare(noPlans, budget);
    const pre = staleState(noPlans);
    if (pre) return assemble(noPlans, 'plan', null, pre, null, budget);
    const run = (offer: Offer): Core => {
      const env = makeEnv(noPlans, offer, budget);
      const cand = generateCandidates(env, input.now, input.searchOptions ?? false);
      return corePlan(env, cand.plans, baselinePlan(offer, input.now), cand.gaps, cand.blockedToggleGaps);
    };
    const core = run(input.offer);
    return assemble(noPlans, 'plan', core, core.state, run, budget);
  });
}

/** F15: which trace steps and cash flows a constraint's verdict rests on (exact refs only, never invented). */
const TIMING_STEPS = ['effective', 'processing', 'cutoff', 'inclusivity'];
const EXPECTATION_STEPS: Readonly<Record<ConstraintId, readonly string[]>> = {
  currency: ['due_now', 'fixed', 'recurring', 'extra_fees', 'add_on'],
  max_total: ['due_now', 'fixed', 'recurring', 'extra_fees', 'add_on', 'exit_fee', ...TIMING_STEPS],
  recurrence: ['recurring', ...TIMING_STEPS],
  quantity: ['quantity'],
  access: ['access', ...TIMING_STEPS],
  max_exit_fee: ['exit_fee', ...TIMING_STEPS],
};
const flowCounts = (c: ConstraintId, id: string): boolean =>
  c === 'max_total' || c === 'currency' || (c === 'recurrence' && id.includes('/recurring#')) || (c === 'max_exit_fee' && id.endsWith('/exit_fee'));
/** Fields whose reading or conflict bears on a constraint (interpretation/conflict steps name their field first). */
const OPTION_KEYS: Readonly<Record<ConstraintId, readonly string[] | 'any'>> = {
  currency: ['dueNow', 'fixedCharges', 'recurring', 'extraFees', 'amount'], max_total: 'any', recurrence: ['recurring'], quantity: ['quantity'],
  access: [], max_exit_fee: ['exitFee', 'minimumTermPeriods', 'recurring'],
};
function fieldBears(c: ConstraintId, field: string): boolean {
  const keys = OPTION_KEYS[c];
  if (keys === 'any') return true;
  if (field.startsWith('cancellation.')) return c !== 'quantity' && c !== 'currency';
  return keys.some((k) => field.endsWith(`.${k}`));
}
function expectationRefs(c: ConstraintId, ws: readonly EngineDecision['worlds'][number][]): EvidenceRef[] {
  const steps = new Set(EXPECTATION_STEPS[c]);
  const out: EvidenceRef[] = [];
  for (const w of ws) {
    for (const t of w.trace) {
      const named = t.step === 'interpretation' || t.step === 'conflict';
      if (named ? t.field !== undefined && fieldBears(c, t.field) : steps.has(t.step)) out.push(...(t.refs ?? []));
    }
    for (const f of w.cashflows) if (flowCounts(c, f.id)) out.push(...f.refs);
  }
  return canonicalRefs(out);
}

/**
 * F15: confirmed expectations vs modelled consequences. Neutral wording; never attributes intent.
 * Only the relevant worlds count (verify: all; plan query: the recommended plan, else the
 * baseline when it was evaluated, else every evaluated plan). 'consistent' requires complete
 * coverage, a decisive state and every relevant world SAT; a definite witness is a 'mismatch' (with
 * no recommended or baseline plan: only when every evaluated plan has one, ND-4); everything else
 * is 'uncertain' (FR-5/SEM-4).
 */
export function reconcileExpectations(d: EngineDecision): ExpectationCheck[] {
  let worlds = d.worlds;
  // Plan ids whose own definite witness is required for a mismatch (null: any definite witness).
  let perPlan: string[] | null = null;
  if (d.planSearch) {
    const rec = d.planSearch.recommended;
    const baseId = planId(d.planSearch.baseline);
    if (rec) { const id = planId(rec); worlds = d.worlds.filter((w) => w.planId === id); }
    else if (d.worlds.some((w) => w.planId === baseId)) worlds = d.worlds.filter((w) => w.planId === baseId);
    else perPlan = uniqSorted(d.planSearch.candidates.map((c) => c.planId));
  }
  const ids = new Set(worlds.map((w) => w.worldId));
  const witnesses = d.witnesses.filter((w) => ids.has(w.worldId));
  const planOf = new Map(worlds.map((w) => [w.worldId, w.planId]));
  const worldOf = new Map(worlds.map((w) => [w.worldId, w]));
  const assured = d.coverage.complete && (d.state === 'SUPPORTED_IN_MODEL' || d.state === 'VIOLATION_FOUND' || d.state === 'NO_SUPPORTED_PLAN');
  return CONSTRAINT_IDS.map((c): ExpectationCheck => {
    const ws = witnesses.filter((w) => w.constraintId === c);
    const definite = ws.filter((w) => w.definite);
    const witnessRefs = (xs: typeof ws) => expectationRefs(c, xs.flatMap((x) => { const w = worldOf.get(x.worldId); return w ? [w] : []; }));
    const notMetRefs = () => expectationRefs(c, worlds.filter((w) => w.constraints[c].verdict !== 'SAT'));
    if (perPlan === null ? definite.length > 0 : perPlan.length > 0 && perPlan.every((p) => definite.some((w) => planOf.get(w.worldId) === p))) {
      return { constraintId: c, status: 'mismatch', detail: perPlan === null
        ? `Evidenced terms conflict with the confirmed expectation (${c}).`
        : `Evidenced terms conflict with the confirmed expectation (${c}) in every evaluated plan.`, refs: witnessRefs(definite) };
    }
    if (worlds.length === 0) return { constraintId: c, status: 'uncertain', detail: 'No current modelled result.', refs: [] };
    if (perPlan !== null && definite.length > 0) {
      const n = new Set(definite.map((w) => planOf.get(w.worldId))).size;
      return { constraintId: c, status: 'uncertain', detail: `No plan is recommended; evidenced terms conflict with the confirmed expectation (${c}) in ${n} of ${perPlan.length} evaluated plans.`, refs: witnessRefs(definite) };
    }
    if (!assured) return { constraintId: c, status: 'uncertain', detail: `Whether the confirmed expectation (${c}) holds depends on terms outside the model or unresolved coverage.`, refs: notMetRefs() };
    if (ws.length > 0 || worlds.some((w) => w.constraints[c].verdict !== 'SAT')) return { constraintId: c, status: 'uncertain', detail: `Whether the confirmed expectation (${c}) holds depends on unresolved terms.`, refs: notMetRefs() };
    return { constraintId: c, status: 'consistent', detail: `Consistent with the confirmed expectation (${c}) in all modelled worlds.`, refs: expectationRefs(c, worlds) };
  });
}

/** Narrow an engine result to the domain Decision contract (compile-time assignability check). */
export const asDecision = (d: EngineDecision): Decision => d;
