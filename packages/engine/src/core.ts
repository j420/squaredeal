/** Shared query cores (verify / plan) used by the public API and by clarification what-ifs. */
import { isDeterminate, type CoverageGap, type DecisionState, type Offer, type Plan, type Witness } from '@sd/domain';
import { evalPlan, verifyState, type Env } from './aggregate.js';
import { delayBreakpoints, valueBreakpoints } from './breakpoints.js';
import { runPlans } from './plan.js';
import type { Breakpoint, EngineInput, EngineWorld, Limits, NonMonotone, PlanSearch, Uncertainty, ValueBreakpoint, ValueNonMonotone } from './types.js';
import { DEFAULT_LIMITS, EngineInputError, HARD_LIMITS } from './types.js';
import { uncertaintyOf } from './uncertainty.js';
import { validateInput } from './validate.js';
import type { Budget } from './worlds.js';

export type Core = {
  state: DecisionState;
  worlds: EngineWorld[];
  witnesses: Witness[];
  coverageGaps: CoverageGap[];
  breakpoints: Breakpoint[];
  nonMonotone: NonMonotone[];
  valueBreakpoints: ValueBreakpoint[];
  valueNonMonotone: ValueNonMonotone[];
  uncertainty: Uncertainty | null;
  planSearch: PlanSearch | null;
  steps: number;
};

/** Caller limits over the defaults, clamped to the hard maxima (SEM-10). */
export function limitsOf(input: EngineInput): Limits {
  const out: Limits = { ...DEFAULT_LIMITS };
  for (const k of Object.keys(DEFAULT_LIMITS) as (keyof Limits)[]) {
    const v = input.limits?.[k];
    if (v !== undefined) out[k] = Math.min(v, HARD_LIMITS[k]);
  }
  return out;
}

export const newBudget = (input: EngineInput): Budget => ({ steps: 0, maxSteps: limitsOf(input).maxSteps });

/**
 * The computing zone is the determinate `offer.scope.zone` when evidenced; otherwise `input.zone`
 * (default 'UTC'), which is not evidence (FR-2/MT-1). One budget may be shared across runs (SEM-5).
 */
export function makeEnv(input: EngineInput, offer: Offer = input.offer, budget: Budget = newBudget(input)): Env {
  const limits = limitsOf(input);
  const zf = offer.scope.zone;
  const evidenced = zf !== undefined && isDeterminate(zf);
  return {
    offer, intent: input.intent, limits, budget,
    zone: evidenced ? zf.value : input.zone ?? 'UTC',
    zoneEvidenced: evidenced,
    zoneGapKind: zf?.kind === 'conflict' ? 'conflict' : 'missing_field',
  };
}

export function prepare(input: EngineInput, budget?: Budget): Env {
  const issues = validateInput(input);
  if (issues.length > 0) throw new EngineInputError(issues);
  return makeEnv(input, input.offer, budget);
}

/**
 * Typed fail-closed backstop (SEM-8/MT-5): a domain RangeError (time or money out of range) on input
 * that passed validation becomes an EngineInputError, never an untyped crash.
 */
export function guarded<T>(fn: () => T): T {
  try { return fn(); } catch (e) {
    if (e instanceof RangeError) throw new EngineInputError([`value out of supported range: ${e.message}`]);
    throw e;
  }
}

export function coreVerify(env: Env, plan: Plan): Core {
  const pe = evalPlan(env, plan, plan);
  const bp = delayBreakpoints(pe);
  const vb = valueBreakpoints(pe, env.intent);
  return {
    state: verifyState(pe), worlds: pe.worlds, witnesses: pe.witnesses, coverageGaps: pe.coverage.gaps,
    breakpoints: bp.breakpoints, nonMonotone: bp.nonMonotone, valueBreakpoints: vb.breakpoints, valueNonMonotone: vb.nonMonotone, uncertainty: uncertaintyOf(pe, env.offer), planSearch: null, steps: env.budget.steps,
  };
}

export function corePlan(env: Env, plans: Plan[], base: Plan, extraGaps: CoverageGap[], blockedToggleGaps: CoverageGap[]): Core {
  const run = runPlans(env, plans, base, extraGaps, blockedToggleGaps);
  const breakpoints: Breakpoint[] = [];
  const nonMonotone: NonMonotone[] = [];
  const vbs: ValueBreakpoint[] = [];
  const vnm: ValueNonMonotone[] = [];
  for (const pe of run.evals) {
    const b = delayBreakpoints(pe); breakpoints.push(...b.breakpoints); nonMonotone.push(...b.nonMonotone);
    const v = valueBreakpoints(pe, env.intent); vbs.push(...v.breakpoints); vnm.push(...v.nonMonotone);
  }
  breakpoints.push(...run.requestBreakpoints);
  return {
    state: run.state, worlds: run.evals.flatMap((e) => e.worlds), witnesses: run.witnesses, coverageGaps: run.coverageGaps,
    breakpoints, nonMonotone, valueBreakpoints: vbs, valueNonMonotone: vnm, uncertainty: run.recommended ? uncertaintyOf(run.recommended, env.offer) : null, planSearch: run.search, steps: env.budget.steps,
  };
}
