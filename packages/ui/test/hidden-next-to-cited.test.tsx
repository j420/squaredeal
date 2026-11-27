// @vitest-environment jsdom
/**
 * ADR-0010 UI copy: an unknown fact that was downgraded because possibly-hidden text sits next to its
 * cited text must not read "Not stated on the page" (it WAS stated). Every other unknown keeps its
 * wording. Real engine outputs (cases.ts); no hand-made decisions.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { BeforeYouPay, CrashTestCard, PackTests, PlainLanguageView, HIDDEN_NEXT_TO_CITED_COPY } from '../src/index.js';
import { bannedIn, hiddenPriceB, missingPriceB, registryFor } from './cases.js';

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
    expect(text).toContain('Can’t rely on the renewal price and schedule: text that may be hidden sits next to it on the page.');
    expect(text).toContain(HIDDEN_NEXT_TO_CITED_COPY);
    expect(text).toContain('Can’t rely on whether it renews: text that may be hidden sits next to the renewal terms on the page.');
    expect(text).not.toContain('Not stated on the page: the renewal price and schedule');
    expect(text).not.toContain('Whether it renews isn’t stated clearly on the page.');
    expect(text).not.toContain('$119.88');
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
  ])('%s', (reason, copy) => {
    const { container } = render(<PackTests input={input(reason)} />);
    const text = container.textContent ?? '';
    expect(text).toContain(copy);
    expect(text).not.toContain('shows no free trial');
    expect(bannedIn(text)).toEqual([]);
  });
});
