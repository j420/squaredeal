/** Shared query cores (verify / plan) used by the public API and by clarification what-ifs. */
import type { CoverageGap, DecisionState, Offer, Plan, Witness } from '@sd/domain';
import { evalPlan, verifyState, type Env } from './aggregate.js';
import { delayBreakpoints } from './breakpoints.js';
import { runPlans } from './plan.js';
import type { Breakpoint, EngineInput, EngineWorld, Limits, NonMonotone, PlanSearch, Uncertainty } from './types.js';
import { DEFAULT_LIMITS, EngineInputError } from './types.js';
import { uncertaintyOf } from './uncertainty.js';
import { validateInput } from './validate.js';

export type Core = {
  state: DecisionState;
  worlds: EngineWorld[];
  witnesses: Witness[];
  coverageGaps: CoverageGap[];
  breakpoints: Breakpoint[];
  nonMonotone: NonMonotone[];
  uncertainty: Uncertainty | null;
  planSearch: PlanSearch | null;
  steps: number;
};

export function limitsOf(input: EngineInput): Limits {
  return { ...DEFAULT_LIMITS, ...(input.limits ?? {}) };
}

export function makeEnv(input: EngineInput, offer: Offer = input.offer): Env {
  const limits = limitsOf(input);
  return { offer, intent: input.intent, zone: input.zone ?? 'UTC', limits, budget: { steps: 0, maxSteps: limits.maxSteps } };
}

export function prepare(input: EngineInput): Env {
  const issues = validateInput(input);
  if (issues.length > 0) throw new EngineInputError(issues);
  return makeEnv(input);
}

export function coreVerify(env: Env, plan: Plan): Core {
  const pe = evalPlan(env, plan, plan);
  const bp = delayBreakpoints(pe);
  return {
    state: verifyState(pe), worlds: pe.worlds, witnesses: pe.witnesses, coverageGaps: pe.coverage.gaps,
    breakpoints: bp.breakpoints, nonMonotone: bp.nonMonotone, uncertainty: uncertaintyOf(pe), planSearch: null, steps: env.budget.steps,
  };
}

export function corePlan(env: Env, plans: Plan[], base: Plan, extraGaps: CoverageGap[], blockedToggleGaps: CoverageGap[]): Core {
  const run = runPlans(env, plans, base, extraGaps, blockedToggleGaps);
  const breakpoints: Breakpoint[] = [];
  const nonMonotone: NonMonotone[] = [];
  for (const pe of run.evals) { const b = delayBreakpoints(pe); breakpoints.push(...b.breakpoints); nonMonotone.push(...b.nonMonotone); }
  breakpoints.push(...run.requestBreakpoints);
  return {
    state: run.state, worlds: run.evals.flatMap((e) => e.worlds), witnesses: run.witnesses, coverageGaps: run.coverageGaps,
    breakpoints, nonMonotone, uncertainty: run.recommended ? uncertaintyOf(run.recommended) : null, planSearch: run.search, steps: env.budget.steps,
  };
}
