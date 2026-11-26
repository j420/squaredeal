/**
 * F30 typed-fact equality: a restatement is shown only when the amounts (minor units + currency),
 * periods, spans, counts, fractions, instants, bounds and qualifiers it states EXACTLY equal the
 * typed fact, and the quoted text states the same values. Otherwise only the quote is shown.
 * Synthetic, fictional fixtures only (test-only); no model, no runtime answer key.
 */
import { describe, expect, it } from 'vitest';
import { calendarDays, money, type Fact, type Offer, type OfferOption } from '@sd/domain';
import { expectedTypedFacts, negationCount, plainLanguageView, typedFactMismatch, typedFactsOf } from '../src/index.js';
import { obs, offer, option, usd } from '../../engine/test/fixtures.js';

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
  it('positive control: matching quote → restatement shown', () => {
    expect(recurringItem('then $119.88/year')?.paraphrase).toBe('Renews automatically at $119.88 every year.');
    // store-shaped: the trial length and date in other quotes do not block the price/period restatement
    const twoQuotes = withOption({
      recurring: { kind: 'observed', value: yearly(), refs: [{ evidenceId: 'ev_checkout', quote: 'then $119.88/year' }, { evidenceId: 'ev_checkout', quote: 'Your free 7-day trial ends on Thu 3 Dec 2026, 12:00 UTC' }] },
    });
    expect(item(twoQuotes, 'option:annual.recurring')?.paraphrase).toBe('Renews automatically at $119.88 every year.');
  });

  it("quote '/month' with a fact whose period is a year → quote only", () => {
    const i = recurringItem('then $119.88/month');
    expect(i?.paraphrase).toBeNull();
    expect(i?.doubt).toContain('don’t exactly match');
    expect(i?.quotes.map((q) => q.quote)).toEqual(['then $119.88/month']);
    expect(typedFactMismatch('recurring', obs(yearly()), ['then $119.88/month'], 'Renews automatically at $119.88 every year.')).toBe('quote_periods');
  });

  it("quote '$119.88 + tax' → quote only (the restatement would drop the tax)", () => {
    const i = recurringItem('$119.88 + tax per year');
    expect(i?.paraphrase).toBeNull();
    expect(typedFactMismatch('recurring', obs(yearly()), ['$119.88 + tax per year'], 'Renews automatically at $119.88 every year.')).toBe('quote_qualifiers');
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
