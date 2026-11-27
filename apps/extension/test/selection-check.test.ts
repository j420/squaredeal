/**
 * F13/F32 (WP8): after a user changes an option on the page, the next user-initiated check reports
 * what it OBSERVED as selected. A "Switch to X" suggestion counts as done only when X is observed
 * selected at a newer revision. Pure function over real engine plan queries (synthetic oracle A);
 * nothing here touches a page.
 */
import { describe, expect, it } from 'vitest';
import { planExits } from '@sd/engine';
import type { CaptureResult, Offer } from '@sd/domain';
import { selectionCheck, type PanelState } from '../src/panel/controller.js';
import { selectionText } from '../src/panel/App.js';
import { A_NOW, caseAIntent, caseAIntro, caseAOffer, caseAOneTime } from '../../../packages/engine/test/fixtures.js';

const URL1 = 'https://store.example.test/checkout';
const offerA = (selected: 'intro' | 'onetime', observed = true): Offer => ({
  ...caseAOffer({ optionsComplete: true, selectedOptionId: selected, options: [{ ...caseAIntro(), label: 'Intro plan' }, { ...caseAOneTime(), label: 'One-time box' }] }),
  unsupported: observed ? [] : ['selected_option_not_observed'],
});
const cap = (revision: string, url = URL1) => ({ revision, sanitizedUrl: url }) as unknown as CaptureResult;
/** A previous ready state with the real plan query for that offer (only the fields selectionCheck reads). */
function ready(offer: Offer, revision: string, selection: PanelState extends infer P ? P extends { selection: infer S } ? S : never : never = { observed: null, previous: null, suggested: null, status: null }): PanelState {
  const plan = planExits({ offer, intent: caseAIntent(3000), now: A_NOW, searchOptions: true });
  return { phase: 'ready', capture: cap(revision), offer, plan, selection } as unknown as PanelState;
}

describe('selectionCheck (F13/F32)', () => {
  it('the engine suggests switching to the one-time box; the user selects it; the next check confirms it is observed at a newer revision', () => {
    const prev = ready(offerA('intro'), 'rev1');
    expect(prev.phase === 'ready' && prev.plan?.planSearch?.recommended?.optionId).toBe('onetime');
    const sel = selectionCheck(prev, cap('rev2'), offerA('onetime'));
    expect(sel).toEqual({
      observed: { optionId: 'onetime', label: 'One-time box' },
      previous: { optionId: 'intro', label: 'Intro plan', revision: 'rev1' },
      suggested: { optionId: 'onetime', label: 'One-time box', revision: 'rev1' },
      status: 'confirmed',
    });
    expect(selectionText(sel)).toBe('Selected on the page in this check: One-time box, the option suggested before. Square Deal didn’t change anything; it only read the page.');
  });

  it('a different option, no observed selection, or the same revision never confirms the suggestion', () => {
    const prev = ready(offerA('intro'), 'rev1');
    const still = selectionCheck(prev, cap('rev2'), offerA('intro'));
    expect(still.status).toBe('not_observed');
    expect(selectionText(still)).toBe('The suggested option (One-time box) is not shown as selected on the page in this check; Intro plan is.');
    const unseen = selectionCheck(prev, cap('rev2'), offerA('onetime', false));
    expect(unseen.status).toBe('not_observed');
    expect(unseen.observed).toBeNull();
    expect(selectionText(unseen)).toContain('no single selected option was seen');
    // Same revision as the suggestion: nothing changed on the page since, so nothing is confirmed.
    expect(selectionCheck(prev, cap('rev1'), offerA('onetime')).status).toBe('not_observed');
  });

  it('an unconfirmed suggestion is kept (memory only) until a later check observes it', () => {
    const first = selectionCheck(ready(offerA('intro'), 'rev1'), cap('rev2'), offerA('intro'));
    expect(first.status).toBe('not_observed');
    // The rev2 state carries the pending suggestion even when its own plan query no longer recommends anything.
    const rev2 = ready(offerA('intro'), 'rev2', first);
    if (rev2.phase === 'ready' && rev2.plan?.planSearch) rev2.plan = { ...rev2.plan, planSearch: { ...rev2.plan.planSearch, recommended: null } };
    const later = selectionCheck(rev2, cap('rev3'), offerA('onetime'));
    expect(later.status).toBe('confirmed');
    expect(later.suggested?.optionId).toBe('onetime');
  });

  it('no suggestion: a changed observed selection is reported as observed; another page or no previous check reports nothing', () => {
    // Budget $100: the intro plan already meets the intent (no switch suggested).
    const prev = { ...ready(offerA('intro'), 'rev1') } as PanelState;
    if (prev.phase === 'ready' && prev.plan?.planSearch) prev.plan = { ...prev.plan, planSearch: { ...prev.plan.planSearch, recommended: { optionId: 'intro', addOnIds: [], purchaseAt: A_NOW, cancelRequestAt: null } } };
    const changed = selectionCheck(prev, cap('rev2'), offerA('onetime'));
    expect(changed.status).toBe('changed');
    expect(selectionText(changed)).toBe('Selected on the page in this check: One-time box (it was Intro plan in the previous check).');
    expect(selectionCheck(prev, cap('rev2'), offerA('intro')).status).toBeNull();
    expect(selectionCheck(prev, cap('rev2', 'https://other.example.test/checkout'), offerA('onetime'))).toEqual({ observed: { optionId: 'onetime', label: 'One-time box' }, previous: null, suggested: null, status: null });
    expect(selectionCheck({ phase: 'idle' }, cap('rev1'), offerA('onetime')).status).toBeNull();
  });
});
