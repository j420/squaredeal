// @vitest-environment jsdom
/**
 * WP1 (integrator review item 4): DecisionFlow given a REAL non-null true total AND
 * unavailable={reason:'horizon_ended'} must show no TrueTotal and no computed figures. Guards the
 * `!hostUnavailable` condition in DecisionFlow (a host could pass a stale total by mistake).
 * REAL: pure engine trueTotal/evaluate on a synthetic offer; @sd/ui DecisionFlow.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { calendarDays, type Offer } from '@sd/domain';
import { evaluate, trueTotal } from '@sd/engine';
import { DecisionFlow, UNAVAILABLE_COPY } from '../../../packages/ui/src/components/DecisionFlow.js';
import { intent as mkIntent, obs, offer, option, scope, usd } from '../../../packages/engine/test/fixtures.js';

const NOW = '2026-12-01T00:00:00Z';
const o = (): Offer => offer({
  scope: { ...scope, merchantKey: 'shop.sd-fixture.test', observedAt: NOW },
  options: [option('annual', {
    dueNow: obs(usd(0), '$0.00 due today'),
    recurring: obs({ amount: usd(11988), period: { unit: 'calendar_year', n: 1 }, first: { kind: 'after_purchase', offset: calendarDays(7) } }, 'then $119.88 per year'),
  })],
});
const INTENT = mkIntent({ maxTotal: usd(0), horizonEnd: '2027-12-01T00:00:00Z', confirmedAt: NOW });

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function render(props: Partial<Parameters<typeof DecisionFlow>[0]>): HTMLElement {
  host = document.createElement('main');
  document.body.append(host);
  root = createRoot(host);
  const base = { capture: { kind: 'captured' as const, title: 'Checkout', capturedAt: NOW }, local: { kind: 'rules' as const }, pack: null, privacyEvents: [], clock: () => NOW, offer: o(), intent: INTENT };
  act(() => root!.render(<DecisionFlow {...base} {...props} />));
  return host;
}
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ');

describe('DecisionFlow: unavailable from the host hides figures even when a total is passed', () => {
  const total = trueTotal({ offer: o(), intent: INTENT, now: NOW });
  const decision = evaluate({ offer: o(), intent: INTENT, now: NOW });

  it('control: with the same real total and no unavailable, the true total and amounts render', () => {
    expect(total).not.toBeNull();
    const el = render({ total, decision });
    expect(el.querySelector('.sd-total')).not.toBeNull();
    expect(text(el.querySelector('.sd-total'))).toContain('$119.88');
  });

  it('non-null total + unavailable horizon_ended: no TrueTotal, no figures in the result steps, explicit notice', () => {
    const el = render({ total, decision: null, unavailable: { reason: 'horizon_ended' } });
    expect(el.querySelector('.sd-total')).toBeNull();
    expect(text(el)).not.toContain('True total');
    const steps = [...el.querySelectorAll('.sd-flow > .sd-step')];
    expect(steps).toHaveLength(4);
    for (const i of [1, 2, 3]) expect(text(steps[i])).not.toMatch(/\$\d/);
    expect(el.querySelector('.sd-statements')).toBeNull();
    expect(el.querySelector('.sd-cost')).toBeNull();
    expect(text(el.querySelector('[data-testid=crash-unavailable]'))).toContain(UNAVAILABLE_COPY.horizon_ended);
    expect(text(el.querySelector('.sd-before'))).toContain('We couldn’t check this page right now, so no summary is shown.');
  });

  // Review 8: the consent replay (F14) used to receive the unavailable result's total and print it as
  // "Price and terms are unchanged. The true total … is still: …".
  /** Computed-figure markers of TrueTotal and the replay's unchanged totals (never page quotes). */
  const COMPUTED = ['True total', 'Price and terms are unchanged', 'Minimum you commit to', 'If you don’t cancel, up to'];
  it('control: with consentReplay and NO unavailable, the replay shows the unchanged totals (so the check below discriminates)', () => {
    const el = render({ total, decision, consentReplay: true });
    expect(el.querySelector('[data-testid=replay-unchanged-totals]')).not.toBeNull();
    expect(text(el.querySelector('[data-testid=replay-unchanged-totals]'))).toContain('$119.88');
  });
  for (const reason of ['horizon_ended', 'input_rejected'] as const) {
    it(`consentReplay + non-null total + unavailable ${reason}: no replay totals and no computed figures anywhere, step 1 included`, () => {
      const el = render({ total, decision: reason === 'input_rejected' ? decision : null, unavailable: { reason }, consentReplay: true });
      expect(el.querySelector('.sd-replay')).not.toBeNull(); // the replay itself is still offered
      expect(el.querySelector('[data-testid=replay-unchanged-totals]')).toBeNull();
      expect(el.querySelector('.sd-total')).toBeNull();
      const steps = [...el.querySelectorAll('.sd-flow > .sd-step')];
      expect(steps).toHaveLength(4);
      // Step 1 keeps the page's own quotes and the user's own budget, but no computed figure.
      for (const m of COMPUTED) expect(text(steps[0]), m).not.toContain(m);
      for (const i of [1, 2, 3]) expect(text(steps[i])).not.toMatch(/\$\d/);
    });
  }

  it('also when the host passes a stale decision with the total (unavailable wins over both)', () => {
    const el = render({ total, decision, unavailable: { reason: 'input_rejected' } });
    expect(el.querySelector('.sd-total')).toBeNull();
    expect(el.querySelector('.sd-crash:not(.sd-crash--unavailable)')).toBeNull();
    expect(text(el.querySelector('[data-testid=crash-unavailable]'))).toContain(UNAVAILABLE_COPY.input_rejected);
    const steps = [...el.querySelectorAll('.sd-flow > .sd-step')];
    for (const i of [1, 2, 3]) expect(text(steps[i])).not.toMatch(/\$\d/);
  });
});
