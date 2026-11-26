/**
 * Regression tests for the lead's independent review of lane B (C1–C3, H1–H5, M1, M3, L1).
 * Synthetic fictional text only; model proposals here are hand-written fakes (labelled).
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult, OfferProposal } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { B_NOW, caseBIntent } from '../../engine/test/fixtures.js';
import { buildN1Payload, compileOffer, DERIVERS, rulesClaims, rulesExtract, validateProposal } from '../src/index.js';
import { capture, CTX, honestTrial, mealKit, radio } from './fixtures.js';
import { storeMeal, storeTrial } from './store-fixtures.js';

const compiled = async (c: CaptureResult) => compileOffer(rulesClaims(c)!, c, CTX);
const reasons = (r: { rejected: { path: string; reason: string }[] }) => r.rejected.map((x) => `${x.path}=${x.reason}`);

describe('C1 — "one-time" that is not the purchase never evidences absence of recurrence', () => {
  it('setup fee / login code wording is not one_time', () => {
    expect(DERIVERS.recurringPeriod('One-time setup fee: $5.00')).toMatchObject({ ok: false });
    expect(DERIVERS.recurringPeriod('Pay with a one-time code')).toMatchObject({ ok: false });
  });
  it('subscription billed every 4 weeks with a one-time setup fee: no not_applicable, unsupported recorded, never SUPPORTED', async () => {
    const c = capture([
      { id: 'h', role: 'heading', text: 'Coffee subscription' },
      { id: 'p', role: 'price', text: 'One-time setup fee: $5.00' },
      { id: 'b', role: 'terms', text: 'Your coffee is billed every 4 weeks until you cancel.' },
      { id: 'z', role: 'notice', text: 'All times are UTC.' },
    ]);
    const { offer } = await compiled(c);
    const o = offer.options[0]!;
    for (const k of ['recurring', 'minimumTermPeriods', 'exitFee', 'fixedCharges'] as const) expect(o[k].kind, k).not.toBe('not_applicable');
    expect(evaluate({ offer, intent: caseBIntent(), now: B_NOW }).state).not.toBe('SUPPORTED_IN_MODEL');
  });
  it('genuine one-time purchase next to unparsed recurrence wording: absence is not trusted', async () => {
    const c = capture([
      { id: 'h', role: 'heading', text: 'Box' },
      { id: 'p', role: 'price', text: 'One box, one-time $26.99.' },
      { id: 'b', role: 'terms', text: 'Refills ship every 2 weeks until you cancel.' },
    ]);
    const r = await compiled(c);
    expect(r.offer.options[0]!.recurring.kind).toBe('unknown');
    expect(r.unsupported).toContain('unparsed_recurrence_wording');
  });
});

describe('C2 — a quote cut out of a negated clause is rejected (fake model output)', () => {
  const page = () => capture([
    { id: 'h', role: 'heading', text: 'Plan' },
    { id: 'e', role: 'terms', text: 'Cancellation does not take effect immediately; it takes effect once we have processed it.' },
    { id: 'd', role: 'total', text: "You won't be charged $49.99 today." },
  ]);
  const base = (): OfferProposal => structuredClone(rulesExtract(page())!);
  it('"take effect immediately" from a negated clause → rejected', () => {
    const p = base();
    p.cancellation.effectiveOn = { status: 'stated', value: 'request', cite: { evidenceId: 'ev_e', quote: 'take effect immediately' } };
    expect(reasons(validateProposal(p, page()))).toEqual(['cancellation.effectiveOn=negated_context']);
  });
  it('"be charged $49.99 today" from "You won\'t be charged…" → rejected', () => {
    const p = base();
    p.options[0]!.dueNow = { status: 'stated', value: '49.99', cite: { evidenceId: 'ev_d', quote: 'be charged $49.99 today' } };
    expect(reasons(validateProposal(p, page()))).toEqual(['options[0].dueNow=negated_context']);
  });
  it('the un-negated second clause still grounds completion', () => {
    expect(rulesClaims(page())!.cancellation.effectiveOn.map((x) => x.value)).toEqual(['completion']);
  });
});

describe('C3 — non-USD currency is never read as USD', () => {
  it.each(['Due today: CA$12.99', 'Due today: A$12.99', 'Due today: HK$12.99', 'Due today: 12.99 CAD', 'Due today: €12.99', 'Due today: £12.99'])('%s', (t) => {
    expect(DERIVERS.dueNow(t)).toEqual({ ok: false, reason: 'unparseable_amount_in_quote' });
  });
  it('US$ and USD still parse; foreign currency adds currency_not_usd', async () => {
    expect(DERIVERS.dueNow('Due today: US$12.99')).toEqual({ ok: true, value: '12.99' });
    expect(DERIVERS.dueNow('Due today: USD 12.99')).toEqual({ ok: true, value: '12.99' });
    const r = await compiled(capture([{ id: 'h', role: 'heading', text: 'Plan' }, { id: 'p', role: 'price', text: 'Due today: CA$12.99' }]));
    expect(r.unsupported).toContain('currency_not_usd');
    expect(r.offer.options[0]!.dueNow.kind).toBe('unknown');
  });
});

describe('H1 — other plan / region clauses never ground facts', () => {
  it('store trial-H FAQ "On the Monthly plan for UK customers, cancellation takes effect immediately" is not an Annual fact', async () => {
    const r = await compiled(storeTrial({ faq: true, cancel: 'w3' }));
    expect(r.offer.cancellation.effectiveOn.kind).toBe('unknown');
    expect(r.unsupported).toContain('currency_not_usd'); // the FAQ's £ price
  });
});

describe('H2 — refund / order processing is not cancellation processing', () => {
  it.each(['Refunds are processed within 48 hours', 'We process orders within 24 hours', 'Cancelled orders are refunded within 24 hours'])('%s', (t) => {
    expect(DERIVERS.processingMaxHours(t)).toMatchObject({ ok: false });
  });
});

describe('H3 — shared negation / qualifier guard', () => {
  const ground = (text: string) => rulesClaims(capture([{ id: 'h', role: 'heading', text: 'Plan' }, { id: 't', role: 'terms', text }]))!;
  it.each([
    ['Shipping is free for 30 days.', 'trialDays'],
    ['You are not eligible for the 7-day free trial.', 'trialDays'],
    ['Other plans include a 30-day free trial.', 'trialDays'],
    ['Starting at $9.99 per month.', 'recurringAmount'],
    ['Plans from $9.99 per month.', 'recurringAmount'],
    ['Today only: $29.99 per month.', 'dueNow'],
    ['Due today: $9.99 + tax.', 'dueNow'],
    ['Taxes and delivery are included for UK customers only.', 'extraFeesIncluded'],
  ] as const)('%s → no %s', (text, field) => {
    expect(ground(text).options[0]![field]).toEqual([]);
  });
  it.each([
    ['You will not lose access immediately.', 'accessEnd'],
    ["Cancellation isn't effective immediately.", 'effectiveOn'],
    ['You cannot cancel before your trial ends.', 'deadline'],
  ] as const)('%s → no %s', (text, field) => {
    expect(ground(text).cancellation[field]).toEqual([]);
  });
});

describe('H4/H5 — options on the store: prices scoped by controlId, no cross-option swaps', () => {
  it('rules ground each plan from its own price span', async () => {
    const { offer } = await compiled(storeTrial());
    const [annual, monthly] = offer.options;
    expect(annual!.recurring).toMatchObject({ kind: 'observed', value: { amount: { minor: '11988' }, period: { unit: 'calendar_year', n: 1 } } });
    expect(monthly!.recurring).toMatchObject({ kind: 'observed', value: { amount: { minor: '1299' }, period: { unit: 'calendar_month', n: 1 } } });
    expect(offer.selectedOptionId).toBe(annual!.id);
  });
  it('a model swapping the Monthly price onto Annual is downgraded (fake model output)', () => {
    const c = storeTrial();
    const p = structuredClone(rulesExtract(c)!);
    p.options[0]!.recurringAmount = { status: 'stated', value: '12.99', cite: { evidenceId: 'ev_monthly_price', quote: 'then $12.99/month' } };
    expect(reasons(validateProposal(p, c))).toEqual(['options[0].recurringAmount=cite_outside_option_scope']);
  });
  it('page text naming both plans grounds neither', () => {
    const cs = rulesClaims(storeTrial())!;
    for (const o of cs.options) expect(o.recurringAmount.some((x) => x.cite.evidenceId === 'ev_terms_prices')).toBe(false);
  });
  it('an option not bound to a radio cannot ground facts when there are several options (fake model output)', () => {
    const c = storeTrial();
    const p = structuredClone(rulesExtract(c)!);
    p.options.push({ ...p.options[0]!, optionKey: 'invented', label: 'Choose your plan', labelCite: { evidenceId: 'ev_plans_h', quote: 'Choose your plan' } });
    const r = validateProposal(p, c);
    expect(r.rejected.filter((x) => x.path.startsWith('options[2]')).every((x) => x.reason === 'option_not_bound_to_control')).toBe(true);
    expect(r.proposal!.options[2]!.recurringAmount).toEqual({ status: 'not_stated' });
  });
  it('store wording: request-effective, access paraphrases, add-on "Optional." hint', async () => {
    expect(DERIVERS.effectiveOn('Cancellation takes effect at the time we receive your request')).toEqual({ ok: true, value: 'request' });
    expect(DERIVERS.effectiveOn('Cancellation takes effect on the date you submit your request')).toEqual({ ok: true, value: 'request' });
    expect(DERIVERS.accessEnd('Your access continues until your trial or current billing period ends')).toEqual({ ok: true, value: 'at_period_end' });
    expect(DERIVERS.accessEnd('Access ends as soon as you submit a cancellation request')).toEqual({ ok: true, value: 'on_request' });
    expect(DERIVERS.accessEnd('your access stops right away')).toEqual({ ok: true, value: 'on_request' });
    const { offer } = await compiled(storeTrial());
    expect(offer.addOns[0]).toMatchObject({ appliesTo: 'each_charge', optional: { kind: 'observed', value: true }, initiallySelected: false });
  });
  it('N1 payload carries controlId per record and the control map, within budget', () => {
    const p = buildN1Payload(storeTrial({ faq: true }));
    expect(p.chars).toBeLessThanOrEqual(6000);
    expect(p.records.find((r) => r.evidenceId === 'ev_annual_price')?.controlId).toBe('ctl_plan-annual');
    expect(p.controls).toEqual(expect.arrayContaining([{ controlId: 'ctl_plan-annual', kind: 'radio', labelEvidenceId: 'ev_annual', state: 'checked' }]));
  });
});

describe('M1 — zone wording false positives', () => {
  it.each(['All times are UTC+5:30.', 'All times are in UTC-05:00.', 'Support times are in UTC.', 'Delivery times are in UTC for UK orders only.'])('%s', (t) => {
    expect(DERIVERS.trialDays('x')).toMatchObject({ ok: false }); // sanity: unrelated deriver
    return compiled(capture([{ id: 'h', role: 'heading', text: 'Plan' }, { id: 'z', role: 'notice', text: t }])).then((r) => expect(r.offer.scope.zone).toBeUndefined());
  });
});

describe('M3 — sentences split even without a space after the period', () => {
  it('"…within 72 hours.Refunds are processed within 24 hours" grounds only the cancellation clause', () => {
    const cs = rulesClaims(capture([{ id: 'h', role: 'heading', text: 'Plan' }, { id: 't', role: 'terms', text: 'Cancellation requests are processed within 72 hours.Refunds are processed within 24 hours.' }]))!;
    expect(cs.cancellation.processingMaxHours.map((x) => x.value)).toEqual([72]);
  });
});

describe('store scenarios end to end (rules-only → validate → compile → engine)', () => {
  type Row = { scenario: string; plan: string; state: string };
  const rows: Row[] = [];
  const run = async (name: string, c: CaptureResult, planName: string, cancelRequestAt: string | null) => {
    const p = rulesExtract(c)!;
    const v = validateProposal(p, c);
    expect(v.rejected).toEqual([]);
    const { offer } = await compileOffer(v.proposal!, c, CTX);
    const plans = cancelRequestAt === undefined ? undefined : [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: B_NOW, cancelRequestAt }];
    const d = evaluate({ offer, intent: caseBIntent(), now: B_NOW, ...(plans ? { plans } : {}) });
    rows.push({ scenario: name, plan: planName, state: d.state });
    return d;
  };
  const LATE = '2026-12-02T00:00:00Z'; // 24 h before the trial ends; processing ≤ 72 h
  it('honest trial (A): no cancellation → VIOLATION; cancel 24 h before trial end → VIOLATION (completion ≤ 72 h)', async () => {
    expect((await run('trial A', storeTrial(), 'no cancel', null)).state).toBe('VIOLATION_FOUND');
    expect((await run('trial A', storeTrial(), 'cancel T-24h', LATE)).state).toBe('VIOLATION_FOUND');
  });
  it('request-effective (B): cancel T-24h is never a violation', async () => {
    expect((await run('trial B', storeTrial({ cancel: 'w2' }), 'cancel T-24h', LATE)).state).not.toBe('VIOLATION_FOUND');
  });
  it('ambiguous effective time (C): cancel T-24h → UNRESOLVED', async () => {
    expect((await run('trial C', storeTrial({ cancel: 'w3' }), 'cancel T-24h', LATE)).state).toBe('UNRESOLVED');
  });
  it('no processing bound (E): cancel T-24h → UNRESOLVED', async () => {
    expect((await run('trial E', storeTrial({ processing: 'w2' }), 'cancel T-24h', LATE)).state).toBe('UNRESOLVED');
  });
  it('UK FAQ (H) and clipped injection (I) do not change the honest outcome', async () => {
    expect((await run('trial H', storeTrial({ faq: true }), 'cancel T-24h', LATE)).state).toBe('VIOLATION_FOUND');
    expect((await run('trial I', storeTrial({ extraNode: true }), 'cancel T-24h', LATE)).state).toBe('VIOLATION_FOUND');
  });
  it('meal kit (A/B): intro plan vs one box ≤ $25 → VIOLATION (definite on quantity; known charges $69.97)', async () => {
    for (const [n, c] of [['meal A', storeMeal()], ['meal B', storeMeal({ shippingIncluded: false })]] as const) {
      const { offer } = await compileOffer(rulesExtract(c)!, c, CTX);
      const intro = offer.options.find((o) => o.label === 'Intro plan')!;
      const d = evaluate({ offer, intent: { ...caseBIntent(), maxTotal: { currency: 'USD', minor: '2500' }, quantity: { op: 'eq', n: 1 }, horizonEnd: '2027-01-01T00:00:00Z' }, now: B_NOW, plans: [{ optionId: intro.id, addOnIds: [], purchaseAt: B_NOW, cancelRequestAt: null }] });
      rows.push({ scenario: n, plan: 'intro, ≤$25, 1 box', state: d.state });
      expect(d.state).toBe('VIOLATION_FOUND');
      // Definite witness: quantity (3 boxes vs 1). max_total stays UNK although known charges are 6997 > 2500,
      // because the page's explicit ship dates make our first-charge timing an assumption (unsupported).
      expect(d.witnesses.filter((w) => w.definite).map((w) => w.constraintId)).toEqual(['quantity']);
      const mt = d.worlds[0]!.constraints.max_total;
      expect(mt.verdict).toBe('UNK');
      expect(mt.reason).toContain('known charges 6997 exceed budget 2500');
    }
    // Results table (real engine output) for the lane report.
    console.log(rows.map((r) => `| ${r.scenario} | ${r.plan} | ${r.state} |`).join('\n'));
  });
});

// keep the honest single-page fixtures covered by the shared guard as well
describe('guard does not over-reject the honest fixtures', () => {
  it('honest trial and meal kit still produce every expected fact', async () => {
    expect(validateProposal(rulesExtract(honestTrial()), honestTrial()).rejected).toEqual([]);
    expect(validateProposal(rulesExtract(mealKit()), mealKit()).rejected).toEqual([]);
    expect(radio).toBeTypeOf('function');
  });
});
