/**
 * F30 WP3: add-on terms in the plain-language view (restated under the same fail-closed checks, or
 * kept visibly as written), source-linked figures and neutral phrasing. Synthetic fixtures only.
 */
import { describe, expect, it } from 'vitest';
import type { Offer } from '@sd/domain';
import { plainLanguageView, typedFactsOf } from '../src/index.js';
import { addOn, caseAOffer, caseBOffer, f10Offer, obs, offer, option, usd } from '../../engine/test/fixtures.js';
import { bannedIn } from './cases.js';

const ACCUSE = ['dark pattern', 'deceptive', 'trick', 'scam', 'illegal', 'hidden fee', 'guarantee', 'guaranteed', 'safe', 'you are protected'];
const withAddOn = (amountQuote: string, optionalQuote: string, optional = true): Offer =>
  offer({ options: [option('basic')], addOns: [addOn('wrap', { label: 'Gift wrap', amount: obs(usd(400), amountQuote), optional: obs(optional, optionalQuote) })] });
const items = (o: Offer) => plainLanguageView(o);
const byKey = (o: Offer, k: string) => items(o).find((i) => i.key === k);

describe('F30 add-on terms are no longer skipped', () => {
  it('a plain add-on price and "Optional." are restated, each with its quote', () => {
    const o = withAddOn('Add-on price is $4.00', 'Optional');
    expect(byKey(o, 'addon:wrap.amount')).toMatchObject({ paraphrase: 'Add-on price: $4.00.', doubt: null, quotes: [{ quote: 'Add-on price is $4.00' }] });
    expect(byKey(o, 'addon:wrap.optional')).toMatchObject({ paraphrase: 'You can remove this add-on.', doubt: null });
    expect(byKey(o, 'addon:wrap.amount')?.topic).toMatch(/add-on price/i);
  });

  it('a quote that names the product or adds a claim is kept as written (term visibly preserved, never dropped)', () => {
    const o = withAddOn('Add Dessert pack — $3.49 one time', 'Optional. Added to your first box and charged today.');
    const a = byKey(o, 'addon:wrap.amount');
    const b = byKey(o, 'addon:wrap.optional');
    expect(a).toMatchObject({ paraphrase: null, doubt: expect.any(String) as string });
    expect(a?.quotes.map((q) => q.quote)).toEqual(['Add Dessert pack — $3.49 one time']);
    expect(b).toMatchObject({ paraphrase: null });
    expect(b?.quotes.map((q) => q.quote)).toEqual(['Optional. Added to your first box and charged today.']);
  });

  it('a negated optionality quote ("cannot be removed") is never restated as removable', () => {
    const o = withAddOn('Add-on price is $4.00', 'This add-on cannot be removed', false);
    const b = byKey(o, 'addon:wrap.optional');
    expect(b?.paraphrase).toBeNull();
    expect(b?.quotes[0]?.quote).toBe('This add-on cannot be removed');
  });

  it('an amount that differs from the quote is never restated', () => {
    const o = offer({ options: [option('basic')], addOns: [addOn('wrap', { amount: obs(usd(400), 'Add-on price is $5.00') })] });
    expect(byKey(o, 'addon:wrap.amount')?.paraphrase).toBeNull();
  });
});

describe('F30 source-linked totals and neutral phrase (over the shared fixtures)', () => {
  const offers: [string, Offer][] = [
    ['meal kit', caseAOffer()], ['trial', caseBOffer()], ['F10 minimum term', f10Offer()],
    ['add-on', withAddOn('Add-on price is $4.00', 'Optional')],
    ['meal kit + add-on', caseAOffer({ addOns: [addOn('dessert', { label: 'Dessert pack' })] })],
  ];
  for (const [name, o] of offers) {
    it(`${name}: every amount a restatement states is stated by one of its own cited quotes (source-linked)`, () => {
      for (const it2 of items(o)) {
        if (!it2.paraphrase) continue;
        expect(it2.quotes.length, it2.key).toBeGreaterThan(0);
        const quoted = new Set(it2.quotes.flatMap((q) => typedFactsOf(q.quote).amounts));
        for (const a of typedFactsOf(it2.paraphrase).amounts) expect(quoted.has(a), `${it2.key}: ${a}`).toBe(true);
      }
    });
    it(`${name}: restatements and doubt lines use neutral wording (no assurance, accusation or raw ids)`, () => {
      for (const it2 of items(o)) {
        const t = `${it2.topic} ${it2.paraphrase ?? ''} ${it2.doubt ?? ''}`;
        expect(bannedIn(t), it2.key).toEqual([]);
        for (const w of ACCUSE) expect(t.toLowerCase(), it2.key).not.toContain(w);
      }
    });
  }
});
