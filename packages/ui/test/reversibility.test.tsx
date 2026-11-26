// @vitest-environment jsdom
/**
 * F10 Reversibility Map: every number comes from the REAL engine (evaluate per milestone). Oracle on
 * the engine's fictional F10 fixture ($20/month billed in advance, 12-month minimum term, fee = 50% of
 * the remaining term charges, cancellation effective on request): $130 after 1 paid month, $180
 * after 6, $240 after 12 (no fee). Unevidenced rounding → an honest range; missing fee trigger → unknown.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { calendarMonths, seconds, type Intent } from '@sd/domain';
import { evaluate } from '@sd/engine';
import { ReversibilityMap, hasExitTerms, reversibilityView } from '../src/index.js';
import { F10_NOW, f10Intent, f10Offer, na, obs, unk, usd } from '../../engine/test/fixtures.js';
import { bannedIn } from './cases.js';

afterEach(cleanup);
const ACCUSE = ['dark pattern', 'deceptive', 'trick', 'scam', 'illegal'];

describe('F10 view-model (real engine)', () => {
  it('oracle: $130 after 1 paid month, $180 after 6, $240 after 12 (fee none); 12 rows max', () => {
    const v = reversibilityView({ offer: f10Offer(), intent: f10Intent(), now: F10_NOW });
    if (v.kind !== 'rows') throw new Error(v.kind);
    expect(v.rows).toHaveLength(12);
    expect(v.truncated).toBe(true); // 13 payments fall inside the horizon (Jan 2027 … Jan 2028)
    const r = (n: number) => v.rows[n - 1]!;
    expect(r(1)).toMatchObject({ label: 'After 1 paid month', cancelRequestAt: '2027-01-01T00:00:01Z', fee: { text: '$110.00' }, total: { text: '$130.00' } });
    expect(r(6)).toMatchObject({ label: 'After 6 paid months', fee: { text: '$60.00' }, total: { text: '$180.00' } });
    expect(r(12)).toMatchObject({ label: 'After 12 paid months', fee: { kind: 'none' }, total: { text: '$240.00' } });
    expect(r(3)).toMatchObject({ total: { text: '$150.00' } });
    expect(v.rounding).toBe(false);
    expect(v.dependsOn).toEqual([]);
  });

  it('each row equals a direct engine evaluation of the same plan (no arithmetic outside the engine)', () => {
    const v = reversibilityView({ offer: f10Offer(), intent: f10Intent(), now: F10_NOW });
    if (v.kind !== 'rows') throw new Error(v.kind);
    for (const row of v.rows) {
      const d = evaluate({ offer: f10Offer(), intent: f10Intent(), now: F10_NOW, plans: [{ optionId: 'monthly', addOnIds: [], purchaseAt: F10_NOW, cancelRequestAt: row.cancelRequestAt }] });
      const t = d.worlds[0]?.total;
      expect(row.total.kind === 'amount' ? row.total.band.lo : null).toEqual(t);
    }
  });

  it('unevidenced rounding: the fee and the total are shown as ranges, never the favourable floor', () => {
    const offer = f10Offer({
      recurring: obs({ amount: usd(999), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }, '$9.99/month billed in advance'),
      minimumTermPeriods: obs(2, '2-month minimum term'),
    });
    const v = reversibilityView({ offer, intent: f10Intent(), now: F10_NOW });
    if (v.kind !== 'rows') throw new Error(v.kind);
    expect(v.rows[0]).toMatchObject({ fee: { kind: 'amount', text: '$4.99–$5.00' }, total: { kind: 'amount', text: '$14.98–$14.99' } });
    expect(v.rows[1]).toMatchObject({ fee: { kind: 'none' }, total: { text: '$19.98' } });
    expect(v.rounding).toBe(true);
  });

  it('evidenced rounding (half up) gives one amount', () => {
    const offer = f10Offer({
      recurring: obs({ amount: usd(999), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }),
      minimumTermPeriods: obs(2), exitFee: obs({ kind: 'remaining_fraction' as const, num: 1, den: 2, rounding: 'half_up' as const }),
    });
    const v = reversibilityView({ offer, intent: f10Intent(), now: F10_NOW });
    if (v.kind !== 'rows') throw new Error(v.kind);
    expect(v.rows[0]).toMatchObject({ fee: { text: '$5.00' }, total: { text: '$14.99' } });
    expect(v.rounding).toBe(false);
  });

  it('missing fee trigger (minimum term unknown) → unknown fee and total, naming what is missing', () => {
    const v = reversibilityView({ offer: f10Offer({ minimumTermPeriods: unk('minimum term') }), intent: f10Intent(), now: F10_NOW });
    if (v.kind !== 'rows') throw new Error(v.kind);
    expect(v.rows[0]).toMatchObject({ fee: { kind: 'unknown', text: 'unknown' }, total: { kind: 'unknown', text: 'unknown' } });
    expect(v.dependsOn).toContain('option:monthly.minimumTermPeriods');
  });

  it('not applicable without minimum term / exit-fee evidence; needs a confirmed intent', () => {
    const plain = f10Offer({ minimumTermPeriods: na(), exitFee: na() });
    expect(hasExitTerms(plain)).toBe(false);
    expect(reversibilityView({ offer: plain, intent: f10Intent(), now: F10_NOW }).kind).toBe('not_applicable');
    expect(hasExitTerms(f10Offer({ minimumTermPeriods: unk(), exitFee: unk() }))).toBe(false);
    expect(reversibilityView({ offer: f10Offer(), intent: null, now: F10_NOW }).kind).toBe('needs_intent');
    expect(reversibilityView({ offer: f10Offer(), intent: { ...f10Intent(), explicitlyConfirmed: false } as unknown as Intent, now: F10_NOW }).kind).toBe('needs_intent');
  });

  it('a horizon that ends before any renewal payment → nothing to map', () => {
    const offer = f10Offer({ recurring: obs({ amount: usd(2000), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(2) } }) });
    expect(reversibilityView({ offer, intent: { ...f10Intent(), horizonEnd: '2027-02-01T00:00:00Z' }, now: F10_NOW }).kind).toBe('no_charges');
  });
});

describe('F10 ReversibilityMap component', () => {
  it('renders an accessible table (row/column headers, caption, live region) with the oracle values', () => {
    const { container } = render(<ReversibilityMap offer={f10Offer()} intent={f10Intent()} now={F10_NOW} />);
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['If you leave', 'Early-exit fee', 'Total paid']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(12);
    expect(rows[0]!.textContent).toMatch(/After 1 paid month.*\$110\.00.*\$130\.00/);
    expect(rows[5]!.textContent).toMatch(/After 6 paid months.*\$60\.00.*\$180\.00/);
    expect(rows[11]!.textContent).toMatch(/After 12 paid months.*none.*\$240\.00/);
    expect(container.querySelector('[aria-live="polite"]')?.contains(table)).toBe(true);
    expect(screen.getByRole('region', { name: 'Cost of leaving early' })).toBeTruthy();
    expect(container.textContent).toMatch(/Showing the first 12 payments only/);
    expect(container.textContent).toMatch(/Not a promise by the merchant/);
  });

  it('shows the rounding range honestly and an unknown with its reason in words', () => {
    const ranged = f10Offer({ recurring: obs({ amount: usd(999), period: calendarMonths(1), first: { kind: 'after_purchase', offset: seconds(0) } }), minimumTermPeriods: obs(2) });
    const a = render(<ReversibilityMap offer={ranged} intent={f10Intent()} now={F10_NOW} />);
    expect(a.container.textContent).toMatch(/\$4\.99–\$5\.00/);
    expect(a.container.textContent).toMatch(/doesn’t say how the early-exit fee is rounded/);
    cleanup();
    const b = render(<ReversibilityMap offer={f10Offer({ minimumTermPeriods: unk('minimum term') })} intent={f10Intent()} now={F10_NOW} />);
    expect(b.container.textContent).toMatch(/unknown/);
    expect(b.container.textContent).toMatch(/the minimum term/);
    expect(b.container.textContent).not.toMatch(/\$0\.00/);
  });

  it('stale page: no numbers, a "check again" notice; not-applicable offer renders nothing', () => {
    const s = render(<ReversibilityMap offer={f10Offer()} intent={f10Intent()} now={F10_NOW} stale />);
    expect(s.queryByRole('table')).toBeNull();
    expect(s.container.textContent).toMatch(/Check it again/);
    cleanup();
    const n = render(<ReversibilityMap offer={f10Offer({ minimumTermPeriods: na(), exitFee: na() })} intent={f10Intent()} now={F10_NOW} />);
    expect(n.container.textContent).toBe('');
  });

  it('no banned assurance/accusation words, raw ids or enums in rendered text', () => {
    for (const offer of [f10Offer(), f10Offer({ minimumTermPeriods: unk('minimum term') })]) {
      const { container } = render(<ReversibilityMap offer={offer} intent={f10Intent()} now={F10_NOW} />);
      const t = container.textContent ?? '';
      expect(bannedIn(t)).toEqual([]);
      for (const w of ACCUSE) expect(t.toLowerCase()).not.toContain(w);
      cleanup();
    }
  });
});
