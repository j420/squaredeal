// @vitest-environment jsdom
/**
 * Judge-walkthrough UX fixes (WP3): plain quote topics, sentence separation, honest "not compared"
 * reason, no repeated local time in UTC, minute precision in Before you pay, and the headline gap
 * asked first. Real engine outputs on synthetic fixtures.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { evaluate, planExits, trueTotal, type EngineDecision } from '@sd/engine';
import { ExitPlan, FormatContext, TimeText, beforeYouPayView, cashflowTopic, decisionView, exitPlanView } from '../src/index.js';
import { completionB, exitCInfeasible, exitCUnresolved } from './cases.js';
import { caseBCancellation, caseBOption, intent, obs, offer, option, unk, usd } from '../../engine/test/fixtures.js';

afterEach(cleanup);

describe('1. quotes cited by modeled charges carry plain topics, never engine labels or indexes', () => {
  it('cashflowTopic maps every engine cashflow kind to words', () => {
    expect(cashflowTopic('p|x|d=-/recurring#0')).toBe('the renewal charge');
    expect(cashflowTopic('p|x|d=-/recurring#12')).toBe('the renewal charge');
    expect(cashflowTopic('p|x|d=-/due_now')).toBe('today’s charge');
    expect(cashflowTopic('p|x|d=-/fixed#1')).toBe('the mandatory follow-on charges');
    expect(cashflowTopic('p|x|d=-/exit_fee')).toBe('the early-exit fee');
    expect(cashflowTopic('p|x|d=-/something_new')).toBe('a charge on the page');
  });
  it('a definite renewal violation lists its quotes without "recurring charge 1" or any digit index', () => {
    const c = completionB();
    const v = decisionView({ decision: c.decision, offer: c.offer, intent: c.intent });
    const labels = v.quotes.map((q) => q.fieldLabel ?? '');
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) { expect(l).not.toMatch(/recurring charge|#|\d/i); expect(l).not.toMatch(/_/); }
  });
});

describe('2. "none found" is its own sentence', () => {
  it('no robust time: "none found." then the explanation starts a new sentence', () => {
    for (const c of [exitCInfeasible(), exitCUnresolved()]) {
      if (!c.exitPlan) continue;
      const { container } = render(<ExitPlan decision={c.exitPlan} offer={c.offer} />);
      const t = (container.querySelector('.sd-latest')?.textContent ?? '').replace(/\s+/g, ' ');
      if (t.includes('none found')) expect(t).toMatch(/none found\. [A-Z]/);
      expect(t).not.toMatch(/none found [A-Z]/);
      cleanup();
    }
  });
});

describe('3. "not compared" names the real reason', () => {
  const two = offer({ options: [option('annual', { dueNow: obs(usd(0)) }), option('monthly', { dueNow: obs(usd(0)) })], optionsComplete: false });
  const base = planExits({ offer: two, intent: intent({ maxTotal: usd(1000) }), now: '2026-11-26T00:00:00Z' });
  const scoped = (cap: boolean): EngineDecision => ({ ...base, coverage: { complete: false, gaps: [...base.coverage.gaps, { kind: 'options_incomplete' }, ...(cap ? [{ kind: 'cap' as const, factor: 'candidate_plans', limit: 64, actual: 130 }] : [])] } });
  it('with the candidate-plan cap: says what was too many, with the limit, and names the single other option', () => {
    const r = exitPlanView(scoped(true), two).reasons[0] ?? '';
    expect(r).toBe('We didn’t compare the other option on this page (monthly): checking every cancellation time for both options would go over our limit of 64 plans. This plan is for the option shown.'.replace('This plan', base.planSearch?.recommended ? 'This plan' : 'This result'));
    expect(r).not.toContain('too many combinations');
  });
  it('without a cap gap: no claimed reason', () => {
    const r = exitPlanView(scoped(false), two).reasons[0] ?? '';
    expect(r.startsWith('We didn’t compare the other option on this page (monthly).')).toBe(true);
    expect(r).not.toMatch(/limit|too many/);
  });
});

describe('4. local time only when it differs from UTC', () => {
  const at = '2026-11-30T17:29:59Z';
  it('viewer in UTC: no "(your time: …)"', () => {
    const { container } = render(<FormatContext.Provider value={{ localZone: 'UTC', locale: 'en-GB' }}><TimeText at={at} /></FormatContext.Provider>);
    expect(container.textContent).not.toContain('your time');
    expect(container.textContent).toContain('UTC');
  });
  it('viewer in another zone: the local time is kept', () => {
    const { container } = render(<FormatContext.Provider value={{ localZone: 'Asia/Kolkata', locale: 'en-GB' }}><TimeText at={at} /></FormatContext.Provider>);
    expect(container.textContent).toContain('your time');
  });
  it('a zone at offset 0 only in winter (Europe/London) omits it in winter, keeps it in summer', () => {
    const w = render(<FormatContext.Provider value={{ localZone: 'Europe/London', locale: 'en-GB' }}><TimeText at={at} /></FormatContext.Provider>);
    expect(w.container.textContent).not.toContain('your time');
    cleanup();
    const s = render(<FormatContext.Provider value={{ localZone: 'Europe/London', locale: 'en-GB' }}><TimeText at="2027-07-01T12:00:00Z" /></FormatContext.Provider>);
    expect(s.container.textContent).toContain('your time');
  });
});

describe('5. Before you pay shows minutes unless a boundary needs seconds (and then says why)', () => {
  it('purchase clock with seconds: the window is shown in whole minutes inside the computed window', () => {
    const now = '2026-11-26T08:00:34Z';
    const o = offer({ options: [caseBOption({ recurring: obs({ amount: usd(11988), period: { unit: 'calendar_year', n: 1 }, first: { kind: 'absolute', at: '2026-12-03T12:00:00Z' } }) })], cancellation: caseBCancellation({ effectiveOn: obs('request') }) });
    const i = intent({ maxTotal: usd(1000) });
    const exitPlan = planExits({ offer: o, intent: i, now });
    const b = beforeYouPayView({ total: trueTotal({ offer: o, intent: i, now }), offer: o, decision: evaluate({ offer: o, intent: i, now }), exitPlan });
    const s3 = b.statements[2] ?? '';
    const secs = [...s3.matchAll(/\d{2}:\d{2}:\d{2} UTC/g)];
    if (secs.length > 0) expect(s3).toMatch(/to the second, because/);
    expect(s3).not.toContain('08:00:34');
  });
  it('the window end that is the boundary itself keeps its seconds and says why', () => {
    const now = '2026-11-26T08:00:34Z';
    const o = offer({ options: [caseBOption()], cancellation: caseBCancellation({ effectiveOn: obs('request') }) });
    const i = intent({ maxTotal: usd(1000) });
    const b = beforeYouPayView({ total: trueTotal({ offer: o, intent: i, now }), offer: o, decision: evaluate({ offer: o, intent: i, now }), exitPlan: planExits({ offer: o, intent: i, now }) });
    const s3 = b.statements[2] ?? '';
    expect(s3).toMatch(/up to 3 Dec 2026, 11:59:59 UTC \(the end is to the second, because the next second no longer works in every modeled case\)/);
    expect(s3).toMatch(/from 26 Nov 2026, 08:01 UTC/);
  });
});

describe('6. the question that unblocks the headline result is asked first', () => {
  it('renewal price and fees both missing: the renewal question (blocks budget and renewal checks) ranks above fees', () => {
    const o = offer({ options: [caseBOption({ recurring: unk('renewal price'), extraFees: unk('fees') })], cancellation: caseBCancellation({ effectiveOn: obs('request') }) });
    const d = evaluate({ offer: o, intent: intent({ maxTotal: usd(20000) }), now: '2026-11-26T00:00:00Z' });
    expect(d.clarifications[0]?.field).toBe('option:annual.recurring');
    expect(d.clarifications.map((c) => c.field)).toContain('option:annual.extraFees');
  });
});
