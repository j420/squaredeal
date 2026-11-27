/**
 * WP3 round 4, item 7: honest wording when a minimum term / exit fee is stated on the page but not
 * checked, and the first payment of a series that starts at purchase is never called avoidable.
 * Real extractor + engine on synthetic fictional pages.
 */
import { describe, expect, it } from 'vitest';
import { calendarMonths, seconds } from '@sd/domain';
import { trueTotal } from '@sd/engine';
import { STATED_NOT_CHECKED_COPY, plainLanguageView, trueTotalView } from '../src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../../extract/src/index.js';
import { CTX, NOW } from '../../extract/test/fixtures.js';
import { storeMemberMonthly } from '../../extract/test/wp3-fixtures.js';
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
