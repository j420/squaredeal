/**
 * WP3 rounds 4–5 (item 7 + coverage chips): honest wording when a minimum term / exit fee is stated on the page but not
 * checked, and the first payment of a series that starts at purchase is never called avoidable.
 * Real extractor + engine on synthetic fictional pages.
 */
import { describe, expect, it } from 'vitest';
import { calendarMonths, seconds } from '@sd/domain';
import { evaluate, trueTotal } from '@sd/engine';
import { ABSENCE_NOT_CONFIRMED_COPY, STATED_NOT_CHECKED_COPY, decisionView, plainLanguageView, trueTotalView } from '../src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../../extract/src/index.js';
import { CTX, NOW } from '../../extract/test/fixtures.js';
import { MINTERM_FEE, storeMemberMonthly, storeMinTerm } from '../../extract/test/wp3-fixtures.js';
import { intent, obs, offer, option, usd } from '../../engine/test/fixtures.js';

async function compiled() {
  const c = storeMemberMonthly();
  return (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
}

describe('item 7: stated but not checked', () => {
  it('the plain-language view says the minimum term and exit fee are stated but not checked — never "Not stated on the page"', async () => {
    const o = await compiled();
    const items = plainLanguageView(o);
    for (const k of ['minimumTermPeriods', 'exitFee']) {
      const it2 = items.find((i) => i.key === `option:${o.selectedOptionId}.${k}`);
      expect(it2?.doubt).toBe(STATED_NOT_CHECKED_COPY);
      expect(it2?.doubt).not.toBe('Not stated on the page.');
    }
  });
  it('control: a term the page really does not state still says "Not stated on the page."', () => {
    const o = offer({ options: [option('m', { minimumTermPeriods: { kind: 'unknown', missing: 'minimumTermPeriods', reason: 'not stated on the captured page' } })] });
    expect(plainLanguageView(o).find((i) => i.key === 'option:m.minimumTermPeriods')?.doubt).toBe('Not stated on the page.');
  });
});

describe('item 7: a series that starts at purchase', () => {
  const recurringFrom = (first: { kind: 'after_purchase'; offset: ReturnType<typeof seconds> | ReturnType<typeof calendarMonths> }) =>
    offer({ options: [option('m', { dueNow: { kind: 'not_applicable', refs: [{ evidenceId: 'ev_checkout', quote: 'first payment today' }] }, recurring: obs({ amount: usd(2000), period: calendarMonths(1), first }) })] });
  it('first charge at purchase → the row is not called "avoidable only by cancelling in time" for that charge', () => {
    const o = recurringFrom({ kind: 'after_purchase', offset: seconds(0) });
    const t = trueTotal({ offer: o, intent: intent({ recurrencePolicy: 'recurring_ok' }), now: NOW });
    const row = trueTotalView(t, o).components.find((c) => c.key === 'option:m.recurring');
    expect(row?.label).toBe('Recurring charge (the first is charged at purchase; later ones are avoidable only by cancelling in time)');
  });
  it('control: a renewal that starts a month after purchase keeps the renewal label', () => {
    const o = recurringFrom({ kind: 'after_purchase', offset: calendarMonths(1) });
    const t = trueTotal({ offer: o, intent: intent({ recurrencePolicy: 'recurring_ok' }), now: NOW });
    expect(trueTotalView(t, o).components.find((c) => c.key === 'option:m.recurring')?.label).toBe('Renewal charge (avoidable only by cancelling in time)');
  });
});

describe('round 5: coverage chips say "stated but not checked" for a read term / fee', () => {
  const chipsFor = async (c: ReturnType<typeof storeMinTerm>) => {
    const offer = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
    const i = intent({ recurrencePolicy: 'recurring_ok', horizonEnd: '2028-01-01T00:00:00Z' });
    const decision = evaluate({ offer, intent: i, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: '2027-05-16T00:00:00Z' }] });
    return decisionView({ decision, offer, intent: i }).chips;
  };
  // The engine reports the first missing field of a plan, so the term and the fee are each shown on a
  // page where that one is the open field.
  it('term stated on the page → "Stated on the page but not checked: the minimum term, so no total relies on it."', async () => {
    const chips = await chipsFor(storeMinTerm());
    expect(chips.find((x) => x.key.startsWith('missing:') && x.key.endsWith('minimumTermPeriods'))?.text).toBe('Stated on the page but not checked: the minimum term, so no total relies on it.');
  });
  it('fee stated, term genuinely not stated: the term chip says "Not stated", the fee line says stated-but-not-checked', async () => {
    const chips = await chipsFor(storeMinTerm(null, MINTERM_FEE));
    expect(chips.find((x) => x.key.startsWith('missing:') && x.key.endsWith('minimumTermPeriods'))?.text).toBe('Not stated on the page: the minimum term.');
    const c = storeMinTerm(null, MINTERM_FEE);
    const o = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
    expect(plainLanguageView(o).find((x) => x.key.endsWith('.exitFee'))?.doubt).toBe(STATED_NOT_CHECKED_COPY);
  });
  it('exit fee chip (term not applicable, fee stated but not checked) → "Stated on the page but not checked: …"', () => {
    const na = { kind: 'not_applicable' as const, refs: [{ evidenceId: 'ev_term', quote: 'There is no minimum term' }] };
    const o = offer({ options: [option('m', { minimumTermPeriods: na, exitFee: { kind: 'unknown', missing: 'exitFee', reason: 'stated on the page but not checked: x' } })] });
    const i = intent({ recurrencePolicy: 'recurring_ok' });
    const decision = evaluate({ offer: o, intent: i, now: NOW, plans: [{ optionId: 'm', addOnIds: [], purchaseAt: NOW, cancelRequestAt: '2027-05-16T00:00:00Z' }] });
    const chip = decisionView({ decision, offer: o, intent: i }).chips.find((x) => x.key.startsWith('missing:') && x.key.endsWith('exitFee'));
    expect(chip?.text).toMatch(/^Stated on the page but not checked: .+, so no total relies on it\.$/);
  });
  it('an evidenced absence that is not confirmed → "The page says there is no …" (never "Not stated")', async () => {
    const c = storeMinTerm('There is no minimum term.', 'There is no cancellation fee.');
    const withRider = { ...c, snippets: [...c.snippets, { evidenceId: 'ev_r5_ui', role: 'other' as const, text: 'Ending your membership costs $15.', visibility: 'visible' as const, order: 99 }] };
    const chips = await chipsFor(withRider);
    const missing = chips.filter((x) => x.key.startsWith('missing:') && /minimumTermPeriods|exitFee/.test(x.key));
    expect(missing.length).toBeGreaterThan(0);
    for (const chip of missing) expect(chip.text).toMatch(/^The page says there is no .+, but other text on it wasn’t checked against that, so no total relies on it\.$/);
    const o = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(withRider), withRider).proposal, null), withRider, CTX)).offer;
    expect(plainLanguageView(o).find((x) => x.key.endsWith('.exitFee'))?.doubt).toBe(ABSENCE_NOT_CONFIRMED_COPY);
  });
  it('control: a page that genuinely states neither → "Not stated on the page: …"', async () => {
    const chips = await chipsFor(storeMinTerm(null, null));
    const missing = chips.filter((x) => x.key.startsWith('missing:') && /minimumTermPeriods|exitFee/.test(x.key));
    expect(missing.length).toBeGreaterThan(0);
    for (const chip of missing) expect(chip.text).toMatch(/^Not stated on the page: .+\.$/);
  });
});
