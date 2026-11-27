/** F13 finite option-list completeness signal (WP3). Synthetic store-shaped captures only. */
import { describe, expect, it } from 'vitest';
import type { CaptureResult, ControlObs } from '@sd/domain';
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
const mapControls = (c: CaptureResult, f: (x: ControlObs) => ControlObs): CaptureResult => ({ ...c, controls: c.controls.map(f) });

describe('F13 optionsComplete signal', () => {
  it('store meal kit: one radio group, every radio read, nothing truncated → complete', async () => {
    const offer = await compile(full(storeMeal()));
    expect(offer.options.map((o) => o.label)).toEqual(['Intro plan', 'One-time box']);
    expect(offer.optionsComplete).toBe(true);
  });

  it('meal kit with a weekly series: complete list → at $30 the search switches to the $26.99 one-time box; at $25 nothing', async () => {
    const offer = await compile(full(mealKit()));
    expect(offer.optionsComplete).toBe(true);
    const at30 = planExits({ offer, intent: intent('3000'), now: NOW, searchOptions: true });
    expect(at30.state).toBe('SUPPORTED_IN_MODEL');
    expect(at30.planSearch?.recommended?.optionId).toBe(offer.options.find((o) => /one-time/i.test(o.label))?.id);
    const at25 = planExits({ offer, intent: intent('2500'), now: NOW, searchOptions: true });
    expect(at25.planSearch?.recommended).toBeNull();
    // Same page without the shadow-root evidence: never complete, never a switch.
    const partial = await compile(mealKit());
    expect(partial.optionsComplete).toBe(false);
    expect(planExits({ offer: partial, intent: intent('3000'), now: NOW, searchOptions: true }).state).toBe('UNRESOLVED');
  });

  it('fail closed: each missing piece of evidence keeps it false', async () => {
    const base = full(storeMeal());
    const cases: [string, CaptureResult][] = [
      ['shadow-root count absent', storeMeal()],
      ['truncated', { ...base, coverage: { ...base.coverage, truncated: true } }],
      ['cross-origin frame', { ...base, coverage: { ...base.coverage, crossOriginFrames: 1 } }],
      ['shadow root skipped', { ...base, coverage: { ...base.coverage, shadowRootsSkipped: 1 } }],
      ['a disabled radio', mapControls(base, (x) => (x.kind === 'radio' && x.state === 'unchecked' ? { ...x, disabled: true } : x))],
      ['two radio groups', mapControls(base, (x) => (x.controlId === 'ctl_plan-one-time' ? { ...x, group: 'other' } : x))],
      ['unnamed group', mapControls(base, (x) => (x.kind === 'radio' ? { ...x, group: null } : x))],
      ['no radio checked', mapControls(base, (x) => (x.kind === 'radio' ? { ...x, state: 'unchecked' } : x))],
      ['a select control', { ...base, controls: [...base.controls, { controlId: 'ctl_size', kind: 'select', labelEvidenceId: 'ev_title', state: 'Large', disabled: false, group: 'size' }] }],
      ['radio label suspicious', { ...base, snippets: base.snippets.map((s) => (s.evidenceId === 'ev_onetime' ? { ...s, visibility: 'suspicious' as const } : s)) }],
    ];
    for (const [name, c] of cases) expect((await compile(c)).optionsComplete, name).toBe(false);
  });

  it('an option claim missing from the proposal (radio not one-to-one) → false', async () => {
    const c = full(mealKit());
    const rules = validateProposal(rulesExtract(c), c).proposal;
    const merged = mergeRulesAndModel(rules, null);
    const one = { ...merged, options: merged.options.slice(0, 1) };
    expect((await compileOffer(one, c, CTX)).offer.optionsComplete).toBe(false);
  });

  it('trial page: one group, both plans read; its price list only restates amounts the options and add-on state → complete', async () => {
    const offer = await compile(full(storeTrial()));
    expect(offer.options).toHaveLength(2);
    expect(offer.optionsComplete).toBe(true);
    // The same list naming a third, unpriced-elsewhere plan ($7.99) → not complete.
    const c = full(storeTrial());
    const extra: CaptureResult = { ...c, snippets: c.snippets.map((s) => (s.evidenceId === 'ev_terms_prices' ? { ...s, text: `${s.text} Lite $7.99 per month.` } : s)) };
    expect((await compile(extra)).optionsComplete).toBe(false);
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

describe('WP3 review blocking 2: priced plan-like text outside the radio group → not complete', () => {
  const withSnip = (c: CaptureResult, text: string, role: 'notice' | 'price' | 'other' = 'notice'): CaptureResult =>
    ({ ...c, snippets: [...c.snippets, { evidenceId: 'ev_extra', role, text, visibility: 'visible', order: 60 }] });
  for (const [label, text, role] of [
    ['"Also available" notice', 'Also available: Family box, $19.99 for 4 meals.', 'notice'],
    ['card-style plan without a radio', 'Starter box $14.99', 'price'],
    ['a sentence naming no option', 'Weekly delivery from $12.50 a box.', 'other'],
  ] as const) {
    it(`${label} → optionsComplete false; at $30 no switch, UNRESOLVED with options_incomplete`, async () => {
      const offer = await compile(withSnip(full(mealKit()), text, role));
      expect(offer.optionsComplete).toBe(false);
      const d = planExits({ offer, intent: intent('3000'), now: NOW, searchOptions: true });
      expect(d.state).toBe('UNRESOLVED');
      expect(d.coverage.gaps).toContainEqual({ kind: 'options_incomplete' });
      expect(d.planSearch?.recommended?.optionId ?? null).not.toBe(offer.options.find((o) => /one/i.test(o.label))?.id);
    });
  }
  it('controls: text without an amount, or naming exactly one option, keeps it complete', async () => {
    expect((await compile(withSnip(full(mealKit()), 'Boxes arrive in insulated packaging.'))).optionsComplete).toBe(true);
    expect((await compile(withSnip(full(storeMeal()), 'The One-time box costs $26.99.'))).optionsComplete).toBe(true);
    expect((await compile(withSnip(full(storeMeal()), 'Starter box $14.99'))).optionsComplete).toBe(false);
    // An order-summary line restating the selected plan's own amounts is not another option…
    expect((await compile(withSnip(full(storeMeal()), 'Then 2 boxes at $29.99 each', 'other'))).optionsComplete).toBe(true);
    // …but the same line with an amount no option states is.
    expect((await compile(withSnip(full(storeMeal()), 'Then 2 boxes at $24.99 each', 'other'))).optionsComplete).toBe(false);
    expect((await compile(full(mealKit()))).optionsComplete).toBe(true);
  });
  it('non-blocking: possibly-hidden text on the page → not complete', async () => {
    const c = full(mealKit());
    expect((await compile({ ...c, coverage: { ...c.coverage, hiddenWordedRuns: 1 } })).optionsComplete).toBe(false);
  });
});
