/**
 * F13 option list: NEVER complete (WP3 confirmation review, integrator decision). The absence of other
 * options cannot be proven from page text, so no 'Switch to' advice rests on a complete list.
 * Synthetic store-shaped captures only.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { planExits } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, NOW, mealKit } from './fixtures.js';
import { storeMeal, storeTrial } from './store-fixtures.js';

const full = (c: CaptureResult): CaptureResult => ({ ...c, coverage: { ...c.coverage, shadowRootsSkipped: 0 } });
async function compile(c: CaptureResult) {
  const rules = validateProposal(rulesExtract(c), c).proposal;
  return (await compileOffer(mergeRulesAndModel(rules, null), c, CTX)).offer;
}
const intent = (maxMinor: string) => ({
  id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2027-03-01T00:00:00Z', recurrencePolicy: 'no_renewal_charge' as const,
  explicitlyConfirmed: true as const, confirmedAt: NOW, maxTotal: { currency: 'USD' as const, minor: maxMinor }, quantity: { op: 'eq' as const, n: 1 },
});

describe('F13 optionsComplete is never true', () => {
  const withSnip = (c: CaptureResult, text: string, role: 'notice' | 'price' | 'other' = 'notice'): CaptureResult =>
    ({ ...c, snippets: [...c.snippets, { evidenceId: 'ev_extra', role, text, visibility: 'visible', order: 60 }] });
  const pages: [string, CaptureResult][] = [
    ['store meal kit (one radio group, everything read)', full(storeMeal())],
    ['meal kit fixture', full(mealKit())],
    ['trial page', full(storeTrial())],
    // Confirmation-review repros: a cheaper option the old signal missed.
    ['"Lite box 9.00 USD one time."', withSnip(full(mealKit()), 'Lite box 9.00 USD one time.')],
    ['"9 dollars"', withSnip(full(mealKit()), 'Lite box for 9 dollars.')],
    ['"99 cents"', withSnip(full(mealKit()), 'Sample box for 99 cents.')],
    ['an amount equal to a known one ($9.99)', withSnip(full(mealKit()), 'Lite box $9.99.')],
    ['"Try the Lite box."', withSnip(full(mealKit()), 'Try the Lite box.')],
    ['"Also available" notice', withSnip(full(mealKit()), 'Also available: Family box, $19.99 for 4 meals.')],
    ['card plan without a radio', withSnip(full(mealKit()), 'Starter box $14.99', 'price')],
  ];
  for (const [name, c] of pages) {
    it(`${name} → optionsComplete false`, async () => expect((await compile(c)).optionsComplete).toBe(false));
  }
  for (const [name, c] of pages.slice(3)) {
    it(`${name}: the option search never claims a definite answer at $30 (UNRESOLVED with options_incomplete, never NO_SUPPORTED_PLAN, no switch)`, async () => {
      const offer = await compile(c);
      const d = planExits({ offer, intent: intent('3000'), now: NOW, searchOptions: true });
      expect(d.state).toBe('UNRESOLVED');
      expect(d.coverage.gaps).toContainEqual({ kind: 'options_incomplete' });
      expect(d.planSearch?.recommended?.optionId ?? offer.selectedOptionId).toBe(offer.selectedOptionId);
    });
  }
  it('control: the meal kit at $30 — the $26.99 one-time box fits, but no switch is recommended on an incomplete list', async () => {
    const offer = await compile(full(mealKit()));
    const d = planExits({ offer, intent: intent('3000'), now: NOW, searchOptions: true });
    expect(d.state).toBe('UNRESOLVED');
    expect(d.planSearch?.message).toBe('no matching option among inspected choices');
    expect(d.planSearch?.candidates.some((k) => k.plan.optionId !== offer.selectedOptionId && k.violated.length === 0)).toBe(true);
  });
});

describe('F13 discount wording → unknown dependency (fail closed)', () => {
  const withText = (text: string, where: 'option' | 'page'): CaptureResult => {
    const c = full(mealKit());
    return where === 'option'
      ? { ...c, snippets: c.snippets.map((s) => (s.evidenceId === 'ev_opt_onetime' ? { ...s, text: `${s.text} ${text}` } : s)) }
      : { ...c, snippets: [...c.snippets, { evidenceId: 'ev_promo', role: 'notice', text, visibility: 'visible', order: 50 }] };
  };
  for (const [text, where] of [
    ['$26.99 with Subscribe & Save.', 'option'], ['10% off when you add a second box.', 'option'], ['Promo price for new customers.', 'option'],
    ['Coupon applied at the next step.', 'page'], ['Members save: member price shown.', 'page'],
  ] as const) {
    it(`"${text}" (${where}) → no switch to the one-time box at $30`, async () => {
      const offer = await compile(withText(text, where));
      const one = offer.options.find((o) => /one/i.test(o.label));
      expect(one?.discountDependency?.kind).toBe('unknown');
      const d = planExits({ offer, intent: intent('3000'), now: NOW, searchOptions: true });
      expect(d.planSearch?.recommended?.optionId).not.toBe(one?.id);
      expect(d.state).toBe('UNRESOLVED');
    });
  }
  for (const text of ['Taxes and delivery are included.', 'Save your preferences for next time.', 'Choose a delivery day after checkout.']) {
    it(`honest negative: "${text}" sets no dependency`, async () => {
      const offer = await compile(withText(text, 'page'));
      expect(offer.options.every((o) => o.discountDependency === undefined)).toBe(true);
    });
  }
});

