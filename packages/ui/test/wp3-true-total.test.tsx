// @vitest-environment jsdom
/** F31 currency-mix label on the real engine output (WP3). Synthetic fixtures. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { calendarMonths, money } from '@sd/domain';
import { trueTotal } from '@sd/engine';
import { TrueTotal, trueTotalView } from '../src/index.js';
import { intent, obs, offer, option, usd } from '../../engine/test/fixtures.js';

afterEach(cleanup);
const NOW = '2026-11-26T00:00:00Z';
const mixed = offer({
  options: [option('mix', {
    dueNow: obs(usd(999), '$9.99 today'),
    recurring: obs({ amount: money('EUR', 1299n), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }, 'then EUR 12.99 a month'),
  })],
});

describe('F31 currency-mix label', () => {
  it('names the currency mix specifically, never "a term on the page"; totals render unknown', () => {
    const t = trueTotal({ offer: mixed, intent: intent({ recurrencePolicy: 'recurring_ok' }), now: NOW });
    const v = trueTotalView(t, mixed);
    expect(v.unknowns).toContain('prices in more than one currency (nothing is converted, so they are not added up)');
    expect(v.unknowns.join(' ')).not.toContain('a term on the page');
    render(<TrueTotal total={t} offer={mixed} />);
    const r = screen.getByRole('region', { name: 'True total' });
    expect(r.textContent).toContain('prices in more than one currency');
    expect(r.textContent).not.toContain('a term on the page');
    expect(r.textContent).toContain('Due nowunknown');
    expect(r.textContent).toContain('Some prices are in a different currency from yours.');
    expect(r.textContent).not.toMatch(/\$0\.00/);
  });
});
