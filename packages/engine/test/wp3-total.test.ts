/** F31 currency mix in trueTotal() itself (WP3). Synthetic fixtures. */
import { describe, expect, it } from 'vitest';
import { calendarMonths, money } from '@sd/domain';
import { trueTotal } from '../src/index.js';
import { intent, obs, offer, option, usd } from './fixtures.js';

const NOW = '2026-11-26T00:00:00Z';
const mixedOffer = () => offer({
  options: [option('mix', {
    dueNow: obs(usd(999), '$9.99 today'),
    recurring: obs({ amount: money('EUR', 1299n), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }, 'then EUR 12.99 a month'),
  })],
});

describe('F31 trueTotal currency mix', () => {
  it('USD due now + EUR renewal: every total null, currency_mix unknown, mismatch flagged, no conversion', () => {
    const t = trueTotal({ offer: mixedOffer(), intent: intent({ recurrencePolicy: 'recurring_ok' }), now: NOW });
    expect(t.dueNow).toBeNull();
    expect(t.minimumCommitted).toBeNull();
    expect(t.projectedToHorizon).toBeNull();
    expect(t.projectedRange).toBeNull();
    expect(t.currency).toBeNull();
    expect(t.currencyMismatch).toBe(true);
    expect(t.unknowns).toContain('currency_mix');
    // Components keep their own currencies (nothing converted).
    expect(t.components.map((c) => c.amount?.currency).sort()).toEqual(['EUR', 'USD']);
  });

  it('control: single currency → totals present, no currency_mix', () => {
    const o = offer({ options: [option('one', { dueNow: obs(usd(999)) })] });
    const t = trueTotal({ offer: o, intent: intent({}), now: NOW });
    expect(t.dueNow).toEqual(usd(999));
    expect(t.unknowns).not.toContain('currency_mix');
    expect(t.currencyMismatch).toBe(false);
  });
});
