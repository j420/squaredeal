/**
 * F43 fictional invoice (apps/web/store/src/invoice-model.ts): line arithmetic in integer cents, the
 * stated tax rounding (half up to the cent), exact rate text and the URL fragment. Synthetic only.
 */
import { describe, expect, it } from 'vitest';
import { formatRate, invoiceFor, isInvoiceHash, parseInvoiceHash, taxHalfUp, toInvoiceHash } from '../store/src/invoice-model.js';

const CLOCK = Date.UTC(2026, 11, 1, 0, 0); // Tue 1 Dec 2026, 00:00 UTC

describe('invoice arithmetic (integer cents)', () => {
  it('subtotal = $9.99 + $2.00 = $11.99; tax 8.25% of 1199 = 98.9175 → 99 (half up); total 1298', () => {
    const inv = invoiceFor(CLOCK);
    expect(inv.lines.map((l) => l.cents)).toEqual([999n, 200n]);
    expect(inv.subtotal).toBe(1199n);
    expect(inv.taxBasisPoints).toBe(825n);
    expect(inv.tax).toBe(99n);
    expect(inv.total).toBe(1298n);
    expect(inv.total).toBe(inv.lines.reduce((a, l) => a + l.cents, 0n) + inv.tax);
  });
  it('taxHalfUp rounds exactly half up and never through floats', () => {
    expect(taxHalfUp(200n, 2500n)).toBe(50n); // exact
    expect(taxHalfUp(2n, 2500n)).toBe(1n); // 0.5 → 1 (half up)
    expect(taxHalfUp(1n, 4999n)).toBe(0n); // 0.4999 → 0
    expect(taxHalfUp(1n, 5000n)).toBe(1n); // 0.5 → 1
    expect(taxHalfUp(0n, 825n)).toBe(0n);
    // 10^17 cents: beyond 2^53, where a float product would lose the last digits.
    expect(taxHalfUp(100_000_000_000_000_001n, 825n)).toBe(8_250_000_000_000_000n);
    expect(() => taxHalfUp(-1n, 825n)).toThrow(RangeError);
    expect(() => taxHalfUp(1n, -1n)).toThrow(RangeError);
  });
  it('every half-up result is within half a cent of the exact product', () => {
    for (let c = 0n; c < 3000n; c += 7n) {
      const r = taxHalfUp(c, 825n);
      const exact20000 = c * 825n * 2n; // exact × 20 000
      expect(r * 20_000n - exact20000 <= 10_000n && exact20000 - r * 20_000n < 10_000n).toBe(true);
    }
  });
  it('formatRate is exact', () => {
    expect(formatRate(825n)).toBe('8.25%');
    expect(formatRate(850n)).toBe('8.5%');
    expect(formatRate(805n)).toBe('8.05%');
    expect(formatRate(800n)).toBe('8%');
  });
});

describe('invoice dates and fragment', () => {
  it('dates follow the demo clock in UTC, one calendar month (clamped at month end)', () => {
    expect(invoiceFor(CLOCK)).toMatchObject({ issued: 'Tue 1 Dec 2026, 00:00 UTC', periodStart: 'Tue 1 Dec 2026, 00:00 UTC', periodEnd: 'Fri 1 Jan 2027, 00:00 UTC' });
    expect(invoiceFor(Date.UTC(2027, 0, 31, 9, 30)).periodEnd).toBe('Sun 28 Feb 2027, 09:30 UTC');
  });
  it('round-trips the fragment and flags a bad clock value', () => {
    const h = toInvoiceHash(CLOCK);
    expect(h).toBe('#v=invoice&t=2026-12-01T00%3A00Z');
    expect(isInvoiceHash(h)).toBe(true);
    expect(isInvoiceHash('#v=account&c=c1')).toBe(false);
    expect(parseInvoiceHash(h, 0)).toEqual({ clockMs: CLOCK, problems: [] });
    expect(parseInvoiceHash('#v=invoice&t=2026-02-30T00:00Z', CLOCK + 59_000)).toEqual({ clockMs: CLOCK, problems: ['clock'] });
  });
});
