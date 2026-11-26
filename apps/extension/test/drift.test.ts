/**
 * F16/F34 narrow: driftView over REAL @sd/records driftCheck with REAL receipts (records test
 * fixtures run the real engine). The "page now" side is a synthetic compiled offer / claim set.
 */
import { describe, expect, it } from 'vitest';
import { calendarMonths, money, type Offer, type OfferOption } from '@sd/domain';
import type { ClaimSet } from '@sd/extract';
import { driftView, savedRenewalAt, usdFromAmountText } from '../src/panel/drift.js';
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
  receipt, offer: pageNow(), claims: null, merchantKey: 'fictional-streams', checkedAt: CHECKED, demoStore: false, ...o,
});

describe('driftView (F16/F34 narrow)', () => {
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
});
