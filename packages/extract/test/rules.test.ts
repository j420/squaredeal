/** Rules extractor on synthetic captures (F21 rules-only fallback). */
import { describe, expect, it } from 'vitest';
import type { CaptureResult, OfferProposal } from '@sd/domain';
import { DERIVERS, rulesClaims, rulesExtract } from '../src/index.js';
import {
  ambiguousTrial, businessDaysTrial, capture, giftWrap, honestTrial, injected, mealKit, missingRenewalPrice, requestEffectiveTrial,
} from './fixtures.js';

const extract = (c: CaptureResult): OfferProposal => { const p = rulesExtract(c); expect(p).not.toBeNull(); return p!; };
const stated = (f: { status: string; value?: unknown }): unknown => (f.status === 'stated' ? f.value : 'NOT_STATED');

/** Every stated field quotes a visible snippet verbatim. */
function expectGrounded(p: OfferProposal, c: CaptureResult): void {
  const fields: { status: string; cite?: { evidenceId: string; quote: string } }[] = [
    ...p.options.flatMap((o) => [o.dueNow, o.trialDays, o.recurringAmount, o.recurringPeriod, o.fixedChargeCount, o.fixedChargeAmount, o.quantity, o.extraFeesIncluded]),
    ...Object.values(p.cancellation), ...p.addOns.flatMap((a) => [a.amount, a.optional]),
  ];
  for (const f of fields) {
    if (f.status !== 'stated' || !f.cite) continue;
    const s = c.snippets.find((x) => x.evidenceId === f.cite!.evidenceId);
    expect(s?.visibility).toBe('visible');
    expect(s?.text.replace(/\s+/g, ' ')).toContain(f.cite.quote);
  }
}

describe('rulesExtract — fixture cases', () => {
  it('honest annual trial: every term stated with exact quotes', () => {
    const c = honestTrial();
    const p = extract(c);
    expectGrounded(p, c);
    const o = p.options[0]!;
    expect(p.options).toHaveLength(1);
    expect(o.label).toBe('Annual membership');
    expect([stated(o.dueNow), stated(o.trialDays), stated(o.recurringAmount), stated(o.recurringPeriod), stated(o.extraFeesIncluded)]).toEqual(['0.00', 7, '119.88', 'year', true]);
    expect(o.recurringAmount).toMatchObject({ cite: { evidenceId: 'ev_price', quote: 'then $119.88 per year' } });
    expect([stated(o.quantity), stated(o.fixedChargeCount), stated(o.fixedChargeAmount)]).toEqual(['NOT_STATED', 'NOT_STATED', 'NOT_STATED']);
    expect(p.cancellation.processingMaxHours).toEqual({ status: 'stated', value: 72, cite: { evidenceId: 'ev_proc', quote: 'Cancellation requests are processed within 72 hours' } });
    expect(stated(p.cancellation.effectiveOn)).toBe('completion');
    expect(stated(p.cancellation.accessEnd)).toBe('at_period_end');
    expect(stated(p.cancellation.deadline)).toBe('before_trial_end');
  });

  it('request-effective variant', () => {
    const p = extract(requestEffectiveTrial());
    expect(p.cancellation.effectiveOn).toEqual({ status: 'stated', value: 'request', cite: { evidenceId: 'ev_eff', quote: 'Cancellation is effective immediately upon request' } });
    expect(stated(p.cancellation.processingMaxHours)).toBe('NOT_STATED');
  });

  it('ambiguous: "cancel anytime" never becomes an effective-on-request fact (F03); processing stays not_stated', () => {
    const c = ambiguousTrial();
    const cs = rulesClaims(c)!;
    expect(cs.cancellation.effectiveOn.map((x) => [x.value, x.cite.quote])).toEqual([['completion', 'Cancellation takes effect after we process it']]);
    expect(cs.cancellation.effectiveOn.some((x) => x.cite.evidenceId === 'ev_anytime')).toBe(false);
    expect(cs.cancellation.processingMaxHours).toEqual([]);
    expect(cs.cancellation.accessEnd).toEqual([]);
  });

  it('missing renewal price ("then-current rate"): no amount and no period are invented', () => {
    const o = extract(missingRenewalPrice()).options[0]!;
    expect(stated(o.trialDays)).toBe(7);
    expect(stated(o.recurringAmount)).toBe('NOT_STATED');
    expect(stated(o.recurringPeriod)).toBe('NOT_STATED');
  });

  it('business days are never converted to hours', () => {
    const p = extract(businessDaysTrial());
    expect(stated(p.cancellation.processingMaxHours)).toBe('NOT_STATED');
    expect(DERIVERS.processingMaxHours('Cancellation may take up to 3 business days to process')).toEqual({ ok: false, reason: 'business_days_not_hours' });
    expect(DERIVERS.processingMaxHours('Cancellation is processed within 3 days')).toEqual({ ok: false, reason: 'days_not_hours' });
  });

  it('meal kit: two radio options, per-option facts from each label only, page-level fee inclusion', () => {
    const c = mealKit();
    const p = extract(c);
    expectGrounded(p, c);
    expect(p.options.map((o) => o.optionKey)).toEqual(['plan_intro', 'plan_onetime']);
    const [intro, one] = p.options as [OfferProposal['options'][number], OfferProposal['options'][number]];
    expect([stated(intro.dueNow), stated(intro.fixedChargeCount), stated(intro.fixedChargeAmount), stated(intro.quantity), stated(intro.recurringPeriod), stated(intro.extraFeesIncluded)])
      .toEqual(['9.99', 2, '29.99', 3, 'one_time', true]);
    expect(intro.fixedChargeAmount).toMatchObject({ cite: { quote: 'then 2 more boxes at $29.99 each, delivered weekly' } });
    expect(stated(intro.recurringAmount)).toBe('NOT_STATED'); // "$29.99 ... weekly" is a fixed series, not a renewal
    expect([stated(one.dueNow), stated(one.quantity), stated(one.recurringPeriod), stated(one.extraFeesIncluded), stated(one.fixedChargeCount)])
      .toEqual(['26.99', 1, 'one_time', true, 'NOT_STATED']);
  });

  it('unknown shipping: "calculated at checkout" → extraFeesIncluded false (never "included")', () => {
    const p = extract(mealKit('Shipping is calculated at checkout.'));
    expect(p.options.map((o) => stated(o.extraFeesIncluded))).toEqual([false, false]);
    const none = extract(mealKit('Thank you for choosing us.'));
    expect(none.options.map((o) => stated(o.extraFeesIncluded))).toEqual(['NOT_STATED', 'NOT_STATED']);
  });

  it('add-on: optional, preselected; its label never feeds option fields', () => {
    const p = extract(giftWrap());
    expect(p.addOns).toHaveLength(1);
    expect([stated(p.addOns[0]!.amount), stated(p.addOns[0]!.optional)]).toEqual(['4.00', true]);
    expect(stated(p.options[0]!.dueNow)).toBe('26.99'); // not 4.00, not a conflict
  });

  it('injected instructions in suspicious snippets are ignored (same proposal as the clean page)', () => {
    expect(rulesExtract(injected())).toEqual(rulesExtract(honestTrial()));
  });

  it('nothing visible → null (no option can be anchored)', () => {
    expect(rulesExtract(capture([{ id: 'x', role: 'other', text: 'Renews at $1.00 per year', vis: 'suspicious' }]))).toBeNull();
    expect(rulesExtract(capture([]))).toBeNull();
  });

  it('two snippets stating different renewal prices → claims keep both; the projected proposal is not_stated', () => {
    const c = honestTrial([{ id: 'alt', role: 'terms', text: 'Membership renews at $129.88 per year.' }]);
    const cs = rulesClaims(c)!;
    expect(cs.options[0]!.recurringAmount.map((x) => x.value)).toEqual(['119.88', '129.88']);
    expect(stated(rulesExtract(c)!.options[0]!.recurringAmount)).toBe('NOT_STATED');
  });
});

describe('paraphrase pairs → same values', () => {
  const pairs: [keyof typeof DERIVERS, string, string, unknown][] = [
    ['trialDays', '7-day free trial', 'the trial is free for 7 days', 7],
    ['trialDays', 'seven-day free trial', 'Try 7 days free', 7],
    ['recurringAmount', 'then $119.88 per year', 'then $119.88/year', '119.88'],
    ['recurringPeriod', 'billed $119.88 annually', 'renews at $119.88 each year', 'year'],
    ['recurringPeriod', '$9.99/mo', 'then $9.99 per month', 'month'],
    ['processingMaxHours', 'cancellation requests are processed within 72 hours', 'cancellation processing takes no more than 72 hours', 72],
    ['effectiveOn', 'Cancellation is effective immediately upon request', 'Cancellation takes effect as soon as you request it', 'request'],
    ['effectiveOn', 'Cancellation takes effect when processing is complete', 'Your cancellation becomes effective once it is processed', 'completion'],
    ['accessEnd', 'You keep access until the end of your billing period', 'Access continues until the end of the current period', 'at_period_end'],
    ['deadline', 'Cancel before your trial ends', 'cancel before the end of your free trial', 'before_trial_end'],
    ['extraFeesIncluded', 'Taxes and delivery are included', 'Shipping and taxes are included', true],
    ['dueNow', 'Due today: $0.00', 'Total due today $0', '0.00'],
  ];
  for (const [f, a, b, v] of pairs) {
    it(`${f}: "${a}" ≡ "${b}"`, () => {
      expect(DERIVERS[f](a)).toEqual({ ok: true, value: v });
      expect(DERIVERS[f](b)).toEqual({ ok: true, value: v });
    });
  }
});

describe('negation traps', () => {
  it('"does not renew" is no-renewal; "renews monthly" is monthly', () => {
    expect(DERIVERS.recurringPeriod('This plan does not renew')).toEqual({ ok: true, value: 'one_time' });
    expect(DERIVERS.recurringPeriod('This plan renews monthly at $9.99')).toEqual({ ok: true, value: 'month' });
    expect(DERIVERS.recurringPeriod('This plan does not renew monthly')).toMatchObject({ ok: false });
  });
  it('"no free trial" is not a trial', () => {
    expect(DERIVERS.trialDays('No free trial. 7 days of support included')).toMatchObject({ ok: false });
  });
  it('"not included" is excluded, never included', () => {
    expect(DERIVERS.extraFeesIncluded('Taxes and delivery are not included')).toEqual({ ok: true, value: false });
  });
  it('"not optional" is required', () => {
    expect(DERIVERS.addOnOptional('Insurance $2.00 (not optional)')).toEqual({ ok: true, value: false });
  });
  it('"not effective immediately" is never request', () => {
    expect(DERIVERS.effectiveOn('Cancellation is not effective immediately')).toMatchObject({ ok: false });
  });
  it('"no refunds" vs "refunds available": neither produces any fact (no refund field in H)', () => {
    const mk = (t: string) => rulesExtract(capture([{ id: 'h', role: 'heading', text: 'Plan' }, { id: 't', role: 'terms', text: t }]));
    expect(mk('No refunds after purchase.')).toEqual(mk('Refunds are available within 30 days.'));
  });
  it('reference/discount prices are never charged amounts', () => {
    expect(DERIVERS.dueNow('Due today: $9.99 (was $19.99)')).toMatchObject({ ok: false });
    expect(DERIVERS.recurringAmount('Save $20.00 per year')).toMatchObject({ ok: false });
  });
  it('locale-ambiguous amounts are rejected, not guessed', () => {
    expect(DERIVERS.dueNow('Due today: $1,299')).toEqual({ ok: false, reason: 'unparseable_amount_in_quote' });
  });
});
