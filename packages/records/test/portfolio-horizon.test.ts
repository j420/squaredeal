/**
 * F46 horizon partition (critic-added clause): aggregated OBSERVED cash flows split by consecutive
 * calendar months of a year, per currency. Exact BigInt sums; unknown never shown as zero.
 * Synthetic fictional receipts only.
 */
import { describe, expect, it } from 'vitest';
import { money } from '@sd/domain';
import { horizonAt, partitionByHorizon, subHorizons, type LoadedReceipt } from '../src/index.js';
import { charge, evt, variant } from './ledger-fixtures.js';

const NOW = '2027-06-15T00:00:00Z';
const Y2027 = horizonAt('year', NOW, 'UTC');
const A = 'rcpt_hzaaaa000001', B = 'rcpt_hzbbbb000001', E = 'rcpt_hzeeee000001';
const loaded = (events: LoadedReceipt['events'], ids = [A, B, E]): LoadedReceipt[] => ids.map((id) => ({
  receipt: variant({ id, currency: id === E ? 'EUR' : 'USD' }), events: events.filter((e) => e.receiptId === id), evidence: [],
}));
const cell = (p: ReturnType<typeof partitionByHorizon>, month: number | 'total', c: 'USD' | 'EUR') =>
  (month === 'total' ? p.total : p.buckets[month - 1]!.cells).find((x) => x.currency === c)!;

describe('F46 horizon partition of aggregated cash flows', () => {
  it('subHorizons: 12 contiguous half-open months covering the year exactly (explicit zone)', () => {
    for (const zone of ['UTC', 'Asia/Kolkata', 'America/New_York']) {
      const y = horizonAt('year', NOW, zone);
      const ms = subHorizons(y);
      expect(ms).toHaveLength(12);
      expect(ms[0]!.start).toBe(y.start);
      expect(ms[11]!.end).toBe(y.end);
      for (let i = 1; i < 12; i++) expect(ms[i]!.start).toBe(ms[i - 1]!.end);
      expect(ms.every((m) => m.zone === zone && m.kind === 'month')).toBe(true);
    }
    const m = horizonAt('month', NOW, 'UTC');
    expect(subHorizons(m)).toEqual([m]);
  });

  it('sums every receipt per month and per currency; months add up to the year exactly; currencies never combined', () => {
    const p = partitionByHorizon(loaded([
      charge(A, '2027-01-05T10:00:00Z', 999), charge(B, '2027-01-31T23:59:59Z', 1499), // Jan (end inclusive of the last second)
      charge(A, '2027-02-01T00:00:00Z', 999), // Feb (half-open: Jan ends at 02-01T00:00Z)
      charge(E, '2027-02-10T00:00:00Z', 500, 'EUR'),
      evt(B, { eventType: 'REFUND_OBSERVED', occurredAt: '2027-03-03T00:00:00Z', amount: { currency: 'USD', minor: '1499' } }),
      charge(A, '2026-12-31T23:59:59Z', 777), // previous year: excluded everywhere
    ]), { now: NOW, span: Y2027 });
    expect(p.currencies).toEqual(['EUR', 'USD']);
    expect(cell(p, 1, 'USD')).toMatchObject({ charged: money('USD', 2498n), chargeCount: 2, refunded: money('USD', 0n), refundCount: 0 });
    expect(cell(p, 2, 'USD')).toMatchObject({ charged: money('USD', 999n), chargeCount: 1 });
    expect(cell(p, 2, 'EUR')).toMatchObject({ charged: money('EUR', 500n), chargeCount: 1 });
    expect(cell(p, 3, 'USD')).toMatchObject({ charged: money('USD', 0n), chargeCount: 0, refunded: money('USD', 1499n), refundCount: 1 });
    expect(cell(p, 1, 'EUR')).toMatchObject({ charged: money('EUR', 0n), chargeCount: 0, unknown: [] }); // none recorded, known
    expect(cell(p, 'total', 'USD')).toMatchObject({ charged: money('USD', 3497n), chargeCount: 3, refunded: money('USD', 1499n) });
    expect(cell(p, 'total', 'EUR')).toMatchObject({ charged: money('EUR', 500n) });
    const sum = p.buckets.reduce((n, b) => n + BigInt(b.cells.find((c) => c.currency === 'USD')!.charged!.minor), 0n);
    expect(sum).toBe(3497n);
  });

  it('an amount-unknown report makes only its month (and the year) unknown, never zero', () => {
    const p = partitionByHorizon(loaded([charge(A, '2027-01-05T00:00:00Z', 999), charge(B, '2027-04-02T00:00:00Z', 1499), charge(A, '2027-04-09T00:00:00Z', 999, 'USD', { amount: null })]), { now: NOW, span: Y2027 });
    // No amount → no currency either: April is unknown in every currency, other months stay known.
    expect(cell(p, 4, 'USD').charged).toBeNull();
    expect(cell(p, 4, 'USD').unknown.map((u) => u.reason)).toContain('currency_unknown');
    expect(cell(p, 1, 'USD').charged).toEqual(money('USD', 999n));
    expect(cell(p, 'total', 'USD').charged).toBeNull();
  });

  it('a date-unknown report could be in any month: every month and the year are unknown in its currency only', () => {
    const p = partitionByHorizon(loaded([charge(A, '2027-01-05T00:00:00Z', 999), charge(B, null, 1499), charge(E, '2027-01-05T00:00:00Z', 500, 'EUR')]), { now: NOW, span: Y2027 });
    expect(p.buckets.map((b) => cell(p, b.horizon.month!, 'USD').charged)).toEqual(Array(12).fill(null));
    expect(cell(p, 1, 'EUR').charged).toEqual(money('EUR', 500n));
    expect(cell(p, 'total', 'USD').charged).toBeNull();
  });

  it('an unreadable record makes every month unknown in every currency', () => {
    const p = partitionByHorizon(loaded([charge(A, '2027-01-05T00:00:00Z', 999), charge(E, '2027-01-05T00:00:00Z', 500, 'EUR')]), { now: NOW, span: Y2027, unreadable: ['rcpt_hzbroken00001'] });
    expect(p.buckets.every((b) => b.cells.every((c) => c.charged === null && c.unknown.some((u) => u.reason === 'unreadable_record')))).toBe(true);
  });

  it('a month span is its own single bucket', () => {
    const jan = horizonAt('month', '2027-01-10T00:00:00Z', 'UTC');
    const p = partitionByHorizon(loaded([charge(A, '2027-01-05T00:00:00Z', 999)]), { now: NOW, span: jan });
    expect(p.buckets).toHaveLength(1);
    expect(p.buckets[0]!.cells).toEqual(p.total);
  });
});
