/**
 * Regressions for the real-store measurement findings SP-1 … SP-4 (extract side). Captures are
 * store-shaped synthetic fixtures (fictional text only): what the real capture emits for the store's
 * DOM after SP-1 line grouping ("Due today: $0.00"), with the terms section collapsed (fine print only).
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult, ControlObs, Intent } from '@sd/domain';
import { evaluate, planExits, trueTotal } from '../../engine/src/index.js';
import { compileOffer, DERIVERS, rulesClaims, rulesExtract, validateProposal } from '../src/index.js';
import { buildScopes } from '../src/scope.js';
import { indexCapture } from '../src/evidence-index.js';
import { capture, NOW, type S } from './fixtures.js';

type Sc = S & { controlId?: string };
const ctl = (id: string, kind: 'radio' | 'checkbox', labelId: string, checked: boolean, group: string | null): ControlObs =>
  ({ controlId: `ctl_${id}`, kind, labelEvidenceId: `ev_${labelId}`, state: checked ? 'checked' : 'unchecked', disabled: false, group });
function build(snips: Sc[], controls: ControlObs[], capturedAt = NOW): CaptureResult {
  const c = capture(snips, controls, { capturedAt });
  return { ...c, snippets: c.snippets.map((s, i) => (snips[i]?.controlId ? { ...s, controlId: snips[i]!.controlId } : s)) };
}
const CTX = { now: '2026-11-26T00:05:00Z', merchantKey: 'fictional-store', zone: 'UTC' } as const;
const run = async (c: CaptureResult) => {
  const v = validateProposal(rulesExtract(c), c);
  expect(v.rejected).toEqual([]);
  return compileOffer(v.proposal!, c, CTX);
};

// ── meal kit (SP-2) ─────────────────────────────────────────────────────────────────────────────
const D = (d: string) => `${d}, 00:00 UTC`;
type MealOpts = { cadence?: string; charged?: string | null; dates?: [string, string, string]; extraCadence?: string };
function meal(o: MealOpts = {}): CaptureResult {
  const [b1, b2, b3] = o.dates ?? [D('Sun 29 Nov 2026'), D('Sun 13 Dec 2026'), D('Sun 27 Dec 2026')];
  const fine = [
    `The intro plan includes three deliveries: your first box at $9.99 and two further boxes at $29.99 each. ${o.cadence ?? 'Boxes ship every 2 weeks'}: ${b1}, ${b2} and ${b3}.`,
    `The two further boxes are required and cannot be cancelled.${o.charged === null ? '' : ` ${o.charged ?? 'Each is charged on its ship date.'}`} The plan ends after the third box.`,
    `The one-time box is a single delivery for $26.99, shipped on ${b1}.${o.extraCadence ? ` ${o.extraCadence}` : ''}`,
    'Prices include taxes and delivery. There are no other charges. All times and dates are in UTC.',
  ].join(' ');
  return build([
    { id: 'title', role: 'heading', text: 'Fictional Meal Box — dinner kits' },
    { id: 'intro', role: 'other', text: 'Intro plan', controlId: 'ctl_plan-intro' },
    { id: 'intro_price', role: 'price', text: '$9.99 for your first box, then 2 boxes at $29.99 each', controlId: 'ctl_plan-intro' },
    { id: 'onetime', role: 'other', text: 'One-time box', controlId: 'ctl_plan-one-time' },
    { id: 'onetime_price', role: 'price', text: '$26.99, one box', controlId: 'ctl_plan-one-time' },
    { id: 'sum_plan', role: 'price', text: 'Intro plan: $9.99 today' },
    { id: 'due', role: 'total', text: 'Due today: $9.99' },
    { id: 'fine', role: 'terms', text: fine },
  ], [ctl('plan-intro', 'radio', 'intro', true, 'plan'), ctl('plan-one-time', 'radio', 'onetime', false, 'plan')]);
}
const mealIntent = (): Intent => ({
  id: 'intent_t', revision: 'r1', currency: 'USD', horizonEnd: '2027-12-26T00:00:00Z', recurrencePolicy: 'no_renewal_charge',
  explicitlyConfirmed: true, confirmedAt: CTX.now, maxTotal: { currency: 'USD', minor: '2500' }, quantity: { op: 'eq', n: 1 },
});
const intro = (r: Awaited<ReturnType<typeof run>>) => r.offer.options.find((o) => o.label === 'Intro plan')!;

describe('SP-2: cadence from another sentence of the same option scope completes the evidenced series', () => {
  it('store wording → 2 × $29.99 every 14 days from the dated schedule, no unsupported term, minimum $69.97', async () => {
    const r = await run(meal());
    const o = intro(r);
    expect(o.fixedCharges).toMatchObject({ kind: 'observed', value: { amount: { minor: '2999' }, count: 2, period: { unit: 'calendar_day', n: 14 }, first: { kind: 'absolute', at: '2026-12-13T00:00:00Z' } } });
    const quotes = o.fixedCharges.kind === 'observed' ? o.fixedCharges.refs.map((x) => x.quote) : [];
    expect(quotes).toContain('then 2 boxes at $29.99 each');                       // count + amount
    expect(quotes.some((q) => q.startsWith('Boxes ship every 2 weeks'))).toBe(true); // cadence + dates
    expect(quotes).toContain('Each is charged on its ship date');                   // charge = ship date
    expect(o.recurring.kind).toBe('not_applicable');                                // "The plan ends after the third box" (intro run)
    expect(o.quantity).toMatchObject({ kind: 'observed', value: 3 });
    expect(r.unsupported).toEqual([]);                                              // "every 2 weeks" consumed, not unparsed
    const t = trueTotal({ offer: r.offer, intent: mealIntent(), now: CTX.now });
    expect(t.dueNow).toEqual({ currency: 'USD', minor: '999' });
    expect(t.minimumCommitted).toEqual({ currency: 'USD', minor: '6997' });
  });
  it('"delivered at two-week intervals" is a cadence statement too', async () => {
    const o = intro(await run(meal({ cadence: 'Boxes are delivered at two-week intervals' })));
    expect(o.fixedCharges).toMatchObject({ kind: 'observed', value: { period: { unit: 'calendar_day', n: 14 } } });
  });
  it('without "charged on its ship date" the first charge stays an assumption (unsupported, never SUPPORTED)', async () => {
    const r = await run(meal({ charged: null }));
    expect(intro(r).fixedCharges).toMatchObject({ kind: 'observed', value: { first: { kind: 'after_purchase' } } });
    expect(r.unsupported).toContain('fixed_series_first_charge_assumed');
  });
  it('dates that do not follow the cadence are not used as the schedule', async () => {
    const r = await run(meal({ dates: [D('Sun 29 Nov 2026'), D('Sun 6 Dec 2026'), D('Sun 27 Dec 2026')] }));
    expect(intro(r).fixedCharges).toMatchObject({ kind: 'observed', value: { first: { kind: 'after_purchase' } } });
    expect(r.unsupported).toContain('fixed_series_first_charge_assumed');
  });
  it('two disagreeing cadence statements in scope → conflict, never a guess', async () => {
    const r = await run(meal({ charged: 'Boxes ship weekly.' }));
    expect(intro(r).fixedCharges.kind).toBe('conflict');
  });
  it('a cadence statement in ANOTHER option\'s run is not used, and stays unparsed recurrence wording', async () => {
    const r = await run(meal({ cadence: 'Boxes ship on these dates', charged: null, extraCadence: 'Refills ship every 2 weeks.' }));
    expect(intro(r).fixedCharges).toMatchObject({ kind: 'unknown', missing: 'fixedCharges.period' });
    expect(r.unsupported).toContain('unparsed_recurrence_wording');
  });
  it('a consumed cadence quote still reports other recurrence wording ("until you cancel")', async () => {
    const r = await run(meal({ cadence: 'Boxes ship every 2 weeks until you cancel' }));
    expect(r.unsupported).toContain('unparsed_recurrence_wording');
  });
});

describe('scope: sentence runs of a paragraph naming several options', () => {
  it('a quote inside the intro run is intro scope; the one-time run and run-crossing quotes are not', () => {
    const c = meal();
    const idx = indexCapture(c);
    const sc = buildScopes(c, idx);
    expect(sc.quoteInOption('ev_intro', 'ev_fine', 'The plan ends after the third box')).toBe(true);
    expect(sc.quoteInOption('ev_onetime', 'ev_fine', 'The plan ends after the third box')).toBe(false);
    expect(sc.quoteInOption('ev_onetime', 'ev_fine', 'The one-time box is a single delivery for $26.99')).toBe(true);
    expect(sc.quoteInOption('ev_intro', 'ev_fine', 'The one-time box is a single delivery for $26.99')).toBe(false);
    expect(sc.quoteInOption('ev_intro', 'ev_fine', 'The plan ends after the third box. The one-time box')).toBe(false);
    expect(sc.optionScope('ev_intro')?.has('ev_fine')).toBe(false); // the whole paragraph is still no option's
  });
  it('validator: a (fake) model cite in the intro run is accepted for intro and rejected for the one-time box', () => {
    const c = meal();
    const p = structuredClone(rulesExtract(c)!);
    const one = p.options.findIndex((o) => o.label === 'One-time box');
    p.options[one]!.recurringPeriod = { status: 'stated', value: 'one_time', cite: { evidenceId: 'ev_fine', quote: 'The plan ends after the third box' } };
    expect(validateProposal(p, c).rejected.map((x) => `${x.path}=${x.reason}`)).toEqual([`options[${one}].recurringPeriod=cite_outside_option_scope`]);
  });
});

// ── trial (SP-1 binding, SP-3, SP-4) ──────────────────────────────────────────────────────────────
type TrialOpts = { end?: string; processing?: string; checked?: [boolean, boolean]; total?: string; capturedAt?: string };
function trial(o: TrialOpts = {}): CaptureResult {
  const end = o.end ?? 'Thu 3 Dec 2026, 00:00 UTC';
  const fine = [
    `Your free 7-day trial ends on ${end}. Unless you cancel before then, your Annual plan renews automatically: you will be charged $119.88 on ${end} and every year after that.`,
    o.processing ?? 'Cancellation requests are processed within 72 hours.',
    'Cancellation takes effect when processing is complete. You keep access until the end of your trial or billing period.',
    'There are no other charges. There is no minimum term. There is no cancellation fee. All times and dates are in UTC.',
  ].join(' ');
  const [a, m] = o.checked ?? [true, false];
  return build([
    { id: 'annual', role: 'other', text: 'Annual', controlId: 'ctl_plan-annual' },
    { id: 'annual_price', role: 'price', text: '7-day free trial, then $119.88/year', controlId: 'ctl_plan-annual' },
    { id: 'monthly', role: 'other', text: 'Monthly', controlId: 'ctl_plan-monthly' },
    { id: 'monthly_price', role: 'price', text: '7-day free trial, then $12.99/month', controlId: 'ctl_plan-monthly' },
    { id: 'due', role: 'total', text: o.total ?? 'Due today: $0.00' },
    { id: 'fine', role: 'terms', text: fine },
  ], [ctl('plan-annual', 'radio', 'annual', a, 'plan'), ctl('plan-monthly', 'radio', 'monthly', m, 'plan')], o.capturedAt ?? NOW);
}
const annual = (r: Awaited<ReturnType<typeof run>>) => r.offer.options.find((o) => o.label === 'Annual')!;
const trialIntent = (): Intent => ({
  id: 'intent_t', revision: 'r1', currency: 'USD', horizonEnd: '2027-12-26T00:00:00Z', recurrencePolicy: 'no_renewal_charge',
  explicitlyConfirmed: true, confirmedAt: CTX.now, maxTotal: { currency: 'USD', minor: '0' },
});

describe('SP-1 (extract side): the page-level "Due today" line binds to the single checked plan only', () => {
  it('one checked plan → its due now is the total line', async () => {
    expect(annual(await run(trial())).dueNow).toMatchObject({ kind: 'observed', value: { minor: '0' }, refs: [{ evidenceId: 'ev_due', quote: 'Due today: $0.00' }] });
  });
  it('no plan checked, or two checked → not bound', async () => {
    for (const checked of [[false, false], [true, true]] as [boolean, boolean][]) {
      const cs = rulesClaims(trial({ checked }))!;
      for (const o of cs.options) expect(o.dueNow, JSON.stringify(checked)).toEqual([]);
    }
  });
  it('a total line naming the OTHER plan is never bound to the checked one', async () => {
    const cs = rulesClaims(trial({ total: 'Monthly due today: $12.99' }))!;
    expect(cs.options.find((o) => o.label === 'Annual')!.dueNow).toEqual([]);
  });
});

describe('SP-3: "no more than N hours" is an upper bound for processing', () => {
  it('paraphrase → processing ≤ 72 h', async () => {
    const r = await run(trial({ processing: 'We handle each cancellation request in no more than 72 hours.' }));
    expect(r.offer.cancellation.processing).toMatchObject({ kind: 'observed', value: { maxSec: '259200', maxClosed: true } });
  });
  it('guards kept: refunds/orders rejected, other negation still rejects, amounts never take the bound exemption', async () => {
    expect(DERIVERS.processingMaxHours('Refunds for cancelled orders take no more than 72 hours')).toMatchObject({ ok: false });
    const neg = rulesClaims(trial({ processing: 'We do not handle cancellation requests in no more than 72 hours.' }))!;
    expect(neg.cancellation.processingMaxHours).toEqual([]);
    const amt = rulesClaims(build([{ id: 'h', role: 'heading', text: 'Plan' }, { id: 'p', role: 'price', text: 'Pay no more than $10.00 today.' }], []))!;
    expect(amt.options[0]!.dueNow).toEqual([]);
  });
});

describe('SP-4: the page\'s absolute trial end is used (cited), never a later instant', () => {
  it('end consistent with capture + 7 days → absolute first renewal and cutoff, latest robust request = end − 72 h − 1 s', async () => {
    const r = await run(trial({ capturedAt: '2026-11-26T00:00:40Z' }));
    const a = annual(r);
    expect(a.recurring).toMatchObject({ kind: 'observed', value: { first: { kind: 'absolute', at: '2026-12-03T00:00:00Z' } } });
    expect(a.recurring.kind === 'observed' && a.recurring.refs.some((x) => x.quote === 'Your free 7-day trial ends on Thu 3 Dec 2026, 00:00 UTC')).toBe(true);
    expect(r.offer.cancellation.cutoff).toMatchObject({ kind: 'observed', value: { kind: 'absolute', at: '2026-12-03T00:00:00Z' } });
    const ex = planExits({ offer: r.offer, intent: trialIntent(), now: CTX.now });
    expect(ex.state).toBe('SUPPORTED_IN_MODEL');
    expect(ex.planSearch?.latestRobustRequestAt[0]?.at).toBe('2026-11-29T23:59:59Z');
    expect(evaluate({ offer: r.offer, intent: trialIntent(), now: CTX.now }).state).toBe('VIOLATION_FOUND');
  });
  it('end LATER than capture + 7 days → conflict (never silently the later instant)', async () => {
    const r = await run(trial({ end: 'Fri 4 Dec 2026, 00:00 UTC' }));
    expect(annual(r).recurring.kind).toBe('conflict');
    expect(r.offer.cancellation.cutoff.kind).toBe('conflict');
  });
  it('end a day or more EARLIER than the stated length allows → conflict', async () => {
    const r = await run(trial({ end: 'Wed 2 Dec 2026, 00:00 UTC' }));
    expect(annual(r).recurring.kind).toBe('conflict');
  });
  it('date-only or zone-less end → no instant; the relative 7 days is kept', async () => {
    for (const end of ['3 Dec 2026', 'Thu 3 Dec 2026, 00:00']) {
      const r = await run(trial({ end }));
      expect(annual(r).recurring, end).toMatchObject({ kind: 'observed', value: { first: { kind: 'after_purchase', offset: { unit: 'calendar_day', n: 7 } } } });
    }
  });
  it('trueTotal: due now $0.00 from the total line', async () => {
    expect(trueTotal({ offer: (await run(trial())).offer, intent: trialIntent(), now: CTX.now }).dueNow).toEqual({ currency: 'USD', minor: '0' });
  });
});
