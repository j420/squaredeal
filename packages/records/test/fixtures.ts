/**
 * Synthetic, fictional fixtures (test-only). Saved decisions are produced by running the real pure
 * engine (`evaluate`) — no hand-written worlds. Expected answers live in the *.test.ts files.
 */
import { calendarMonths, money, type EvidenceRef, type Fact, type Intent, type Offer, type OfferOption, type Plan, type ReceiptEvent } from '@sd/domain';
import { evaluate } from '@sd/engine';
import { createReceiptRecord, type PostingDelay, type ReceiptRecord } from '../src/index.js';

export const ref = (quote: string, evidenceId = 'ev_checkout'): EvidenceRef => ({ evidenceId, quote });
export const obs = <T>(value: T, quote: string): Fact<T> => ({ kind: 'observed', value, refs: [ref(quote)] });
export const na = <T>(quote: string): Fact<T> => ({ kind: 'not_applicable', refs: [ref(quote)] });
export const unk = <T>(): Fact<T> => ({ kind: 'unknown', missing: 'not stated', reason: 'not evidenced' });
export const usd = (minor: number) => money('USD', BigInt(minor));

export const PURCHASE = '2026-11-26T10:00:00Z';
export const RID = 'rcpt_fictionalstreams01';
export const RID_ONE = 'rcpt_fictionalonetime01';

export const QUOTE_INTRO = '$9.99/month for your first 3 months, then $14.99/month';
export const QUOTE_ONE = 'One-time purchase: $14.99. No subscription.';

/** Case D: disclosed rise $9.99 → $14.99 after a 3-month intro (fictional "Fictional Streams Plus"). */
export function introOption(): OfferOption {
  return {
    id: 'plus_monthly', label: 'Plus monthly', quantity: obs(1, 'one membership'),
    dueNow: obs(usd(999), QUOTE_INTRO),
    fixedCharges: obs({ amount: usd(999), count: 2, period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(1) } }, QUOTE_INTRO),
    recurring: obs({ amount: usd(1499), period: calendarMonths(1), first: { kind: 'after_purchase', offset: calendarMonths(3) } }, QUOTE_INTRO),
    extraFees: na('Taxes included'), minimumTermPeriods: na('Cancel anytime'), exitFee: na('Cancel anytime'),
  };
}
export function oneTimeOption(): OfferOption {
  return {
    id: 'film_once', label: 'Film pass (one-time)', quantity: obs(1, 'one pass'),
    dueNow: obs(usd(1499), QUOTE_ONE), fixedCharges: na(QUOTE_ONE), recurring: na(QUOTE_ONE),
    extraFees: na('Taxes included'), minimumTermPeriods: na(QUOTE_ONE), exitFee: na(QUOTE_ONE),
  };
}
export function offerOf(opt: OfferOption, planId: string, zone: 'evidenced' | 'missing' = 'evidenced'): Offer {
  return {
    id: 'offer_d', revision: 'rev_d1',
    scope: { merchantKey: 'fictional-streams', planId, observedAt: PURCHASE, language: 'en', ...(zone === 'evidenced' ? { zone: obs('UTC', 'All times are in UTC') } : {}) },
    options: [opt], addOns: [], selectedOptionId: opt.id, optionsComplete: true,
    cancellation: {
      effectiveOn: obs('request', 'Cancellation takes effect when you request it'),
      processing: obs({ maxSec: String(72 * 3600), maxClosed: true }, 'processed within 72 hours'),
      cutoff: obs({ kind: 'after_purchase', offset: calendarMonths(3) }, 'cancel before your first full-price month'),
      inclusivity: obs('before', 'before'),
      accessEnd: unk(),
    },
    unsupported: [], evidenceIds: ['ev_checkout'],
  };
}
export function intentOf(over: Partial<Intent> = {}): Intent {
  return {
    id: 'intent_d', revision: 'i_d1', currency: 'USD', horizonEnd: '2027-11-26T00:00:00Z', recurrencePolicy: 'recurring_ok',
    explicitlyConfirmed: true, confirmedAt: PURCHASE, ...over,
  };
}

export function receiptFor(kind: 'intro' | 'onetime', opts: { intent?: Partial<Intent>; postingDelay?: PostingDelay; cancel?: Offer['cancellation']; plan?: Plan; zone?: 'evidenced' | 'missing'; region?: string } = {}): ReceiptRecord {
  const opt = kind === 'intro' ? introOption() : oneTimeOption();
  const offer = offerOf(opt, opt.id, opts.zone ?? 'evidenced');
  if (opts.cancel) offer.cancellation = opts.cancel;
  if (opts.region !== undefined) offer.scope.region = opts.region;
  const intent = intentOf(opts.intent);
  const decision = evaluate({ offer, intent, now: PURCHASE, clarify: false, ...(opts.plan ? { plans: [opts.plan] } : {}) });
  return createReceiptRecord({
    receiptId: kind === 'intro' ? RID : RID_ONE, createdAt: PURCHASE,
    merchantLabel: 'Fictional Streams', planLabel: kind === 'intro' ? 'Plus monthly' : 'Film pass',
    offer, intent, decision, ...(opts.postingDelay ? { postingDelay: opts.postingDelay } : {}),
  });
}

let n = 0;
export function ev(over: Partial<ReceiptEvent> & Pick<ReceiptEvent, 'eventType'>, receiptId = RID): ReceiptEvent {
  n += 1;
  return {
    id: `evt_${String(n).padStart(8, '0')}`, receiptId, occurredAt: null, observedAt: '2026-12-01T00:00:00Z', source: 'observed',
    evidenceIds: [], amount: null, planLabel: null, dedupeKey: `k${n}`, supersedes: null, ...over,
  };
}
