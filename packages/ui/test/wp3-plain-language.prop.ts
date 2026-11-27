/** F30 WP3 property: add-on price restatements only when the quote states exactly that amount with neutral words. Synthetic. */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { plainLanguageView } from '../src/index.js';
import { addOn, obs, offer, option, usd } from '../../engine/test/fixtures.js';

const NEUTRAL_AMOUNT_WORDS = ['the', 'a', 'an', 'your', 'of', 'add', 'on', 'addon', 'price', 'costs', 'cost', 'is', 'extra'];
const fmt = (minor: number): string => `$${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;

describe('F30 add-on price restatement is exact and fail closed', () => {
  it('restated ⇒ quote amount = fact amount and every quote word is neutral; any other word ⇒ quote only', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 99999 }), fc.integer({ min: 1, max: 99999 }), fc.boolean(),
      fc.option(fc.oneof(fc.stringMatching(/^[a-z]{3,9}$/), fc.constantFrom(...NEUTRAL_AMOUNT_WORDS)), { nil: null }), fc.constantFrom('Add-on price is', 'Add-on price', 'Extra cost', 'Price'),
      (fact, other, same, extra, lead) => {
        const quoted = same ? fact : other;
        const quote = `${lead} ${fmt(quoted)}${extra ? ` ${extra}` : ''}`;
        const o = offer({ options: [option('basic')], addOns: [addOn('x', { amount: obs(usd(fact), quote) })] });
        const item = plainLanguageView(o).find((i) => i.key === 'addon:x.amount');
        expect(item?.quotes.map((q) => q.quote)).toEqual([quote]);
        if (item?.paraphrase) {
          expect(quoted).toBe(fact);
          expect(item.paraphrase).toBe(`Add-on price: ${fmt(fact)}.`);
          if (extra) expect(NEUTRAL_AMOUNT_WORDS).toContain(extra);
        } else {
          expect(item?.doubt).not.toBeNull();
        }
        if (quoted !== fact) expect(item?.paraphrase).toBeNull();
      },
    ), { seed: 20261127, numRuns: 500 });
    // Non-vacuous: the plain, exact case is restated.
    const o = offer({ options: [option('basic')], addOns: [addOn('x', { amount: obs(usd(349), 'Add-on price is $3.49') })] });
    expect(plainLanguageView(o).find((i) => i.key === 'addon:x.amount')?.paraphrase).toBe('Add-on price: $3.49.');
  });
});
