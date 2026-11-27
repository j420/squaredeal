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
import { driftCheck, regionMismatch, savedPriceInEffect, type DriftCheck, type ReceiptRecord } from '@sd/records';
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
  region_unknown: 'the saved terms are for one region and this page does not say which region its price is for',
  saved_region_unknown: 'this page states a region for its price, and the saved record does not say which region it was for',
  different_region: 'the price on this page is for a different region from the saved record',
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
  unattributed_amount: 'the page states an amount that Square Deal can\u2019t tie to this plan alone (no plan named, or another plan named in the same sentence)',
  mention_period_unclear: 'the page states the renewal amount without saying how often it is charged (or with more than one period)',
  unparsed_amount: 'the page states an amount Square Deal can\u2019t read exactly (for example with a decimal comma)',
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

/**
 * this_plan: tied to the saved plan only; unattributed: tied to no plan; other_plan: in a clause that
 * names another plan (or several) — never skipped, always unresolved (re-review R2).
 */
export type AmountMention =
  | {
    amount: Money; quote: string; attribution: 'this_plan' | 'unattributed' | 'other_plan';
    /** Billing period the clause states for its amounts (re-review B2): one unit, 'mixed', or null (none stated). */
    period: 'week' | 'month' | 'year' | 'mixed' | null;
  }
  | { foreign: string; quote: string }
  | { unparsed: string; quote: string };

const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?![\d,.]?\d)`;
/** "$12.99", "US$12.99", "USD 12.99", "12.99 USD" (after NFKC, so a fullwidth "＄" is "$"). */
const AMOUNT_PREFIX = new RegExp(String.raw`(?:(?<![A-Za-z0-9$])(?:US\s?)?\$|\bUSD\s?)\s?` + NUM, 'gi');
const AMOUNT_SUFFIX = new RegExp(String.raw`(?<![\d.,$])` + NUM + String.raw`\s?USD\b`, 'gi');
/** Any number with a decimal part, or a decimal comma ("149,88"). */
const DECIMALISH = /\d+[.,]\d+/;
const MONEY_CUE = /\$|\busd\b|\bdollars?\b|\bprice\b|\bcharge[sd]?\b|\bcost\b|\bfee\b|\bpa(?:y|id)\b|\brenew/i;
/**
 * Billing period of a clause (B2, round-4 D1) — an ALLOWLIST, fail closed. A period is recognised
 * only from one exact phrase: per/every/each/a/an + day|week|month|year, daily, weekly, monthly,
 * yearly, annually, annual, per annum, or /day /wk /week /mo /month /yr /year. The phrase must not
 * be glued to a word or hyphen on the left ("bi-annually", "semi-annually", "12-monthly") and must
 * not follow a multiplier ("twice a year", "2x a year", "two times per year", "every other year",
 * "bi", "semi", a bare number). Once the recognised phrases are removed, ANY other cadence-like token
 * left in the clause (annual*, year*, month*, week*, fortnight*, quarter*, bi-/semi-, twice,
 * times, every other, every N, per N) makes the period 'mixed' → unresolved.
 */
const PERIOD_EXACT = /(?<![\p{L}\p{N}\-‐-―])(?:(?:per|every|each|a|an)\s+(day|week|month|year)|(daily|weekly|monthly|yearly|annually|annual)|(per\s+annum))(?![\p{L}\p{N}\-‐-―])|\/\s?(day|wk|week|mo|month|yr|year)(?![\p{L}\p{N}])/giu;
const MULTIPLIER_BEFORE = /(?:\btwice|\bthrice|\btimes|\b\d+\s*x|\bx|\bevery\s+other|\bbi|\bsemi|(?<![$.,\d])\b\d+|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))\s*[-‐-―]?\s*$/i;
const CADENCE_LEFTOVER = /(?:\b|[-‐-―])(?:annual\w*|annum|year\w*|yr|month\w*|mo|week\w*|wk|daily|fortnight\w*|quarter\w*|bi[-‐-―]?(?:annual|ennial|month|week|year)\w*|semi[-‐-―]?(?:annual|month|week|year)\w*|twice|thrice|times|every\s+other|every\s+\d+|per\s+\d+)\b/i;
/** Round-5 hardening: other ways a clause can split or multiply a charge — any match → 'mixed'. */
const NUM_OR_WORD = '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|each|every|per)';
const SPLIT_CHARGE = new RegExp([
  `\\b${NUM_OR_WORD}\\s+(?:seasons?|terms?|semesters?|instal{1,2}ments?|payments?)\\b`,
  '[×x]\\s*\\d', '\\d\\s*[×x]\\b',
  '\\bper\\s+(?:seat|user|device|person|profile|licen[cs]e|member|account)s?\\b',
  `\\bin\\s+${NUM_OR_WORD}\\s+(?:\\w+\\s+)?(?:payments?|instal{1,2}ments?)\\b`,
].join('|'), 'i');
const MONTH_NAME = /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b/gi;
const unitOf = (w: string): 'day' | 'week' | 'month' | 'year' => {
  const x = w.toLowerCase().replace(/\s+/g, ' ');
  if (x === 'day' || x === 'daily') return 'day';
  if (x === 'week' || x === 'wk' || x === 'weekly') return 'week';
  if (x === 'month' || x === 'mo' || x === 'monthly') return 'month';
  return 'year';
};
export function clausePeriod(clause: string): 'week' | 'month' | 'year' | 'mixed' | null {
  const text = normalizeText(normalizeText(clause.normalize('NFKC')).replace(/\p{Cf}/gu, ''));
  if (SPLIT_CHARGE.test(text)) return 'mixed';
  // Two or more DIFFERENT month names ("in January and July"); a date repeated ("3 Dec 2026 … 3 Dec 2027") is one.
  if (new Set((text.match(MONTH_NAME) ?? []).map((m) => m.toLowerCase().slice(0, 3))).size >= 2) return 'mixed';
  const units = new Set<string>();
  let rest = '';
  let last = 0;
  for (const m of text.matchAll(PERIOD_EXACT)) {
    const at = m.index ?? 0;
    if (MULTIPLIER_BEFORE.test(text.slice(Math.max(0, at - 24), at))) return 'mixed';
    units.add(unitOf(m[1] ?? m[2] ?? m[3] ?? m[4] ?? ''));
    rest += `${text.slice(last, at)} `;
    last = at + m[0].length;
  }
  rest += text.slice(last);
  // Durations ("within 72 hours", "7-day trial", "first 3 months") use the same words: a clause that
  // carries an amount and any other cadence-like token cannot be read as one billing period.
  if (CADENCE_LEFTOVER.test(rest.replace(/\b\d+[-‐-―]day\b/gi, ' '))) return 'mixed';
  if (units.size > 1 || units.has('day')) return 'mixed';
  const u = [...units][0];
  return u === 'week' || u === 'month' || u === 'year' ? u : null;
}
/** Amounts written as words or bare integers next to a money word (B3): never read, never ignored. */
const NUMBER_WORD = '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)';
const WORD_AMOUNT = new RegExp(`\\b${NUMBER_WORD}(?:[\\s-]+(?:and[\\s-]+)?${NUMBER_WORD})*[\\s-]+(?:dollars?|cents?|bucks|usd)\\b`, 'i');
const INT_AMOUNT = /\b\d+\s*(?:dollars?|cents?|bucks|usd)\b|\b(?:charged|charge|charges|pay|pays|paid|costs?|price|fee|renews? at|billed)\s+(?:of\s+|at\s+|is\s+)?\d+\b(?![.,]\d)(?!\s*(?:hours?|days?|weeks?|months?|years?|%))/i;
const escRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Amounts in the re-captured page that may concern the saved plan. A snippet tied to ANOTHER plan's
 * own card control (or an add-on) is skipped; nothing else is. Page-level text is split into
 * clauses: a clause naming only the saved plan owns its amounts; a clause naming another plan (or
 * several, in quotes or not) makes its amounts unresolved; a clause naming no plan is unattributed
 * (unless the page has only one plan). Other currencies and numbers that cannot be read exactly
 * (decimal comma, a decimal number near a money word that is not a recognised amount) are reported.
 */
export function amountMentions(capture: CaptureResult, offer: Offer, optionId: string): AmountMention[] {
  const option = offer.options.find((o) => o.id === optionId);
  if (!option) return [];
  const labelOf = (evId: string): string => normalizeText(capture.snippets.find((x) => x.evidenceId === evId)?.text ?? '').toLowerCase();
  const myControl = capture.controls.find((c) => c.kind === 'radio' && labelOf(c.labelEvidenceId) === normalizeText(option.label).toLowerCase())?.controlId ?? null;
  const labels = offer.options.map((o) => ({ id: o.id, re: new RegExp(`(?<![\\p{L}\\p{N}])${escRe(normalizeText(o.label))}(?![\\p{L}\\p{N}])`, 'iu') }));
  const out: AmountMention[] = [];
  for (const s of capture.snippets) {
    if (s.visibility !== 'visible') continue;
    if (s.controlId !== undefined && s.controlId !== myControl) continue; // another plan's own card, or an add-on
    if (capture.controls.some((c) => c.labelEvidenceId === s.evidenceId && c.controlId !== myControl)) continue;
    for (const raw of normalizeText(s.text.normalize('NFKC')).split(/(?<=[.;!?])\s+|;\s*/)) {
      const clause = raw.trim();
      if (!clause) continue;
      const quote = clause.slice(0, 300);
      const fx = foreignCurrencyTokens(clause, 'USD');
      if (fx.length) { out.push({ foreign: fx.join(', '), quote }); continue; }
      const named = new Set(labels.filter((l) => l.re.test(clause)).map((l) => l.id));
      const others = [...named].some((id) => id !== optionId);
      const attribution: 'this_plan' | 'unattributed' | 'other_plan' = s.controlId !== undefined ? 'this_plan'
        : others ? 'other_plan' : named.has(optionId) || offer.options.length === 1 ? 'this_plan' : 'unattributed';
      let rest = clause;
      // Plan names ("Plus monthly", "Annual") are not billing-period cues.
      const period = clausePeriod(labels.reduce((c, l) => c.replace(new RegExp(l.re.source, 'giu'), ' '), clause));
      for (const re of [AMOUNT_PREFIX, AMOUNT_SUFFIX]) {
        for (const m of clause.matchAll(re)) {
          const minor = BigInt((m[1] ?? '0').replace(/,/g, '')) * 100n + BigInt(m[2] ?? '0');
          out.push({ amount: money('USD', minor), quote, attribution, period });
          rest = rest.replace(m[0], ' ');
        }
      }
      // Anything number-like left near a money word could be an amount Square Deal can't read exactly:
      // decimals, a decimal comma, integers next to "dollars"/"charged"…, or amounts in words (B3).
      const left = DECIMALISH.exec(rest) ?? /\d+,\d{2}(?!\d)/.exec(rest) ?? INT_AMOUNT.exec(rest) ?? WORD_AMOUNT.exec(rest);
      if (left && (MONEY_CUE.test(clause) || /dollars?|cents?|bucks/i.test(left[0]))) out.push({ unparsed: left[0], quote });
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

function periodUnit(d: Duration): 'week' | 'month' | 'year' | null {
  if (d.unit === 'calendar_year' && d.n === 1) return 'year';
  if (d.unit === 'calendar_month' && d.n === 1) return 'month';
  if (d.unit === 'calendar_day' && d.n === 7) return 'week';
  return null;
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
  // F16: a page for another (or an unstated) region is never compared, not even its loose amount mentions.
  const region = regionMismatch(r.scope.region ?? null, input.offer.scope.region || null);
  if (region !== null) return unresolved([region]);
  const { prices, period } = statedPrices(input, option.id);
  if (prices.length === 0) return unresolved(['observed_price_not_determinate']);
  // Every other amount on the page for this plan (or not tied to any plan) must also match the saved
  // terms; one that differs is a change (this plan) or makes the comparison unresolved (unattributed).
  const known = savedAmounts(r);
  const mentions = input.capture ? amountMentions(input.capture, input.offer, option.id) : [];
  const claimMinors = new Set(prices.map((p) => p.amount.minor));
  // B2: a mention of the saved renewal amount must state the saved billing period. A different period
  // is a change; no period or several periods (where the saved terms have one) is unresolved.
  const savedRec = r.terms.recurring.kind === 'observed' || r.terms.recurring.kind === 'derived' ? r.terms.recurring.value : null;
  const savedUnit = savedRec ? periodUnit(savedRec.period) : null;
  const renewalMinors = new Set([...(savedRec ? [savedRec.amount.minor] : [])]);
  const periodChanged = mentions.filter((m): m is Extract<AmountMention, { amount: Money }> => 'amount' in m && m.attribution !== 'other_plan'
    && renewalMinors.has(m.amount.minor) && savedUnit !== null && m.period !== null && m.period !== 'mixed' && m.period !== savedUnit);
  const periodOpen = mentions.filter((m): m is Extract<AmountMention, { amount: Money }> => 'amount' in m && m.attribution !== 'other_plan'
    && renewalMinors.has(m.amount.minor) && savedUnit !== null && (m.period === null || m.period === 'mixed'));
  const mentionChanged = mentions.filter((m): m is Extract<AmountMention, { amount: Money }> => 'amount' in m && m.attribution === 'this_plan' && !known.has(m.amount.minor) && !claimMinors.has(m.amount.minor));
  const mentionOpen = mentions.filter((m) => !('amount' in m) || m.attribution === 'other_plan'
    || (m.attribution === 'unattributed' && !known.has(m.amount.minor) && !claimMinors.has(m.amount.minor)));

  const checks = prices.map((p) => ({
    p,
    d: driftCheck({
      merchantKey: input.merchantKey, planId: r.scope.planId, region: input.offer.scope.region || null, observedAt: comparedAt, period,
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
  if (changed.length === 0 && mentionChanged.length === 0 && periodChanged.length > 0) {
    return {
      ...base, verdict: 'price_change_detected', saved,
      now: periodChanged.map((m) => ({ words: `${fmtMoney(m.amount)} every ${m.period ?? '?'}`, quote: m.quote })).filter((x, i, a) => a.findIndex((y) => y.quote === x.quote) === i),
      headline: 'Change detected: the page now shows a different billing period for this plan than the terms you saved.',
      details: [...several, 'This compares page text only. It is not a charge, and not a statement by the merchant about your account.'],
    };
  }
  if (changed.length > 0 || mentionChanged.length > 0) {
    return {
      ...base, verdict: 'price_change_detected', saved, now: [...nowOf(changed), ...mentionNow(mentionChanged)],
      headline: 'Price change detected: the page now shows a different price for this plan than the terms you saved.',
      details: [...several, 'This compares page text only. It is not a charge, and not a statement by the merchant about your account.'],
    };
  }
  const open = checks.filter((c) => c.d.verdict === 'unresolved');
  if (open.length > 0 || mentionOpen.length > 0 || periodOpen.length > 0) {
    const reasons = [...open.flatMap((c) => c.d.reasons),
      ...(periodOpen.length ? ['mention_period_unclear'] : []),
      ...(mentionOpen.some((m) => 'foreign' in m) ? ['page_currency_not_usd'] : []),
      ...(mentionOpen.some((m) => 'unparsed' in m) ? ['unparsed_amount'] : []),
      ...(mentionOpen.some((m) => 'amount' in m) ? ['unattributed_amount'] : [])];
    const words = (m: AmountMention): string => ('foreign' in m ? m.foreign : 'unparsed' in m ? m.unparsed : fmtMoney(m.amount));
    const v = unresolved(reasons.filter((x, i, a) => a.indexOf(x) === i), saved, [...nowOf(checks), ...[...mentionOpen, ...periodOpen].map((m) => ({ words: words(m), quote: m.quote }))]);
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
