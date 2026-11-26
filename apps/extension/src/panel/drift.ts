/**
 * F16 Promise Differential (narrow) + F34 Drift Watch (H) — pure panel logic over @sd/records
 * `driftCheck`. No DOM, no network, no AI, no storage. The saved receipt is never modified.
 *
 * A user-clicked re-capture of the page is compiled by the same rules; every plan price the page now
 * states for the SAME plan (matched by the saved plan id, else by exact plan label) is compared with
 * the price the saved terms put in effect at the same instant:
 *   - the instant is the first renewal time in the saved terms (a modeled date, not a clock
 *     reading), or the re-check time when the saved terms have no determinate renewal;
 *   - any stated price that differs        → "price change detected" (both quotes shown);
 *   - equal to a disclosed scheduled price → consistent with the saved terms;
 *   - plan/merchant/period/currency unknown or different → unresolved (never guessed).
 * When the page now states more than one price for the plan, each is compared and the page's own
 * disagreement is reported too (never a silent preference).
 */
import { addDuration, calendarDays, calendarMonths, money, normalizeText, type Duration, type Instant, type Money, type Offer } from '@sd/domain';
import type { ClaimSet } from '@sd/extract';
import { driftCheck, savedPriceInEffect, type DriftCheck, type ReceiptRecord } from '@sd/records';
import { fmtMoney, fmtPeriod } from '@sd/ui';

export type DriftInput = {
  receipt: ReceiptRecord;
  offer: Offer;
  claims: ClaimSet | null;
  merchantKey: string;
  checkedAt: Instant;
  demoStore: boolean;
};

export type DriftView = {
  verdict: DriftCheck['verdict'];
  headline: string;
  details: string[];
  saved: { words: string; quote: string | null } | null;
  now: { words: string; quote: string }[];
  comparedAt: Instant;
  comparedAtNote: string;
  demoClockNote: string | null;
};

const REASON_COPY: Readonly<Record<string, string>> = {
  merchant_unknown: 'the site of this page could not be identified',
  different_merchant: 'this page is on a different site from the saved record',
  plan_unknown: 'the saved plan could not be found on this page',
  different_plan: 'the price on this page is for a different plan',
  observed_price_not_determinate: 'the page does not state a price for this plan that Square Deal can read',
  currency_mismatch_not_converted: 'the price is in a different currency (Square Deal never converts currencies)',
  observed_period_unknown: 'the page does not say how often this price is charged',
  saved_period_unknown: 'the saved terms do not say how often the price at that time is charged',
  different_billing_period: 'the page charges over a different period than the saved terms',
  before_purchase: 'the comparison time is before the saved purchase',
  zone_unknown_near_saved_price_change: 'the saved terms change price near this time and their time zone is not known',
  saved_recurring_terms_not_determinate: 'the saved renewal terms were not clear when you saved them',
  saved_fixed_terms_not_determinate: 'the saved follow-on charges were not clear when you saved them',
  saved_due_now_not_determinate: 'the saved first payment was not clear when you saved it',
  no_price_in_effect_after_saved_charges: 'the saved terms have no price in effect at that time',
  page_currency_not_usd: 'the page shows prices in another currency',
};

const PERIOD: Readonly<Record<string, Duration>> = { year: { unit: 'calendar_year', n: 1 }, month: calendarMonths(1), week: calendarDays(7) };

/** "119.88" → USD minor units (exact; the extractor emits exactly two decimals). */
export function usdFromAmountText(t: string): Money | null {
  const m = /^(\d{1,13})\.(\d{2})$/.exec(t);
  return m ? money('USD', BigInt(m[1] as string) * 100n + BigInt(m[2] as string)) : null;
}

type Stated = { amount: Money; quote: string; evidenceId: string };

/** The plan's per-period prices as the page states them now (distinct values, first quote each). */
function statedPrices(input: DriftInput, optionId: string): { prices: Stated[]; period: Duration | null } {
  const oc = input.claims?.options.find((o) => o.optionKey === optionId);
  if (oc) {
    const byValue = new Map<string, Stated>();
    for (const c of oc.recurringAmount) {
      const amount = usdFromAmountText(c.value);
      if (amount && !byValue.has(amount.minor)) byValue.set(amount.minor, { amount, quote: c.cite.quote, evidenceId: c.cite.evidenceId });
    }
    const periods = [...new Set(oc.recurringPeriod.map((c) => c.value).filter((p) => p !== 'one_time'))];
    return { prices: [...byValue.values()], period: periods.length === 1 ? (PERIOD[periods[0] as string] ?? null) : null };
  }
  const opt = input.offer.options.find((o) => o.id === optionId);
  if (opt && (opt.recurring.kind === 'observed' || opt.recurring.kind === 'derived')) {
    const ref = opt.recurring.refs[0];
    return { prices: ref ? [{ amount: opt.recurring.value.amount, quote: ref.quote, evidenceId: ref.evidenceId }] : [], period: opt.recurring.value.period };
  }
  return { prices: [], period: null };
}

/** First renewal instant under the saved terms, or null when not determinate. */
export function savedRenewalAt(r: ReceiptRecord): Instant | null {
  const rec = r.terms.recurring;
  if (rec.kind !== 'observed' && rec.kind !== 'derived') return null;
  const f = rec.value.first;
  return f.kind === 'absolute' ? f.at : addDuration(r.purchaseAt, f.offset, r.decision.zone);
}

const priceWords = (m: Money, period: Duration | null): string => `${fmtMoney(m)}${period ? ` ${fmtPeriod(period)}` : ''}`;

export function driftView(input: DriftInput): DriftView {
  const r = input.receipt;
  const renewal = savedRenewalAt(r);
  const comparedAt = renewal ?? input.checkedAt;
  const comparedAtNote = renewal
    ? 'That is the first renewal time in your saved terms: a modeled date, not a reading of any clock.'
    : 'That is when you re-checked the page.';
  const demoClockNote = input.demoStore
    ? 'This page is the fictional demo store. Its dates come from a synthetic demo clock set on the page, not from real time.'
    : null;
  const base = { comparedAt, comparedAtNote, demoClockNote };
  const unresolved = (reasons: string[], saved: DriftView['saved'] = null, now: DriftView['now'] = []): DriftView => ({
    ...base, verdict: 'unresolved', headline: 'Can’t tell whether the price changed.',
    details: reasons.map((x) => `Reason: ${REASON_COPY[x] ?? x}.`), saved, now,
  });

  if (input.merchantKey !== r.scope.merchantKey) return unresolved(['different_merchant']);
  if (input.offer.unsupported.includes('currency_not_usd')) return unresolved(['page_currency_not_usd']);
  const byId = input.offer.options.find((o) => o.id === r.scope.planId);
  const byLabel = input.offer.options.filter((o) => normalizeText(o.label) === normalizeText(r.planLabel));
  const option = byId ?? (byLabel.length === 1 ? byLabel[0] : undefined);
  if (!option) return unresolved(['plan_unknown']);
  const { prices, period } = statedPrices(input, option.id);
  if (prices.length === 0) return unresolved(['observed_price_not_determinate']);

  const checks = prices.map((p) => ({
    p,
    d: driftCheck({
      merchantKey: input.merchantKey, planId: r.scope.planId, observedAt: comparedAt, period,
      price: { kind: 'observed', value: p.amount, refs: [{ evidenceId: p.evidenceId, quote: p.quote }] },
    }, r),
  }));
  const inEffect = savedPriceInEffect(r, comparedAt);
  const saved = 'unknown' in inEffect ? null : { words: priceWords(inEffect.amount, inEffect.period), quote: inEffect.refs[0]?.quote ?? null };
  const nowOf = (cs: typeof checks): DriftView['now'] => cs.map((c) => ({ words: priceWords(c.p.amount, period), quote: c.p.quote }));
  const several = prices.length > 1
    ? [`The page now states more than one price for this plan (${prices.map((p) => fmtMoney(p.amount)).join(', ')}). Each is compared below.`]
    : [];

  const changed = checks.filter((c) => c.d.verdict === 'price_change_detected');
  if (changed.length > 0) {
    return {
      ...base, verdict: 'price_change_detected', saved, now: nowOf(changed),
      headline: 'Price change detected: the page now shows a different price for this plan than the terms you saved.',
      details: [...several, 'This compares page text only. It is not a charge, and not a statement by the merchant about your account.'],
    };
  }
  const open = checks.filter((c) => c.d.verdict === 'unresolved');
  if (open.length > 0) {
    const v = unresolved(open.flatMap((c) => c.d.reasons).filter((x, i, a) => a.indexOf(x) === i), saved, nowOf(checks));
    return { ...v, details: [...several, ...v.details] };
  }
  if (checks.every((c) => c.d.verdict === 'disclosed_scheduled_change')) {
    return {
      ...base, verdict: 'disclosed_scheduled_change', saved, now: nowOf(checks),
      headline: 'Consistent with your saved terms: the price differs from your first payment, but the saved terms disclosed this scheduled change.',
      details: several,
    };
  }
  return { ...base, verdict: 'unchanged', saved, now: nowOf(checks), headline: 'No change found: the plan price on the page matches the terms you saved.', details: several };
}
