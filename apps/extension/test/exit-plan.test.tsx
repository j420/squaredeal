// @vitest-environment jsdom
/**
 * F13: the panel's exit-plan query (exitPlanFor). Real pure engine on synthetic fixtures only.
 * Covers the capped-comparison fallback (scoped to the option shown, never a hidden definite
 * negative) and that an uncapped option search is passed through unchanged.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Offer } from '@sd/domain';
import { planExits } from '@sd/engine';
import { ExitPlan, exitPlanView } from '@sd/ui';
import { exitPlanFor } from '../src/panel/exit-plan.js';
import {
  A_NOW, C_S, addOn, caseAIntent, caseAIntro, caseAOffer, caseAOneTime, caseCIntent, caseCOffer, obs, usd,
} from '../../../packages/engine/test/fixtures.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });
/** Renders the exit card and returns its visible text. */
function exitCardText(node: React.ReactNode): string {
  host = document.createElement('div');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(node));
  const region = host.querySelector('section.sd-exit');
  if (!region) throw new Error('no exit card');
  return region.textContent ?? '';
}

const capped = (d: ReturnType<typeof planExits>): boolean => d.coverage.gaps.some((g) => g.kind === 'cap' && g.factor === 'candidate_plans');

/** Reviewer repro: oracle-C trial with three options (selected "Paid trial" $1) and two optional $0 add-ons. */
function trialOffer(complete: boolean, paidDue = 100): Offer {
  const base = caseCOffer(obs('at_period_end', 'keep access until the trial ends'));
  const trial = base.options[0];
  if (!trial) throw new Error('fixture');
  return {
    ...base,
    options: [
      { ...trial, id: 'paid', label: 'Paid trial', dueNow: obs(usd(paidDue), '$1 trial') },
      { ...trial, id: 'free', label: 'Free trial' },
      { ...trial, id: 'paid2', label: 'Paid trial 2', dueNow: obs(usd(200), '$2 trial') },
    ],
    selectedOptionId: 'paid', optionsComplete: complete,
    addOns: [addOn('gift', { amount: obs(usd(0), 'free gift') }), addOn('card', { label: 'card', amount: obs(usd(0), 'free card') })],
  };
}

describe('exitPlanFor (F13)', () => {
  it.each([true, false])('reviewer repro (optionsComplete=%s): capped comparison → never "No plan works"; uncompared options named', (complete) => {
    const offer = trialOffer(complete);
    const input = { offer, intent: caseCIntent(), now: C_S };
    // Preconditions: the comparison is capped, the selected option alone is not and has no plan.
    const searched = planExits({ ...input, searchOptions: true });
    const selectedOnly = planExits(input);
    expect(capped(searched)).toBe(true);
    expect(capped(selectedOnly)).toBe(false);
    expect(selectedOnly.state).toBe('NO_SUPPORTED_PLAN');

    const d = exitPlanFor(input);
    expect(d.state).toBe('UNRESOLVED');
    expect(d.coverage.complete).toBe(false);
    expect(d.coverage.gaps.some((g) => g.kind === 'cap' && g.factor === 'candidate_plans')).toBe(true);
    expect(d.coverage.gaps.some((g) => g.kind === 'options_incomplete')).toBe(true);
    expect(d.planSearch?.recommended).toBeNull();

    const v = exitPlanView(d, offer);
    expect(v.pill.word).toBe('Depends');
    expect(v.headline).toBe('Depends: no plan works for the option shown, and other options weren’t compared');
    expect(v.reasons[0]).toBe('We didn’t compare the other options on this page (Free trial and Paid trial 2): checking every cancellation time for every option would go over our limit of 64 plans. This result is for the option shown.');
    expect(v.reasons).toContain('Our check was limited in size (the number of plans compared), so not every case was checked.');

    const t = exitCardText(<ExitPlan decision={d} offer={offer} />);
    expect(t).not.toContain('No plan works');
    expect(t).not.toContain('No plan we checked works');
    expect(t).toContain('Free trial');
    expect(t).toContain('Another option might work.');
  });

  it('fallback with a plan for the option shown: scoped "Matches for the option shown" wording and the note', () => {
    // Selected option is $0 too, so the selected-only search finds a robust plan.
    const offer = trialOffer(false, 0);
    const input = { offer, intent: caseCIntent(), now: C_S };
    expect(capped(planExits({ ...input, searchOptions: true }))).toBe(true);
    const selectedOnly = planExits(input);
    expect(selectedOnly.state).toBe('SUPPORTED_IN_MODEL');

    const d = exitPlanFor(input);
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    expect(d.coverage.complete).toBe(false);
    expect(d.planSearch?.recommended?.optionId).toBe('paid');
    const v = exitPlanView(d, offer);
    expect(v.pill.word).toBe('Matches for the option shown');
    expect(v.headline).toBe('A plan that works in every modeled case for the option shown');
    expect(v.reasons[0]).toBe('We didn’t compare the other options on this page (Free trial and Paid trial 2): checking every cancellation time for every option would go over our limit of 64 plans. This plan is for the option shown.');
    expect(v.plan?.text.startsWith('Buy the option shown')).toBe(true);
    const t = exitCardText(<ExitPlan decision={d} offer={offer} />);
    expect(t).not.toMatch(/\bbest\b|\bonly plan\b/i);
  });

  it('uncapped option search is passed through unchanged', () => {
    const offer = caseAOffer({ options: [{ ...caseAIntro(), label: 'Intro plan' }, { ...caseAOneTime(), label: 'One-time box' }] });
    const input = { offer, intent: caseAIntent(3000), now: A_NOW };
    const searched = planExits({ ...input, searchOptions: true });
    expect(capped(searched)).toBe(false);
    const d = exitPlanFor(input);
    expect({ ...d, computedAt: '' }).toEqual({ ...searched, computedAt: '' });
    expect(d.planSearch?.recommended?.optionId).toBe('onetime');
  });

  it('single-option offer: the plain search, no fallback note', () => {
    const offer = caseAOffer({ options: [caseAIntro()], selectedOptionId: 'intro' });
    const d = exitPlanFor({ offer, intent: caseAIntent(2500), now: A_NOW });
    expect(d.coverage.gaps.some((g) => g.kind === 'options_incomplete')).toBe(false);
    expect(exitPlanView(d, offer).reasons.join(' ')).not.toContain('didn’t compare');
  });
});
