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
import { addDuration, calendarDays, calendarMonths, money, normalizeText, type CaptureResult, type Duration, type Fact, type Instant, type Money, type Offer } from '@sd/domain';
import { foreignCurrencyTokens } from './evidence-hunter.js';
import type { ClaimSet } from '@sd/extract';
import { driftCheck, savedPriceInEffect, type DriftCheck, type ReceiptRecord } from '@sd/records';
import { fmtMoney, fmtPeriod } from '@sd/ui';

export type DriftInput = {
  receipt: ReceiptRecord;
  /** The re-captured page (every visible amount is checked, not only the extracted plan price). */
  capture: CaptureResult | null;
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
  unattributed_amount: 'the page states an amount that Square Deal can\u2019t tie to a plan or to the saved terms',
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

// ── every amount the page states (review #3) ──────────────────────────────────────────────────

export type AmountMention = { amount: Money; quote: string; attribution: 'this_plan' | 'unattributed' } | { foreign: string; quote: string };

const AMOUNT = /(?<![A-Za-z0-9$])\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?!\d)/g;
const escRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Dollar amounts in the re-captured page that may concern the saved plan. A snippet tied to a
 * control (plan card, add-on) counts only for its own control; page-level text is split into
 * clauses and an amount is attributed to the plan named closest before it in its clause. Amounts
 * in a clause that names no plan are unattributed (unless the page has only one plan). Amounts in
 * another currency are reported as such.
 */
export function amountMentions(capture: CaptureResult, offer: Offer, optionId: string): AmountMention[] {
  const option = offer.options.find((o) => o.id === optionId);
  if (!option) return [];
  const labelOf = (evId: string): string => normalizeText(capture.snippets.find((x) => x.evidenceId === evId)?.text ?? '').toLowerCase();
  const myControl = capture.controls.find((c) => c.kind === 'radio' && labelOf(c.labelEvidenceId) === normalizeText(option.label).toLowerCase())?.controlId ?? null;
  const labels = offer.options.map((o) => ({ id: o.id, re: new RegExp(`(?<![\\p{L}\\p{N}])${escRe(normalizeText(o.label))}(?![\\p{L}\\p{N}])`, 'giu') }));
  const out: AmountMention[] = [];
  for (const s of capture.snippets) {
    if (s.visibility !== 'visible') continue;
    if (s.controlId !== undefined && s.controlId !== myControl) continue; // another plan's card or an add-on
    if (capture.controls.some((c) => c.labelEvidenceId === s.evidenceId && c.controlId !== myControl)) continue;
    for (const clause of normalizeText(s.text).split(/(?<=[.;!?])\s+|;\s*/)) {
      const fx = foreignCurrencyTokens(clause, 'USD');
      if (fx.length) { out.push({ foreign: fx.join(', '), quote: clause.slice(0, 300) }); continue; }
      const marks: { at: number; id: string }[] = [];
      for (const l of labels) for (const m of clause.matchAll(l.re)) marks.push({ at: m.index ?? 0, id: l.id });
      for (const m of clause.matchAll(AMOUNT)) {
        const at = m.index ?? 0;
        const before = marks.filter((x) => x.at < at).sort((a, b) => b.at - a.at)[0];
        const owner = s.controlId !== undefined ? optionId : before?.id ?? (marks.length === 0 && offer.options.length === 1 ? optionId : null);
        if (owner !== null && owner !== optionId) continue;
        const minor = BigInt((m[1] ?? '0').replace(/,/g, '')) * 100n + BigInt(m[2] ?? '0');
        out.push({ amount: money('USD', minor), quote: clause.slice(0, 300), attribution: owner === optionId ? 'this_plan' : 'unattributed' });
      }
    }
  }
  return out;
}

/** Every amount the saved terms of this plan state (first payment, follow-on charges, renewal). */
function savedAmounts(r: ReceiptRecord): Set<string> {
  const out = new Set<string>();
  const det = <T>(f: Fact<T>): f is Extract<Fact<T>, { kind: 'observed' | 'derived' }> => f.kind === 'observed' || f.kind === 'derived';
  if (det(r.terms.dueNow)) out.add(r.terms.dueNow.value.minor);
  if (det(r.terms.fixedCharges)) out.add(r.terms.fixedCharges.value.amount.minor);
  if (det(r.terms.recurring)) out.add(r.terms.recurring.value.amount.minor);
  return out;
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
  // Every other amount on the page for this plan (or not tied to any plan) must also match the saved
  // terms; one that differs is a change (this plan) or makes the comparison unresolved (unattributed).
  const known = savedAmounts(r);
  const mentions = input.capture ? amountMentions(input.capture, input.offer, option.id) : [];
  const claimMinors = new Set(prices.map((p) => p.amount.minor));
  const mentionChanged = mentions.filter((m): m is Extract<AmountMention, { amount: Money }> => 'amount' in m && m.attribution === 'this_plan' && !known.has(m.amount.minor) && !claimMinors.has(m.amount.minor));
  const mentionOpen = mentions.filter((m) => 'foreign' in m || (m.attribution === 'unattributed' && !known.has(m.amount.minor) && !claimMinors.has(m.amount.minor)));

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
  const mentionNow = (ms: typeof mentionChanged): DriftView['now'] => ms.map((m) => ({ words: fmtMoney(m.amount), quote: m.quote }))
    .filter((x, i, a) => a.findIndex((y) => y.words === x.words && y.quote === x.quote) === i);
  if (changed.length > 0 || mentionChanged.length > 0) {
    return {
      ...base, verdict: 'price_change_detected', saved, now: [...nowOf(changed), ...mentionNow(mentionChanged)],
      headline: 'Price change detected: the page now shows a different price for this plan than the terms you saved.',
      details: [...several, 'This compares page text only. It is not a charge, and not a statement by the merchant about your account.'],
    };
  }
  const open = checks.filter((c) => c.d.verdict === 'unresolved');
  if (open.length > 0 || mentionOpen.length > 0) {
    const reasons = [...open.flatMap((c) => c.d.reasons), ...(mentionOpen.some((m) => 'foreign' in m) ? ['page_currency_not_usd'] : []), ...(mentionOpen.some((m) => !('foreign' in m)) ? ['unattributed_amount'] : [])];
    const v = unresolved(reasons.filter((x, i, a) => a.indexOf(x) === i), saved, [...nowOf(checks), ...mentionOpen.map((m) => ({ words: 'foreign' in m ? m.foreign : fmtMoney(m.amount), quote: m.quote }))]);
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
