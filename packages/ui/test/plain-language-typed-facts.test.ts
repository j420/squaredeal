/**
 * F30 typed-fact equality: a restatement is shown only when the amounts (minor units + currency),
 * periods, spans, counts, fractions, instants, bounds and qualifiers it states EXACTLY equal the
 * typed fact, and the quoted text states the same values. Otherwise only the quote is shown.
 * Synthetic, fictional fixtures only (test-only); no model, no runtime answer key.
 */
import { describe, expect, it } from 'vitest';
import { calendarDays, money, type Fact, type Offer, type OfferOption } from '@sd/domain';
import { expectedTypedFacts, negationCount, plainLanguageView, selfContradicts, typedFactMismatch, typedFactsOf } from '../src/index.js';
import { na, obs, offer, option, usd } from '../../engine/test/fixtures.js';

const yearly = (minor = 11988, currency: 'USD' | 'EUR' = 'USD') =>
  ({ amount: money(currency, BigInt(minor)), period: { unit: 'calendar_year' as const, n: 1 }, first: { kind: 'absolute' as const, at: '2026-12-03T12:00:00Z' } });
const withOption = (over: Partial<OfferOption>): Offer => offer({ options: [option('annual', over)] });
const item = (o: Offer, key: string) => plainLanguageView(o).find((i) => i.key === key);
const recurringItem = (quote: string, value = yearly()) => item(withOption({ recurring: obs(value, quote) }), 'option:annual.recurring');

describe('typed-fact tokenizer (pure)', () => {
  it('reads amounts in minor units with currency, periods, spans, bounds and instants exactly once', () => {
    expect(typedFactsOf('then $119.88/year')).toMatchObject({ amounts: ['USD:11988'], periods: ['calendar_year:1'], counts: [], spans: [] });
    expect(typedFactsOf('Renews automatically at $119.88 every year.')).toMatchObject({ amounts: ['USD:11988'], periods: ['calendar_year:1'], counts: [] });
    expect(typedFactsOf('EUR 1,299.00 per month')).toMatchObject({ amounts: ['EUR:129900'], periods: ['calendar_month:1'] });
    expect(typedFactsOf('Cancellation requests are processed within 72 hours')).toMatchObject({ spans: ['seconds:259200'], bounds: ['le'] });
    expect(typedFactsOf('A cancellation can take up to 72 h to process.')).toMatchObject({ spans: ['seconds:259200'], bounds: ['le'] });
    expect(typedFactsOf('72 business hours').spans).toEqual(['business_hour:72']);
    expect(typedFactsOf('two further boxes at $29.99 each, every 2 weeks')).toMatchObject({ counts: ['2'], amounts: ['USD:2999'], periods: ['calendar_day:14'] });
    expect(typedFactsOf('ends on Thu 3 Dec 2026, 12:00 UTC').instants).toEqual(['2026-12-03T12:00Z']);
    expect(typedFactsOf('ends on 3 Dec 2026').instants).toEqual(['date:2026-12-03']); // no zoned time: never an instant
    expect(typedFactsOf('$119.88 + tax').qualifiers).toEqual(['plus_tax']);
    expect(typedFactsOf('$26.99 one-time').counts).toEqual([]); // "one-time" is not a count
    expect(typedFactsOf('$9.999').amounts[0]).toMatch(/^\?/); // wrong decimal count is never an amount
  });

  it('expected facts come from the typed value, not from any text', () => {
    expect(expectedTypedFacts('recurring', obs(yearly()))).toMatchObject({ amounts: ['USD:11988'], periods: ['calendar_year:1'] });
    expect(expectedTypedFacts('processing', obs({ maxSec: '259200', maxClosed: false }))).toMatchObject({ spans: ['seconds:259200'], bounds: ['lt'] });
    expect(expectedTypedFacts('recurring', { kind: 'unknown', missing: 'x', reason: 'y' } as Fact<unknown>)).toBeNull();
  });

  it('negations: bound phrases are not negations; double negatives are counted', () => {
    expect(negationCount('in no more than 72 hours')).toBe(0);
    expect(negationCount('no automatic renewal')).toBe(1);
    expect(negationCount('this plan is not non-renewing')).toBe(2);
  });
});

describe('plain-language view: exact typed-fact equality (F30)', () => {
  it('positive control: matching quote → restatement shown; "automatically" only when the quote says so', () => {
    expect(recurringItem('then $119.88/year')?.paraphrase).toBe('Recurring charge: $119.88 every year.');
    expect(recurringItem('renews automatically at $119.88/year')?.paraphrase).toBe('Renews automatically at $119.88 every year.');
    expect(recurringItem('auto-renews at $119.88/year')?.paraphrase).toBe('Renews automatically at $119.88 every year.');
    // store-shaped: the trial length and date in other quotes do not block the price/period restatement
    const twoQuotes = withOption({
      recurring: { kind: 'observed', value: yearly(), refs: [{ evidenceId: 'ev_checkout', quote: 'then $119.88/year' }, { evidenceId: 'ev_checkout', quote: 'first charge on Thu 3 Dec 2026, 12:00 UTC' }] },
    });
    // the second quote's instant is the fact's own first charge (context), so it is tolerated
    expect(item(twoQuotes, 'option:annual.recurring')?.paraphrase).toBe('Recurring charge: $119.88 every year.');
  });

  it("quote '/month' with a fact whose period is a year → quote only", () => {
    const i = recurringItem('then $119.88/month');
    expect(i?.paraphrase).toBeNull();
    expect(i?.doubt).toContain('only the original text is shown');
    expect(i?.quotes.map((q) => q.quote)).toEqual(['then $119.88/month']);
    expect(typedFactMismatch('recurring', obs(yearly()), ['then $119.88/month'], 'Recurring charge: $119.88 every year.')).toBe('quote_extra_periods');
  });

  it("quote '$119.88 + tax' → quote only (the restatement would drop the tax)", () => {
    const i = recurringItem('$119.88 + tax per year');
    expect(i?.paraphrase).toBeNull();
    expect(typedFactMismatch('recurring', obs(yearly()), ['$119.88 + tax per year'], 'Recurring charge: $119.88 every year.')).toBe('quote_extra_qualifiers');
    const due = item(withOption({ dueNow: obs(usd(11988), 'Due today: $119.88 + tax') }), 'option:annual.dueNow');
    expect(due?.paraphrase).toBeNull();
  });

  it('a double negation → quote only', () => {
    const o = withOption({ recurring: { kind: 'not_applicable', refs: [{ evidenceId: 'ev_checkout', quote: 'this plan is not non-renewing' }] } });
    const i = item(o, 'option:annual.recurring');
    expect(i?.paraphrase).toBeNull();
    expect(i?.doubt).toContain('more than one negative');
  });

  it('a currency mismatch → quote only', () => {
    expect(recurringItem('then €119.88/year')?.paraphrase).toBeNull();
    expect(recurringItem('then EUR 119.88/year')?.paraphrase).toBeNull();
    // and the converse: a EUR fact restated from a "$" quote
    expect(recurringItem('then $119.88/year', yearly(11988, 'EUR'))?.paraphrase).toBeNull();
  });

  it('a count mismatch → quote only', () => {
    const series = { amount: usd(2999), count: 2, period: calendarDays(14), first: { kind: 'after_purchase' as const, offset: calendarDays(14) } };
    const ok = item(withOption({ fixedCharges: obs(series, '2 further boxes at $29.99 each, every 2 weeks') }), 'option:annual.fixedCharges');
    expect(ok?.paraphrase).toBe('2 more mandatory charges of $29.99, every 14 days.');
    const bad = item(withOption({ fixedCharges: obs(series, 'three further boxes at $29.99 each, every 2 weeks') }), 'option:annual.fixedCharges');
    expect(bad?.paraphrase).toBeNull();
    expect(item(withOption({ quantity: obs(3, 'two boxes') }), 'option:annual.quantity')?.paraphrase).toBeNull();
    expect(item(withOption({ quantity: obs(3, 'three boxes') }), 'option:annual.quantity')?.paraphrase).toBe('Includes 3 units.');
  });

  it('an amount mismatch or an extra amount in the quote → quote only', () => {
    expect(recurringItem('then $119.89/year')?.paraphrase).toBeNull();
    expect(recurringItem('then $119.88/year, or $12.99/month')?.paraphrase).toBeNull();
  });

  it('spans and bounds: business hours, "less than" vs "up to", and a paraphrase with "no more than"', () => {
    const proc = (quote: string, maxClosed = true) =>
      item(offer({ options: [option('annual')], cancellation: { ...offer({ options: [option('annual')] }).cancellation, processing: obs({ maxSec: '259200', maxClosed }, quote) } }), 'cancellation.processing');
    expect(proc('processed within 72 hours')?.paraphrase).toBe('A cancellation can take up to 72 h to process.');
    expect(proc('processed in no more than 72 hours')?.paraphrase).toBe('A cancellation can take up to 72 h to process.');
    expect(proc('processed within 72 business hours')?.paraphrase).toBeNull();
    expect(proc('processed within 3 days')?.paraphrase).toBeNull(); // calendar days are not seconds
    expect(proc('processed in less than 72 hours', false)?.paraphrase).toBeNull(); // template says "up to": not the same bound
    expect(proc('processed within 72 hours', false)?.paraphrase).toBeNull();
  });
});

// Review repros (independent review of 92c3599): every extra token in a cited quote is checked.
describe('fail closed on anything a quote says beyond the typed fact (review repros)', () => {
  const yearlyAbs = () => ({ amount: usd(11988), period: { unit: 'calendar_year' as const, n: 1 }, first: { kind: 'absolute' as const, at: '2026-12-03T12:00:00Z' } });
  const monthlyAbs = (minor = 999) => ({ amount: usd(minor), period: { unit: 'calendar_month' as const, n: 1 }, first: { kind: 'absolute' as const, at: '2026-12-03T12:00:00Z' } });
  const show = (over: Partial<OfferOption>, key: string) => item(withOption(over), `option:annual.${key}`)?.paraphrase ?? null;
  const withheld: [string, Partial<OfferOption>, string][] = [
    ['for the first 3 months', { recurring: obs(monthlyAbs(), '$9.99/month for the first 3 months') }, 'recurring'],
    ['for 2 years', { recurring: obs(yearlyAbs(), '$119.88/year for 2 years') }, 'recurring'],
    ['range $10-20', { recurring: obs(monthlyAbs(1000), '$10-20/month') }, 'recurring'],
    ['per user', { recurring: obs(monthlyAbs(1000), '$10 per user per month') }, 'recurring'],
    ['per seat', { recurring: obs(monthlyAbs(1000), '$10/seat/month') }, 'recurring'],
    ['A$', { recurring: obs(monthlyAbs(1000), 'A$10/month') }, 'recurring'],
    ['CA$', { recurring: obs(monthlyAbs(1000), 'CA$10.00 per month') }, 'recurring'],
    ['C$', { recurring: obs(monthlyAbs(1000), 'C$10.00 per month') }, 'recurring'],
    ['HK$', { recurring: obs(monthlyAbs(1000), 'HK$10.00 per month') }, 'recurring'],
    ['NZ$', { recurring: obs(monthlyAbs(1000), 'NZ$10.00 per month') }, 'recurring'],
    ['manual renewal', { recurring: obs(yearlyAbs(), 'You may renew manually at $119.88/year') }, 'recurring'],
    ['due now billed in 7 days', { dueNow: obs(usd(999), '$9.99 billed in 7 days') }, 'dueNow'],
    ['due now on day 2', { dueNow: obs(usd(999), '$9.99 charged on day 2') }, 'dueNow'],
    ['exit fee n/a with a condition', { exitFee: na('No fee for leaving early after 12 months') }, 'exitFee'],
    ['renewal n/a with another plan', { recurring: na("Doesn't renew unless you pick monthly billing at $9.99/month") }, 'recurring'],
    ['homoglyph negation', { recurring: obs(yearlyAbs(), 'Does nоt renew at $119.88/year') }, 'recurring'],
    ['negation in a second sentence', { recurring: obs(yearlyAbs(), '$119.88/year. Renewal is not automatic.') }, 'recurring'],
    ['billed annually for a monthly price', { recurring: obs(monthlyAbs(), '$9.99/month, billed annually') }, 'recurring'],
    ['starting at', { recurring: obs(monthlyAbs(), 'starting at $9.99/month') }, 'recurring'],
    ['from year two', { recurring: obs(monthlyAbs(), '$9.99/month from year two') }, 'recurring'],
    ['fullwidth', { recurring: obs(monthlyAbs(), '＄9.99/month') }, 'recurring'],
    ['first year only', { recurring: obs(yearlyAbs(), '$119.88/year, first year only') }, 'recurring'],
    ['after the trial ends', { recurring: obs(monthlyAbs(), '$9.99/month after the trial ends') }, 'recurring'],
    ['unless', { recurring: obs(monthlyAbs(), '$9.99/month unless you switch') }, 'recurring'],
    ['except', { dueNow: obs(usd(999), '$9.99 today except in some regions') }, 'dueNow'],
    ['only if', { exitFee: na('No fee for leaving early only if you cancel online') }, 'exitFee'],
    ['trial span not in the fact', { recurring: { kind: 'observed', value: yearlyAbs(), refs: [{ evidenceId: 'ev_checkout', quote: 'then $119.88/year' }, { evidenceId: 'ev_checkout', quote: '7-day free trial' }] } }, 'recurring'],
  ];
  for (const [name, over, key] of withheld) it(`${name} → quote only`, () => { expect(show(over, key)).toBeNull(); });

  it('tokens for the review cases', () => {
    expect(typedFactsOf('$10-20/month').unreadable).toContain('?range');
    expect(typedFactsOf('A$10/month').amounts[0]).toMatch(/^\?amount:foreign/);
    expect(typedFactsOf('US$10/month').amounts).toEqual(['USD:1000']);
    expect(typedFactsOf('$10 per user per month').conditions).toContain('?per:user');
    expect(typedFactsOf('$9.99/month for the first 3 months').conditions.length).toBeGreaterThan(0);
  });

  it('still restated: an exactly matching n/a or reading quote', () => {
    expect(show({ exitFee: na('There is no cancellation fee') }, 'exitFee')).toBe('No fee for leaving early.');
    expect(show({ recurring: obs(monthlyAbs(), 'then $9.99/month') }, 'recurring')).toBe('Recurring charge: $9.99 every month.');
  });
});

// Review round 2 (re-review of 92a2426): open-vocabulary words outside the field's neutral
// allowlist always mean quote only; reading kinds get per-value word sets.
describe('neutral-word allowlist (review round 2 repros)', () => {
  const yearlyAbs = () => ({ amount: usd(11988), period: { unit: 'calendar_year' as const, n: 1 }, first: { kind: 'absolute' as const, at: '2026-12-03T12:00:00Z' } });
  const monthlyAbs = () => ({ amount: usd(999), period: { unit: 'calendar_month' as const, n: 1 }, first: { kind: 'absolute' as const, at: '2026-12-03T12:00:00Z' } });
  const opt = (over: Partial<OfferOption>, key: string) => item(withOption(over), `option:annual.${key}`)?.paraphrase ?? null;
  const canc = (c: Partial<Offer['cancellation']>, key: string) => {
    const o = offer({ options: [option('annual')] });
    return item({ ...o, cancellation: { ...o.cancellation, ...c } }, `cancellation.${key}`)?.paraphrase ?? null;
  };
  const R = (q: string) => opt({ recurring: obs(/month/.test(q) ? monthlyAbs() : yearlyAbs(), q) }, 'recurring');

  for (const q of ['$119.88/year for a year', '$119.88/year, single payment', '$119.88/year, paid once', '$9.99/month intro price', '$9.99/month for new customers',
    '$9.99/month for a limited time', '$9.99/month for each user', '$9.99/month each seat', '$9.99/month launch offer', 'Turn on auto-renew to keep $119.88/year',
    'Auto-renew available: $119.88/year', '$119.88/year automatically, for one year', '$119.88/year — renews automatically twice', '$119.88/year, then free',
    '$119.88/year, then $5/year', 'then $119.88/year until cancelled', '$119.88/year billed in arrears', '$119.88/year, expires after the first term', '$119.88/year*',
    '$119.88/year (sale ends Friday)', '$119.88/year with code SAVE']) {
    it(`renewal "${q}" → quote only`, () => { expect(R(q)).toBeNull(); });
  }
  it('renewal: plain wording is still restated; "automatically" only from "renews automatically" / "auto-renews"', () => {
    expect(R('$119.88 yearly')).toBe('Recurring charge: $119.88 every year.');
    expect(R('then $119.88/year')).toBe('Recurring charge: $119.88 every year.');
    expect(R('Your plan renews automatically at $119.88/year')).toBe('Renews automatically at $119.88 every year.');
    expect(R('auto-renews at $119.88/year')).toBe('Renews automatically at $119.88 every year.');
  });

  it('readings: "or", "unless", "except" and other conditions → quote only', () => {
    for (const [q, v] of [['Cancellation is effective when you request it, except during the first month', 'request'], ['Cancelling takes effect when requested, except for annual plans', 'request'],
      ['Cancellation is effective when requested; annual plans need 30 days notice', 'request'], ['Cancellation counts when you request it, unless you are on the Annual plan', 'request'],
      ['Cancellation counts once processed, or when you request it', 'completion']] as const) {
      expect(canc({ effectiveOn: obs<'request' | 'completion'>(v, q) }, 'effectiveOn'), q).toBeNull();
    }
    expect(canc({ accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end', 'Access continues until the end of the billing period, except annual plans') }, 'accessEnd')).toBeNull();
    expect(canc({ accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('on_request', 'Access ends immediately unless you are a premium member') }, 'accessEnd')).toBeNull();
  });
  it('readings: the store wording (CANCEL/ACCESS w1, w2 and their paraphrases) is still restated', () => {
    const eff = (v: 'request' | 'completion', q: string) => canc({ effectiveOn: obs(v, q) }, 'effectiveOn');
    const acc = (q: string) => canc({ accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end', q) }, 'accessEnd');
    expect(eff('completion', 'Cancellation takes effect when processing is complete')).toBe('Cancelling only counts once the merchant has processed it.');
    expect(eff('completion', 'Your cancellation becomes effective once we finish processing it')).toBe('Cancelling only counts once the merchant has processed it.');
    expect(eff('request', 'Cancellation takes effect at the time we receive your request')).toBe('Cancelling counts when you request it.');
    expect(eff('request', 'Your cancellation becomes effective at the moment we receive your request')).toBe('Cancelling counts when you request it.');
    expect(acc('You keep access until the end of your trial or billing period')).not.toBeNull();
    expect(acc('Your access continues until your trial or current billing period ends')).not.toBeNull();
    // "or" is allowed only in the end-of-period access reading
    expect(eff('request', 'Cancellation takes effect at the time we receive your request or later')).toBeNull();
  });

  it('not-applicable with a scope and due-now with extra wording → quote only', () => {
    expect(opt({ recurring: na('Does not renew for members') }, 'recurring')).toBeNull();
    expect(opt({ exitFee: na('No fee for leaving early, for members') }, 'exitFee')).toBeNull();
    expect(opt({ extraFees: na('Shipping and tax included in mainland US') }, 'extraFees')).toBeNull();
    expect(opt({ extraFees: na('Free shipping over $50') }, 'extraFees')).toBeNull();
    for (const q of ['$9.99 today, then $9.99 next week', '$9.99 due today for a week', 'Pay $9.99 today per household', '$9.99 today for each box']) {
      expect(opt({ dueNow: obs(usd(999), q) }, 'dueNow'), q).toBeNull();
    }
    expect(opt({ dueNow: obs(usd(999), 'Due today: $9.99') }, 'dueNow')).toBe('Charged today: $9.99.');
    expect(opt({ extraFees: na('Prices include taxes and delivery.') }, 'extraFees')).toBe('Tax and delivery are included in the shown price.');
  });

  it("the option's own label words are neutral; other words are not", () => {
    expect(opt({ recurring: obs(yearlyAbs(), 'annual plan: $119.88/year') }, 'recurring')).toBe('Recurring charge: $119.88 every year.'); // option label "annual"
    expect(opt({ recurring: obs(yearlyAbs(), 'premium plan: $119.88/year') }, 'recurring')).toBeNull();
  });
});

// Review round 3 (of a10ca90): option labels, n/a templates, due-now wording, self-contradiction.
describe('round 3: labels, n/a templates, due now, self-contradiction', () => {
  const yearlyAbs = () => ({ amount: usd(11988), period: { unit: 'calendar_year' as const, n: 1 }, first: { kind: 'absolute' as const, at: '2026-12-03T12:00:00Z' } });
  const labelled = (label: string, over: Partial<OfferOption>, key: string) =>
    item(offer({ options: [option('annual', { label, ...over })] }), `option:annual.${key}`)?.paraphrase ?? null;

  it('an option label with any non-plan-name word gives no exemption', () => {
    expect(labelled('Annual unless upgraded', { recurring: obs(yearlyAbs(), 'then $119.88/year unless upgraded') }, 'recurring')).toBeNull();
    expect(labelled('Annual (members only)', { recurring: obs(yearlyAbs(), 'then $119.88/year, members only') }, 'recurring')).toBeNull();
    expect(labelled('Pay once', { recurring: obs(yearlyAbs(), 'then $119.88/year, pay once') }, 'recurring')).toBeNull();
    expect(labelled('Annual, cancel anytime', { recurring: obs(yearlyAbs(), 'then $119.88/year, cancel anytime') }, 'recurring')).toBeNull();
    expect(labelled('Gift - billed later', { dueNow: obs(usd(999), '$9.99 billed later') }, 'dueNow')).toBeNull();
    expect(labelled('First box', { dueNow: obs(usd(999), '$9.99 first box') }, 'dueNow')).toBeNull();
    // plan-name-only labels still exempt their own words
    expect(labelled('Premium Annual', { recurring: obs(yearlyAbs(), 'Premium Annual plan: $119.88/year') }, 'recurring')).toBe('Recurring charge: $119.88 every year.');
  });

  it('n/a extra fees: the sentence names only what the quote names', () => {
    const fees = (q: string) => labelled('Annual', { extraFees: na(q) }, 'extraFees');
    expect(fees('Price includes tax')).toBe('Tax is included in the shown price.');
    expect(fees('Tax included')).toBe('Tax is included in the shown price.');
    expect(fees('Prices include delivery')).toBe('Delivery is included in the shown price.');
    expect(fees('All prices include tax and fees')).toBe('Tax and fees are included in the shown price.');
    expect(fees('Prices include taxes and delivery.')).toBe('Tax and delivery are included in the shown price.'); // store wording
    expect(fees('Prices include shipping')).toBe('Shipping is included in the shown price.');
    for (const q of ['Price includes tax', 'Prices include delivery', 'Prices include taxes and delivery.']) expect(fees(q)).not.toContain('other fees');
  });

  it('n/a renewal keeps "automatic"', () => {
    const ren = (q: string) => labelled('Annual', { recurring: na(q) }, 'recurring');
    expect(ren('No automatic renewal')).toBe('Does not renew automatically.');
    expect(ren('Renewal is not automatic')).toBe('Does not renew automatically.');
    expect(ren('Does not renew')).toBe('Does not renew.');
  });

  it('due now: "Charged today" only when the quote says today/now', () => {
    expect(labelled('Annual', { dueNow: obs(usd(999), 'Due today: $9.99') }, 'dueNow')).toBe('Charged today: $9.99.');
    expect(labelled('Annual', { dueNow: obs(usd(999), 'Pay now: $9.99') }, 'dueNow')).toBe('Charged today: $9.99.');
    expect(labelled('Annual', { dueNow: obs(usd(999), '$9.99') }, 'dueNow')).toBe('Due at purchase: $9.99.');
    expect(labelled('Annual', { dueNow: obs(usd(999), '$9.99 due at checkout') }, 'dueNow')).toBe('Due at purchase: $9.99.');
  });

  it('self-contradiction → quote only', () => {
    expect(labelled('Annual', { recurring: na('No renewal: this plan renews') }, 'recurring')).toBeNull();
    expect(labelled('Annual', { recurring: { kind: 'not_applicable', refs: [{ evidenceId: 'ev_checkout', quote: 'No automatic renewal' }, { evidenceId: 'ev_checkout', quote: 'the plan renews' }] } }, 'recurring')).toBeNull();
    expect(selfContradicts(['No renewal: this plan renews'])).toBe(true);
    expect(selfContradicts(['This plan does not renew; no renewal charges'])).toBe(false);
  });
});

// Review round 4 (of 022f46c): items are named only from a sentence that says they are included.
describe('round 4: include-sentences, delivery fee, audience labels, nearest-stem negation', () => {
  const yearlyAbs = () => ({ amount: usd(11988), period: { unit: 'calendar_year' as const, n: 1 }, first: { kind: 'absolute' as const, at: '2026-12-03T12:00:00Z' } });
  const fees = (q: string) => item(offer({ options: [option('annual', { label: 'Annual', extraFees: na(q) })] }), 'option:annual.extraFees')?.paraphrase ?? null;
  it('no include-sentence, or an item only outside it → quote only', () => {
    expect(fees('Tax and fee')).toBeNull();
    expect(fees('Prices include tax. Delivery fees')).toBeNull();
  });
  it('"delivery fee" / "shipping fee" is that item, not generic fees', () => {
    expect(fees('Price includes the delivery fee')).toBe('Delivery is included in the shown price.');
    expect(fees('Price includes the shipping fee')).toBe('Shipping is included in the shown price.');
    expect(fees('Prices include tax and fees')).toBe('Tax and fees are included in the shown price.');
  });
  it('a negation, "plus" or "extra" in an include-sentence → quote only', () => {
    for (const q of ['Prices include tax, not delivery', 'Prices include tax excluding delivery', 'Prices include tax except shipping', 'Prices include tax plus delivery', 'Prices include tax, delivery extra', 'Prices don\'t include tax']) {
      expect(fees(q), q).toBeNull();
    }
  });
  it('audience words in a label are not plan names', () => {
    for (const label of ['Family', 'Individual', 'Family Annual', 'Individual plan']) {
      const p = item(offer({ options: [option('annual', { label, recurring: obs(yearlyAbs(), `${label}: then $119.88/year`) })] }), 'option:annual.recurring')?.paraphrase ?? null;
      expect(p, label).toBeNull();
    }
  });
  it('a negation applies only to the nearest following form', () => {
    expect(selfContradicts(['There is no renewal, renews the plan'])).toBe(true);
    expect(item(offer({ options: [option('annual', { label: 'Annual', recurring: na('There is no renewal, renews the plan') })] }), 'option:annual.recurring')?.paraphrase ?? null).toBeNull();
    expect(selfContradicts(['Does not renew'])).toBe(false);
  });
});
