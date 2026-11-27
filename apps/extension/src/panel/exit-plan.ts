/**
 * F13: the panel's exit-plan query. The exit plan also compares the other options inspected on the
 * page (planExits with searchOptions). Comparing options multiplies the candidate plans. When that
 * comparison hits the engine's candidate-plan cap but the selected option alone does not, the
 * complete selected-option search is shown instead (a truncated search can hide the plan the
 * complete one finds), but scoped honestly to the option shown:
 * - the comparison's cap gap and an options_incomplete gap are carried onto the shown decision, so
 *   coverage is never complete and the view names the options that were not compared;
 * - NO_SUPPORTED_PLAN becomes UNRESOLVED: a switch to an uncompared option might work, so a definite
 *   negative is not allowed;
 * - SUPPORTED_IN_MODEL stays (a plan that works for the option shown is a true statement); the view
 *   scopes its wording to the option shown;
 * - any other state is kept as the engine computed it.
 * Pure: the engine only, no network, DOM or storage.
 */
import type { CoverageGap, Instant, Intent, Offer } from '@sd/domain';
import { planExits, type EngineDecision } from '@sd/engine';
import { NO_PLAN_FOR_SHOWN_OPTION } from '@sd/ui';

const candidateCap = (d: EngineDecision): CoverageGap | undefined => d.coverage.gaps.find((g) => g.kind === 'cap' && g.factor === 'candidate_plans');

export function exitPlanFor(input: { offer: Offer; intent: Intent; now: Instant }): EngineDecision {
  const searched = planExits({ ...input, searchOptions: true });
  const cap = candidateCap(searched);
  if (input.offer.options.length < 2 || !cap) return searched;
  const selectedOnly = planExits(input);
  if (candidateCap(selectedOnly) || !selectedOnly.planSearch) return searched;
  return scopeToShownOption(selectedOnly, cap);
}

function scopeToShownOption(d: EngineDecision, cap: CoverageGap): EngineDecision {
  const ps = d.planSearch;
  if (!ps) return d;
  const gaps: CoverageGap[] = [...d.coverage.gaps];
  if (!gaps.some((g) => g.kind === 'cap' && g.factor === 'candidate_plans')) gaps.push(cap);
  if (!gaps.some((g) => g.kind === 'options_incomplete')) gaps.push({ kind: 'options_incomplete' });
  const negative = d.state === 'NO_SUPPORTED_PLAN';
  return {
    ...d,
    state: negative ? 'UNRESOLVED' : d.state,
    coverage: { complete: false, gaps },
    missing: negative ? [...d.missing, NO_PLAN_FOR_SHOWN_OPTION] : d.missing,
    planSearch: { ...ps, message: negative ? NO_PLAN_FOR_SHOWN_OPTION : ps.message },
  };
}
