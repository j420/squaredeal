// @vitest-environment jsdom
/**
 * ADR-0010 UI copy: an unknown fact that was downgraded because possibly-hidden text sits next to its
 * cited text must not read "Not stated on the page" (it WAS stated). Every other unknown keeps its
 * wording. Real engine outputs (cases.ts); no hand-made decisions.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { HIDDEN_NEXT_TO_CITED_REASON } from '@sd/domain';
import { evaluate, testPromise, trueTotal } from '@sd/engine';
import { BeforeYouPay, CrashTestCard, PackTests, PlainLanguageView, HIDDEN_DEPENDS_HEADLINE, HIDDEN_NEXT_TO_CITED_COPY, UNREAD_CONTENT_COPY, UNREAD_DEPENDS_HEADLINE, beforeYouPayView, decisionView, promiseTestView } from '../src/index.js';
import { B_NOW, bannedIn, caseBIntent, caseBOffer, caseBPlan, hiddenPriceB, missingPriceB, registryFor, unreadPriceB } from './cases.js';

afterEach(cleanup);

function renderAll(c: ReturnType<typeof hiddenPriceB>): string {
  const { container } = render(<>
    <CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} exitPlan={c.exitPlan} registry={registryFor(c.offer)} />
    <PlainLanguageView offer={c.offer} registry={registryFor(c.offer)} />
    <BeforeYouPay total={c.total} offer={c.offer} decision={c.decision} exitPlan={c.exitPlan} />
  </>);
  return container.textContent ?? '';
}

describe('ADR-0010: unknown because of possibly-hidden text next to the cited text', () => {
  it('crash test, plain-language view and before-you-pay say it cannot be relied on, never "not stated"', () => {
    const text = renderAll(hiddenPriceB());
    expect(text).toContain('Can’t rely on the renewal price and schedule: text that may be hidden is on this page.');
    expect(text).toContain(HIDDEN_NEXT_TO_CITED_COPY);
    expect(text).toContain('Can’t rely on whether it renews: text that may be hidden is on this page.');
    expect(text).not.toContain('Not stated on the page: the renewal price and schedule');
    expect(text).not.toContain('Whether it renews isn’t stated clearly on the page.');
    expect(text).not.toContain('$119.88');
    expect(bannedIn(text)).toEqual([]);
  });

  it('ADR-0010 v3.1: unknown because some page text could not be read → "couldn’t be read", never "hidden" or "not stated"', () => {
    const c = unreadPriceB();
    const text = renderAll(c);
    expect(text).toContain('Can’t rely on the renewal price and schedule: some text on this page couldn’t be read.');
    expect(text).toContain(UNREAD_CONTENT_COPY);
    expect(text).toContain('Can’t rely on whether it renews: some text on this page couldn’t be read.');
    expect(text).not.toContain('may be hidden');
    expect(text).not.toContain('Not stated on the page: the renewal price and schedule');
    expect(text).not.toContain('$119.88');
    expect(decisionView({ decision: c.decision, offer: c.offer, intent: c.intent, exitPlan: c.exitPlan }).headline).toBe(UNREAD_DEPENDS_HEADLINE);
    expect(bannedIn(text)).toEqual([]);
  });

  it('control: a genuinely unstated renewal price keeps "Not stated on the page"', () => {
    const text = renderAll(missingPriceB());
    expect(text).toContain('Not stated on the page: the renewal price and schedule.');
    expect(text).toContain('Whether it renews isn’t stated clearly on the page.');
    expect(text).not.toContain('Can’t rely on');
    expect(text).not.toContain(HIDDEN_NEXT_TO_CITED_COPY);
  });
});

describe('pack tests: a trial end that could not be read is not "no free trial"', () => {
  const input = (reason: string) => ({
    packId: 'pk_test', version: '1.0.0', trust: 'bundled-unreviewed' as const,
    candidates: [{ id: 'c1', template: 'cancel_timing' as const, status: 'not_applicable' as const, reason, plan: null, hypothesisInjected: [], violated: [], witnesses: [], materialPairs: [] }],
    material: { count: 0, pairs: [] },
  });
  it.each([
    ['trial_end_not_evidenced', 'Cancellation timing. Not applicable: when the trial ends couldn’t be read from this page.'],
    ['offer_has_no_evidenced_trial', 'Cancellation timing. Not applicable: this checkout doesn’t show a free trial (it charges today or doesn’t renew).'],
    ['next_charge_not_evidenced', 'Cancellation timing. Not applicable: the next charge date couldn’t be read from this page.'],
    ['offer_has_no_next_charge', 'Cancellation timing. Not applicable: this checkout states there is no next charge (it doesn’t renew and has no other charges).'],
  ])('%s', (reason, copy) => {
    const { container } = render(<PackTests input={input(reason)} />);
    const text = container.textContent ?? '';
    expect(text).toContain(copy);
    expect(text).not.toContain('shows no free trial');
    expect(bannedIn(text)).toEqual([]);
  });
});

describe('ADR-0010 review item 4: no "doesn’t say" / "aren’t stated" copy for hidden-downgraded facts', () => {
  const H = HIDDEN_NEXT_TO_CITED_REASON;
  it('crash headline, cost line and today’s charge say "can’t rely on"; the unstated control keeps its copy', () => {
    const c = hiddenPriceB();
    const d = decisionView({ decision: c.decision, offer: c.offer, intent: c.intent, exitPlan: c.exitPlan });
    expect(c.decision.state).toBe('UNRESOLVED');
    expect(d.headline).toBe(HIDDEN_DEPENDS_HEADLINE);
    const b = beforeYouPayView({ total: c.total, offer: c.offer, decision: c.decision, exitPlan: c.exitPlan });
    // WP3 F31: with no computed minimum, no minimum is named (never "Known minimum: unknown").
    if (c.total.minimumCommitted === null) expect(b.cost).toBe('Unknown — can’t rely on some charges: text that may be hidden is on this page. No total or minimum is shown.');
    else expect(b.cost).toMatch(/^Unknown — can’t rely on some charges: text that may be hidden is on this page\. Known minimum: \$\d/);
    const m = missingPriceB();
    expect(decisionView({ decision: m.decision, offer: m.offer, intent: m.intent, exitPlan: m.exitPlan }).headline).toBe('Depends on something the page doesn’t say');
    expect(beforeYouPayView({ total: m.total, offer: m.offer, decision: m.decision, exitPlan: m.exitPlan }).cost).toMatch(/^Unknown — some charges aren’t stated clearly\./);
  });

  it('today’s charge: hidden-downgraded dueNow → "Can’t rely on today’s charge"; rendered', () => {
    const offer = caseBOffer({}, { dueNow: { kind: 'unknown', missing: 'dueNow', reason: H } });
    const total = trueTotal({ offer, intent: caseBIntent(), now: B_NOW });
    const decision = evaluate({ offer, intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] });
    const { container } = render(<BeforeYouPay total={total} offer={offer} decision={decision} />);
    const text = container.textContent ?? '';
    expect(text).toContain('Can’t rely on today’s charge: text that may be hidden is on this page.');
    expect(text).not.toContain('part of it isn’t stated on the page');
    expect(bannedIn(text)).toEqual([]);
  });

  it('promise first-renewal message: "Can’t rely on the first renewal", not "doesn’t say"', () => {
    const promise = { kind: 'cancel_anytime' as const, ref: { evidenceId: 'ev_terms', quote: 'You can cancel anytime.', start: 0, end: 23 } };
    const hidden = hiddenPriceB().offer;
    const t = testPromise({ offer: hidden, intent: caseBIntent(), now: B_NOW, promise });
    const v = promiseTestView(t, hidden);
    expect(v.cases.every((x) => x.sentence === 'Can’t rely on the first renewal: text that may be hidden is on this page, so this time can’t be tested.')).toBe(true);
    const plain = missingPriceB().offer;
    const u = promiseTestView(testPromise({ offer: plain, intent: caseBIntent(), now: B_NOW, promise }), plain);
    expect(u.cases.every((x) => x.sentence.startsWith('The page doesn’t say when or how much the first renewal is'))).toBe(true);
  });

  it('a duplicated generic label ("a term we can’t model yet") is listed once', () => {
    const c = hiddenPriceB();
    const offer = { ...c.offer, unsupported: ['hidden_text_next_to_cited_text', 'suspicious_material_text_ignored'] };
    const decision = evaluate({ offer, intent: c.intent, now: B_NOW, plans: [caseBPlan()] });
    const d = decisionView({ decision, offer, intent: c.intent });
    expect(d.chips.filter((x) => x.text === 'The page has a term we can’t model yet.')).toHaveLength(1);
    expect(d.unknowns.filter((x) => x === 'a term we can’t model yet')).toHaveLength(1);
    const total = trueTotal({ offer, intent: c.intent, now: B_NOW });
    const b = beforeYouPayView({ total, offer, decision });
    expect(b.unknowns.filter((x) => x === 'a term we can’t model yet')).toHaveLength(1);
  });
});
