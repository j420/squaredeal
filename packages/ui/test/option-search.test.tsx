// @vitest-environment jsdom
/**
 * F13 (H simple scope): the exit plan renders the engine's option search. Every decision here is the
 * real pure engine (planExits with searchOptions) on synthetic oracle A; nothing is hand-crafted.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { planExits } from '@sd/engine';
import type { Offer } from '@sd/domain';
import { ExitPlan, exitPlanView } from '../src/index.js';
import { bannedIn } from './cases.js';
import { A_NOW, caseAIntent, caseAIntro, caseAOffer, caseAOneTime, unk } from '../../engine/test/fixtures.js';

afterEach(cleanup);

/** Oracle A with human labels (the engine fixture uses ids as labels). */
const offerA = (optionsComplete: boolean): Offer => caseAOffer({
  optionsComplete,
  options: [{ ...caseAIntro(), label: 'Intro plan' }, { ...caseAOneTime(), label: 'One-time box' }],
});
const planA = (budgetMinor: number, optionsComplete: boolean) =>
  planExits({ offer: offerA(optionsComplete), intent: caseAIntent(budgetMinor), now: A_NOW, searchOptions: true });

const NO_AUTO = /we will switch|we(?:’|')ll switch|switching for you|automatically switch|auto-?switch|we changed/i;

describe('F13 option search in the exit plan', () => {
  it('oracle A at $25, incomplete option list: the incomplete-list label, no recommendation', () => {
    const d = planA(2500, false);
    expect(d.planSearch?.recommended).toBeNull();
    const offer = offerA(false);
    const v = exitPlanView(d, offer);
    expect(v.plan).toBeNull();
    expect(v.ties).toEqual([]);
    expect(v.reasons).toContain('No option we could see on the page fits, and the page may have options we didn’t see.');
    expect(v.optionsNote).toContain('Discounts that depend on other choices aren’t modeled');

    render(<ExitPlan decision={d} offer={offer} />);
    const r = screen.getByRole('region', { name: 'Exit plan' });
    const t = r.textContent ?? '';
    expect(t).toContain('the page may have options we didn’t see');
    expect(r.querySelector('.sd-plan')).toBeNull();
    // The one-time box is only a row in the table of checked plans, never a suggestion.
    expect(t).not.toMatch(/A plan that works in every modeled case/);
    expect(t).not.toMatch(NO_AUTO);
    expect(r.querySelectorAll('button')).toHaveLength(0);
    expect(bannedIn(t)).toEqual([]);
  });

  it('oracle A at $30, incomplete option list: SAT one-time box is not suggested and is labelled', () => {
    const d = planA(3000, false);
    expect(d.planSearch?.recommended).toBeNull();
    const v = exitPlanView(d, offerA(false));
    expect(v.plan).toBeNull();
    expect(v.reasons).toContain('The page may have options we didn’t see, so we don’t suggest switching to a different option.');
    const row = v.candidates.find((c) => c.text.startsWith('Switch to One-time box'));
    expect(row?.result).toBe('Not suggested: the page may have options we didn’t see');
    expect(row?.worst).toBe('$26.99');
  });

  it('oracle A at $30, complete option list: "Switch to One-time box"', () => {
    const d = planA(3000, true);
    expect(d.state).toBe('SUPPORTED_IN_MODEL');
    const offer = offerA(true);
    render(<ExitPlan decision={d} offer={offer} />);
    const r = screen.getByRole('region', { name: 'Exit plan' });
    expect(r.querySelector('.sd-plan')?.textContent).toBe('Switch to One-time box and don’t cancel.');
    const t = r.textContent ?? '';
    expect(t).toContain('A plan that works in every modeled case');
    expect(t).toContain('Any switch is yours to make on the page.');
    expect(t).not.toContain('may have options we didn’t see');
    expect(t).not.toMatch(NO_AUTO);
    expect(r.querySelectorAll('button')).toHaveLength(0);
    expect(bannedIn(t)).toEqual([]);
  });

  it('oracle A at $25, complete option list: no option fits; the budget is never suggested to change', () => {
    const d = planA(2500, true);
    expect(d.state).toBe('NO_SUPPORTED_PLAN');
    const v = exitPlanView(d, offerA(true));
    expect(v.plan).toBeNull();
    expect(v.reasons.join(' ')).not.toMatch(/raise|increase|higher budget|spend more/i);
    expect(v.reasons.join(' ')).not.toContain('options we didn’t see');
  });

  it('only the options the page shows are ever named (no invented option)', () => {
    const d = planA(3000, true);
    const v = exitPlanView(d, offerA(true));
    for (const c of v.candidates) expect(c.text).toMatch(/^(Buy the option shown|Switch to One-time box)\b/);
  });

  it('incomplete list + unclear terms on the other option: names the unclear terms, never "no option fits"', () => {
    const offer = caseAOffer({ optionsComplete: false, options: [{ ...caseAIntro(), label: 'Intro plan' }, { ...caseAOneTime({ extraFees: unk('shipping') }), label: 'One-time box' }] });
    const d = planExits({ offer, intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
    expect(d.planSearch?.recommended).toBeNull();
    const v = exitPlanView(d, offer);
    expect(v.reasons).toEqual([
      'Some plans may work, but it depends on terms the page doesn’t state clearly.',
      'The page may have options we didn’t see, so we don’t suggest switching to a different option.',
    ]);
    expect(v.candidates.find((c) => c.text.startsWith('Switch to One-time box'))?.result).toBe('Depends on unclear terms');
  });

  it('a single-option search has no options note', () => {
    const offer = caseAOffer({ options: [caseAIntro()], selectedOptionId: 'intro' });
    const d = planExits({ offer, intent: caseAIntent(2500), now: A_NOW, searchOptions: true });
    expect(exitPlanView(d, offer).optionsNote).toBeNull();
  });
});
