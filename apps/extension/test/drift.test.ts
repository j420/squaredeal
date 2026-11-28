/**
 * F16/F34 narrow: driftView over REAL @sd/records driftCheck with REAL receipts (records test
 * fixtures run the real engine). The "page now" side is a synthetic compiled offer / claim set.
 */
import { describe, expect, it } from 'vitest';
import { calendarMonths, money, type Offer, type OfferOption } from '@sd/domain';
import type { ClaimSet } from '@sd/extract';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { amountMentions, clausePeriod, driftView, savedRenewalAt, usdFromAmountText } from '../src/panel/drift.js';
import { PURCHASE, introOption, offerOf, receiptFor } from '../../../packages/records/test/fixtures.js';

const receipt = receiptFor('intro'); // Fictional Streams: $9.99 now + 2×$9.99 monthly, then $14.99/month from +3 months
const CHECKED = '2026-11-27T00:00:00Z';

function pageNow(over: Partial<OfferOption> = {}, offerOver: Partial<Offer> = {}): Offer {
  const o = offerOf({ ...introOption(), ...over }, 'plus_monthly');
  return { ...o, ...offerOver };
}
function claimsWith(amounts: string[], periods: ('month' | 'year' | 'one_time')[] = ['month'], optionKey = 'plus_monthly'): ClaimSet {
  const cite = (q: string) => ({ evidenceId: 'ev_now', quote: q });
  return {
    kind: 'claims', addOns: [],
    cancellation: { effectiveOn: [], processingMaxHours: [], accessEnd: [], deadline: [] },
    options: [{
      optionKey, label: 'Plus monthly', labelCite: cite('Plus monthly'), dueNow: [], trialDays: [], fixedChargeCount: [], fixedChargeAmount: [], quantity: [], extraFeesIncluded: [],
      recurringAmount: amounts.map((a) => ({ value: a, cite: cite(`then $${a}/month`), source: 'rules' as const })),
      recurringPeriod: periods.map((p) => ({ value: p, cite: cite(`per ${p}`), source: 'rules' as const })),
    }],
  };
}
const input = (o: Partial<Parameters<typeof driftView>[0]> = {}) => ({
  receipt, capture: null, offer: pageNow(), claims: null, merchantKey: 'fictional-streams', checkedAt: CHECKED, demoStore: false, ...o,
});

describe('driftView (F16/F34 narrow)', () => {
  it('F16: an unmatched region remains unresolved, even with a different amount on the page', () => {
    const us = receiptFor('intro', { region: 'US' });
    const scoped = (region?: string): Offer => { const o = pageNow(); return { ...o, scope: { ...o.scope, ...(region ? { region } : {}) } }; };
    const claims = claimsWith(['17.99']);
    expect(driftView(input({ receipt: us, offer: scoped('US'), claims })).verdict).toBe('price_change_detected');
    const other = driftView(input({ receipt: us, offer: scoped('GB'), claims }));
    expect(other.verdict).toBe('unresolved');
    expect(other.details).toEqual(['Reason: the price on this page is for a different region from the saved record.']);
    const none = driftView(input({ receipt: us, offer: scoped(), claims }));
    expect(none.verdict).toBe('unresolved');
    expect(none.details[0]).toMatch(/does not say which region/);
    const unsaved = driftView(input({ offer: scoped('GB'), claims }));
    expect(unsaved.verdict).toBe('unresolved');
    expect(unsaved.details[0]).toMatch(/saved record does not say which region/);
  });
  it('compares at the first renewal time of the saved terms (modeled, labelled)', () => {
    expect(savedRenewalAt(receipt)).toBe('2027-02-26T10:00:00Z');
    const v = driftView(input());
    expect(v.comparedAt).toBe('2027-02-26T10:00:00Z');
    expect(v.comparedAtNote).toContain('a modeled date, not a reading of any clock');
    expect(v.demoClockNote).toBeNull();
  });
  it('the disclosed scheduled increase ($9.99 → $14.99) is consistent, not a change', () => {
    const v = driftView(input());
    expect(v.verdict).toBe('disclosed_scheduled_change');
    expect(v.headline).toMatch(/^Consistent with your saved terms/);
    expect(v.saved).toEqual({ words: '$14.99 every month', quote: '$9.99/month for your first 3 months, then $14.99/month' });
  });
  it('same plan, different stated price → price change detected, with both quotes', () => {
    const v = driftView(input({ claims: claimsWith(['17.99']) }));
    expect(v.verdict).toBe('price_change_detected');
    expect(v.saved?.quote).toBe('$9.99/month for your first 3 months, then $14.99/month');
    expect(v.now).toEqual([{ words: '$17.99 every month', quote: 'then $17.99/month' }]);
    expect(v.headline).not.toMatch(/fraud|overcharg|illegal|scam/i);
  });
  it('a page that now states two prices for the plan: the differing one is reported and so is the disagreement', () => {
    const v = driftView(input({ claims: claimsWith(['14.99', '17.99']) }));
    expect(v.verdict).toBe('price_change_detected');
    expect(v.now.map((n) => n.words)).toEqual(['$17.99 every month']);
    expect(v.details[0]).toMatch(/more than one price for this plan \(\$14\.99, \$17\.99\)/);
  });
  it('unknown applicability stays unresolved: other plan, other site, unknown period, other currency, no price', () => {
    const plan = driftView(input({ offer: pageNow({ id: 'family', label: 'Family monthly' }) }));
    expect([plan.verdict, plan.details]).toEqual(['unresolved', ['Reason: the saved plan could not be found on this page.']]);
    expect(driftView(input({ merchantKey: 'other.example.test' })).details).toEqual(['Reason: this page is on a different site from the saved record.']);
    expect(driftView(input({ claims: claimsWith(['14.99'], ['one_time']) })).details).toEqual(['Reason: the page does not say how often this price is charged.']);
    expect(driftView(input({ claims: claimsWith(['14.99'], ['year']) })).details).toEqual(['Reason: the page charges over a different period than the saved terms.']);
    expect(driftView(input({ offer: pageNow({}, { unsupported: ['currency_not_usd'] }) })).verdict).toBe('unresolved');
    expect(driftView(input({ claims: claimsWith([]) })).details).toEqual(['Reason: the page does not state a price for this plan that Square Deal can read.']);
  });
  it('a renamed option id is matched only by the exact saved plan label', () => {
    const relabelled = pageNow({ id: 'opt_new_id' });
    expect(driftView(input({ offer: relabelled })).verdict).toBe('disclosed_scheduled_change');
    const ambiguous = { ...relabelled, options: [relabelled.options[0] as OfferOption, { ...(relabelled.options[0] as OfferOption), id: 'opt_twin' }] };
    expect(driftView(input({ offer: ambiguous })).verdict).toBe('unresolved');
  });
  it('the synthetic demo clock is labelled on the demo store', () => {
    expect(driftView(input({ demoStore: true })).demoClockNote).toMatch(/synthetic demo clock/);
  });
  it('saved terms without a determinate renewal: compared at the re-check time (labelled), and the price in effect then', () => {
    const weak = { ...receipt, terms: { ...receipt.terms, recurring: { kind: 'unknown' as const, missing: 'renewal', reason: 'not stated' } } };
    const v = driftView(input({ receipt: weak, claims: claimsWith(['14.99']) }));
    expect(v.comparedAt).toBe(CHECKED);
    expect(v.comparedAtNote).toBe('That is when you re-checked the page.');
    expect(v.verdict).toBe('unresolved');
  });
  it('amount text parsing is exact (two decimals, integer minor units)', () => {
    expect(usdFromAmountText('119.88')).toEqual(money('USD', 11988n));
    expect(usdFromAmountText('0.10')).toEqual(money('USD', 10n));
    expect(usdFromAmountText('1.5')).toBeNull();
    expect(usdFromAmountText('1,000.00')).toBeNull();
    expect(PURCHASE).toBe('2026-11-26T10:00:00Z');
    expect(calendarMonths(1)).toEqual({ unit: 'calendar_month', n: 1 });
  });

  // Review #3: every amount the re-captured page states for the plan is checked, not only the extracted price.
  const cap = (texts: { text: string; controlId?: string }[], controls: CaptureResult['controls'] = []): CaptureResult => CaptureResultSchema.parse({
    type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://fictional-streams/checkout', revision: `sha256:${'9'.repeat(64)}`,
    capturedAt: CHECKED, language: 'en', title: 'x', controls, coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
    snippets: [{ evidenceId: 'ev_label', role: 'control_label', text: 'Plus monthly', visibility: 'visible', order: 0, ...(controls.length ? { controlId: 'ctl_plus' } : {}) },
      ...texts.map((t, i) => ({ evidenceId: `ev_t${i}`, role: 'terms', text: t.text, visibility: 'visible', order: i + 1, ...(t.controlId ? { controlId: t.controlId } : {}) }))],
  });
  it('a raised renewal amount only in a terms paragraph naming the plan → price change detected (never consistent)', () => {
    const c = cap([{ text: 'Unless you cancel, your Plus monthly plan renews: you will be charged $17.99 every month after the intro.' }]);
    const v = driftView(input({ capture: c }));
    expect(v.verdict).toBe('price_change_detected');
    expect(v.now).toEqual([{ words: '$17.99', quote: 'Unless you cancel, your Plus monthly plan renews: you will be charged $17.99 every month after the intro.' }]);
  });
  it('an unknown amount not tied to any plan → unresolved; a foreign-currency amount → unresolved; saved amounts are fine', () => {
    const two = { ...pageNow(), options: [pageNow().options[0] as OfferOption, { ...(pageNow().options[0] as OfferOption), id: 'family', label: 'Family monthly' }] };
    expect(driftView(input({ offer: two, capture: cap([{ text: 'Renews at $21.00 per month.' }]) })).details).toContain('Reason: the page states an amount that Square Deal can’t tie to this plan alone (no plan named, or another plan named in the same sentence).');
    expect(driftView(input({ capture: cap([{ text: 'Plus monthly: CA$19.99 per month.' }]) })).verdict).toBe('unresolved');
    expect(driftView(input({ capture: cap([{ text: 'Plus monthly: $9.99 now, then $14.99 per month.' }]) })).verdict).toBe('disclosed_scheduled_change');
  });
  it('re-review R2: only another plan\'s own card is skipped; a clause naming another plan makes its amounts unresolved', () => {
    const two = { ...pageNow(), options: [pageNow().options[0] as OfferOption, { ...(pageNow().options[0] as OfferOption), id: 'family', label: 'Family monthly' }] };
    const c = cap([{ text: '$29.99 per month', controlId: 'ctl_family' }, { text: 'Family monthly is $29.99 per month; Plus monthly stays $14.99 per month.' }]);
    const tag = (m: ReturnType<typeof amountMentions>[number]): string => ('amount' in m ? `${m.amount.minor}:${m.attribution}` : 'foreign' in m ? `fx:${m.foreign}` : `unparsed:${m.unparsed}`);
    expect(amountMentions(c, two, 'plus_monthly').map(tag)).toEqual(['2999:other_plan', '1499:this_plan']);
    expect(driftView(input({ offer: two, capture: c })).verdict).toBe('unresolved');
  });
  // The reviewer's N1–N4 shapes plus the amount formats: none may say consistent.
  const two = () => ({ ...pageNow(), options: [pageNow().options[0] as OfferOption, { ...(pageNow().options[0] as OfferOption), id: 'family', label: 'Family monthly' }] });
  const N: [string, string, string][] = [
    ['N1 "(unlike Family monthly)"', 'Your Plus monthly plan (unlike Family monthly) renews: you will be charged $17.99 every month.', 'unresolved'],
    ['N2 US$', 'Your Plus monthly plan renews: you will be charged US$17.99 every month.', 'price_change_detected'],
    ['N3 USD 17.99', 'Your Plus monthly plan renews: you will be charged USD 17.99 every month.', 'price_change_detected'],
    ['N3b 17.99 USD', 'Your Plus monthly plan renews: you will be charged 17.99 USD every month.', 'price_change_detected'],
    ['N4 quoted other plan', 'Unlike the “Family monthly” price, your plan renews at $17.99 per month.', 'unresolved'],
    ['decimal comma', 'Your Plus monthly plan renews: you will be charged $17,99 every month.', 'unresolved'],
    ['fullwidth dollar', 'Your Plus monthly plan renews: you will be charged ＄17.99 every month.', 'price_change_detected'],
    ['both plans named', 'Family monthly and Plus monthly plans renew at $14.99.', 'unresolved'],
  ];
  it.each(N)('%s → %s', (_n, text, verdict) => {
    const v = driftView(input({ offer: two(), capture: cap([{ text }]) }));
    expect(v.verdict).toBe(verdict);
    expect(v.verdict).not.toBe('disclosed_scheduled_change');
    expect(v.verdict).not.toBe('unchanged');
  });
  // Re-review round 3: B2 billing period of a mention; B3 amounts in words / bare integers.
  const B: [string, string, string][] = [
    ['P1 renewal amount now "every year" → "every month"', 'Your Plus monthly plan renews: you will be charged $14.99 every week after the intro.', 'price_change_detected'],
    ['P2 renewal amount with no period', 'Your Plus monthly plan renews: you will be charged $14.99 after the intro.', 'unresolved'],
    ['P3 renewal amount with two periods', 'Your Plus monthly plan renews at $14.99 per month (billed yearly).', 'unresolved'],
    ['W1 amount in words', 'Your Plus monthly plan renews: you will be charged fourteen dollars and ninety-nine cents every month.', 'unresolved'],
    ['W2 integer "17 dollars"', 'Your Plus monthly plan renews: you will be charged 17 dollars every month.', 'unresolved'],
    ['W3 "charged 17"', 'Your Plus monthly plan renews and you will be charged 17 every month.', 'unresolved'],
  ];
  it.each(B)('%s → %s (never consistent)', (_n, text, verdict) => {
    const v = driftView(input({ capture: cap([{ text }]) }));
    expect(v.verdict).toBe(verdict);
  });
  it('B2: the period-change headline names the period, both quotes are kept', () => {
    const v = driftView(input({ capture: cap([{ text: 'Your Plus monthly plan renews: you will be charged $14.99 every week after the intro.' }]) }));
    expect(v.headline).toBe('Change detected: the page now shows a different billing period for this plan than the terms you saved.');
    expect(v.now[0]).toMatchObject({ words: '$14.99 every week' });
    expect(v.saved?.quote).toBe('$9.99/month for your first 3 months, then $14.99/month');
  });
  it('controls: the saved renewal amount with the saved period stays consistent; durations are not amounts', () => {
    expect(driftView(input({ capture: cap([{ text: 'Your Plus monthly plan renews at $14.99 per month. Requests are processed within 72 hours.' }]) })).verdict).toBe('disclosed_scheduled_change');
  });
  // Round-4 D1: billing period is an allowlist; multipliers and other cadence tokens are never read as the saved period.
  const NEVER: string[] = [
    'bi-annually', 'semi-annually', 'biannually', 'biannual', 'twice a year', '2x a year', 'two times per year', 'every 6 months',
    'every other year', 'bimonthly', 'semimonthly', 'fortnightly', 'quarterly', '12-monthly', 'semi annually', 'twice per month',
  ];
  it.each(NEVER)('"%s" next to the saved renewal amount is never consistent', (cadence) => {
    const v = driftView(input({ capture: cap([{ text: `Your Plus monthly plan renews: you will be charged $14.99 ${cadence} after the intro.` }]) }));
    expect(['unresolved', 'price_change_detected']).toContain(v.verdict);
  });
  it.each(['per month', 'every month', 'each month', 'a month', 'monthly', '/month', '/mo', '／mo'])('"%s" is read as the saved monthly period (consistent)', (cadence) => {
    const v = driftView(input({ capture: cap([{ text: `Your Plus monthly plan renews: you will be charged $14.99 ${cadence} after the intro.` }]) }));
    expect(v.verdict).toBe('disclosed_scheduled_change');
  });
  it('clausePeriod: yearly forms (per annum, annually, every year) are "year"; multipliers are "mixed"', () => {
    for (const t of ['$119.88 per annum', '$119.88, billed annually', 'charged $119.88 and every year after that', '$119.88/yr']) expect(clausePeriod(t), t).toBe('year');
    for (const t of ['$119.88 twice a year', '$119.88 bi-annually', '$119.88 semi-annually', '$119.88 every other year', '$119.88 2x a year']) expect(clausePeriod(t), t).toBe('mixed');
    expect(clausePeriod('7-day free trial, then $119.88/year')).toBe('year');
    expect(clausePeriod('$0.00 today')).toBeNull();
  });
  // Round-5 hardening: split / multiplied charges are never read as the saved period.
  it.each([
    '$119.88 per year, charged each season', '$119.88 annually in January and July', '$119.88 per year ×2', '$119.88 per year per seat',
    '$119.88 charged per term', '$119.88 per semester', '$119.88 x2', '$119.88 in two payments', '$119.88 in four instalments', '$119.88 payable in 12 instalments',
  ])('clausePeriod("%s") is mixed (never consistent)', (t) => {
    expect(clausePeriod(t)).toBe('mixed');
  });
  it.each([
    ['$119.88 for a year', 'year'], ['$119.88 once a year', 'year'], ['7-day free trial, then $119.88/year', 'year'], ['$119.88 per annum', 'year'],
    ['$119.88\u00A0per\u00A0year', 'year'], ['$119.88 per\u200Byear', 'year'], ['$119.88 every\u200D year', 'year'],
  ])('clausePeriod("%s") stays %s', (t, u) => {
    expect(clausePeriod(t)).toBe(u);
  });
  it('a split charge next to the saved renewal amount is never consistent in the drift view', () => {
    const v = driftView(input({ capture: cap([{ text: 'Your Plus monthly plan renews: you will be charged $14.99 per month, in two payments.' }]) }));
    expect(v.verdict).toBe('unresolved');
  });
});

