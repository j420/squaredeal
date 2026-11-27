/**
 * Judge-walkthrough regression: a "$0.00 due today" line at purchase is not a next charge.
 * Synthetic fictional offer; the saved decision comes from the real pure engine.
 */
import { describe, expect, it } from 'vitest';
import { calendarMonths } from '@sd/domain';
import { evaluate } from '@sd/engine';
import { createReceiptRecord, nextKnownCharge } from '../src/index.js';
import { PURCHASE, intentOf, introOption, obs, offerOf, usd } from './fixtures.js';

function freeTrialReceipt() {
  const opt = { ...introOption(), dueNow: obs(usd(0), '$0.00 due today'),
    fixedCharges: { kind: 'not_applicable' as const, refs: [{ evidenceId: 'ev_checkout', quote: 'then $14.99/month' }] },
    recurring: obs({ amount: usd(1499), period: calendarMonths(1), first: { kind: 'after_purchase' as const, offset: calendarMonths(1) } }, 'then $14.99/month') };
  const offer = offerOf(opt, opt.id);
  const intent = intentOf();
  const decision = evaluate({ offer, intent, now: PURCHASE, clarify: false });
  return createReceiptRecord({ receiptId: 'rcpt_zerodue000001', createdAt: PURCHASE, merchantLabel: 'Fictional Streams', planLabel: 'Trial', offer, intent, decision });
}

describe('next charge skips $0 lines', () => {
  it('right at (or before) the purchase, the next charge is the first non-zero one, not "$0.00 at purchase"', () => {
    const r = freeTrialReceipt();
    expect(r.decision.worlds.some((w) => w.cashflows.some((c) => c.amount.minor === '0' && c.at === PURCHASE))).toBe(true);
    for (const now of [PURCHASE, '2026-11-26T09:00:00Z']) {
      const n = nextKnownCharge(r, now);
      expect(n).toMatchObject({ kind: 'known', at: '2026-12-26T10:00:00Z', amount: { currency: 'USD', minor: '1499' } });
    }
  });
});
