/**
 * F45 synthetic saved offers (test-only): fictional merchants, receipts built by createReceiptRecord
 * from decisions produced by the real pure engine (no hand-written worlds). Expected answers live
 * in the tests.
 */
import { calendarMonths, money, type Currency, type Intent, type Offer, type OfferOption } from '@sd/domain';
import { evaluate } from '@sd/engine';
import { createReceiptRecord, type ReceiptRecord } from '@sd/records';
import { intentOf, na, obs, offerOf, unk } from '../../../packages/records/test/fixtures.js';

export const SAVED_AT = '2026-11-26T10:00:00Z';
export const COMPARE_NOW = '2026-12-01T09:00:00Z';

export type SavedSpec = {
  id: string; merchant: string; plan?: string; currency?: Currency;
  /** Monthly price in minor units (default 1499). */
  monthly?: number;
  /** 'monthly' (default) or a one-time purchase. */
  billing?: 'monthly' | 'onetime';
  feesUnknown?: boolean;
  intent?: Partial<Intent>;
};

function option(s: SavedSpec): OfferOption {
  const c = s.currency ?? 'USD';
  const m = BigInt(s.monthly ?? 1499);
  const price = (minor: bigint) => money(c, minor);
  const sign = c === 'USD' ? '$' : `${c} `;
  const fmt = `${sign}${(Number(m) / 100).toFixed(2)}`;
  const q = s.billing === 'onetime' ? `One-time purchase: ${fmt}. No subscription.` : `${fmt}/month, billed monthly`;
  return {
    id: 'plan', label: s.plan ?? 'Monthly', quantity: obs(1, 'one membership'),
    dueNow: obs(price(m), q),
    fixedCharges: na(q),
    recurring: s.billing === 'onetime' ? na(q) : obs({ amount: price(m), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }, q),
    extraFees: s.feesUnknown ? unk() : na('Taxes included'),
    minimumTermPeriods: na('Cancel anytime'), exitFee: na('Cancel anytime'),
  };
}

export function savedRecord(s: SavedSpec): ReceiptRecord {
  const offer: Offer = { ...offerOf(option(s), 'plan'), id: `offer_${s.merchant.replace(/\W/g, '').toLowerCase()}`, scope: { ...offerOf(option(s), 'plan').scope, merchantKey: s.merchant } };
  const intent = intentOf({ currency: s.currency ?? 'USD', ...s.intent });
  const decision = evaluate({ offer, intent, now: SAVED_AT, clarify: false });
  return createReceiptRecord({ receiptId: s.id, createdAt: SAVED_AT, merchantLabel: s.merchant, planLabel: s.plan ?? 'Monthly', offer, intent, decision });
}
