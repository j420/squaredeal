/**
 * Deterministic re-derivation of every proposal field FROM ITS QUOTE (F21 local half).
 *
 * The same tables drive the rules extractor (which proposes) and the validator (which checks a
 * model's proposal). A stated value is accepted only if the cited quote, by itself, yields exactly
 * that value. Consequences:
 *  - a model can never introduce a number that is not written in the cited text;
 *  - an enum is accepted only if the quote contains the keyword(s) for that value and none for a
 *    competing value (negations and mixed wording → rejected, never guessed);
 *  - units are never converted (business days / days are NOT hours; "1 month" is NOT 30 days).
 *
 * Keyword tables are English-only (H scope: English USD checkouts). Anything else → not_stated.
 */
import { Temporal } from '@sd/domain';
import { amountText, lc, moneyTokens, NUM, parseCount } from './text.js';

export type Derived<T> = { ok: true; value: T } | { ok: false; reason: string };
const ok = <T>(value: T): Derived<T> => ({ ok: true, value });
const no = <T>(reason: string): Derived<T> => ({ ok: false, reason });

export type Period = 'week' | 'month' | 'year' | 'one_time';
export type OptionField = 'dueNow' | 'trialDays' | 'recurringAmount' | 'recurringPeriod' | 'fixedChargeCount' | 'fixedChargeAmount' | 'quantity' | 'extraFeesIncluded';
export type CancelField = 'effectiveOn' | 'processingMaxHours' | 'accessEnd' | 'deadline';
export type AddOnField = 'addOnAmount' | 'addOnOptional';
export type FieldId = OptionField | CancelField | AddOnField;

// ── shared vocabularies ──────────────────────────────────────────────────────────────────────
const UNIT = '(?:boxes|box|deliveries|delivery|shipments|shipment|meal kits|meal kit|kits|kit|items|item|bottles|bottle|packs|pack)';
/** A mandatory follow-on series ("2 more boxes"). Such text is never an open-ended recurrence. */
const FIXED_SERIES_RE = new RegExp(`\\b(?:${NUM}\\s+(?:more|additional|further|subsequent)|then\\s+${NUM})\\s+${UNIT}\\b`, 'g');
/** Reference/discount prices are never the amount charged. */
const DISCOUNT_RE = /\b(save|saving|off|discount|was|regularly|reg\.|normally|compare at|value)\b/;
/** Bounds and qualifiers that make an amount not the amount charged ("Starting at", "+ tax"). */
const AMOUNT_BOUND_RE = /\b(?:starting at|from|up to|as low as|at least|minimum|excl(?:uding|\.)?)\b|\+\s*tax|\bplus (?:tax|vat|shipping)\b/;
/** "One-time" that describes something other than the purchase (a setup fee, a login code). */
const ONE_TIME_OTHER_NOUN_RE = /\b(?:fee|fees|setup|set-up|activation|code|codes|password|passcode|pin|login|verification|link)\b/;

const PERIOD_RE: Readonly<Record<Exclude<Period, 'one_time'>, RegExp>> = {
  year: /\/\s?(?:yr|year)\b|\bper (?:yr|year)\b|\ba year\b|\bannually\b|\byearly\b|\b(?:every|each) year\b|\bannual (?:plan|membership|subscription|billing|fee)\b/,
  month: /\/\s?mo(?:nth)?\b|\bper month\b|\ba month\b|\bmonthly\b|\b(?:every|each) month\b/,
  week: /\/\s?(?:wk|week)\b|\bper week\b|\ba week\b|\bweekly\b|\b(?:every|each) week\b/,
};
/** One-time purchase: no further charges of any kind are part of this option. */
const ONE_TIME_PURCHASE_RE = /\bone-time\b|\bone time\b|\bsingle (?:payment|purchase)\b|\bno subscription\b|\bnot a subscription\b/;
/** No open-ended recurrence (a fixed series may still exist). */
const NO_RENEWAL_RE = /\bdoes not renew\b|\bdoesn't renew\b|\bwill not renew\b|\bwon't renew\b|\bno (?:automatic |auto-)?renewal\b|\bplan ends after\b|\bends after the\b|\bno recurring\b/;
/** Wording that ties a period word to a charge (so "delivered weekly" alone is not a price period). */
const CHARGE_CONTEXT_RE = /\$|\busd\b|\brenew|\bbilled\b|\bcharged?\b|\bmembership\b|\bsubscription\b|\bplan\b/;
const DUE_NOW_RE = /\bdue today\b|\bdue now\b|\btoday\b|\bpay now\b|\bcharged now\b|\btotal due\b|\bfirst box\b|\bfirst delivery\b|\bfirst month\b|\bone-time\b|\bone time\b|\bupfront\b/;

export function periodsIn(q: string): Set<Period> {
  const t = lc(q);
  const s = new Set<Period>();
  for (const [p, re] of Object.entries(PERIOD_RE) as [Exclude<Period, 'one_time'>, RegExp][]) if (re.test(t)) s.add(p);
  if ((ONE_TIME_PURCHASE_RE.test(t) || NO_RENEWAL_RE.test(t)) && !ONE_TIME_OTHER_NOUN_RE.test(t)) s.add('one_time');
  return s;
}
export const isOneTimePurchaseQuote = (q: string): boolean => { const t = lc(q); return ONE_TIME_PURCHASE_RE.test(t) && !ONE_TIME_OTHER_NOUN_RE.test(t); };

/**
 * Recurrence wording the period table does NOT parse (review C1). While any of it is visible, an
 * "evidenced absence" of recurrence / minimum term / exit fee is not trusted.
 */
const UNPARSED_RECURRENCE_RE = /\bevery (?:\d+|two|three|four|six|other) (?:days?|weeks?|months?|years?)\b|\bquarterly\b|\bbi-?weekly\b|\bbi-?monthly\b|\bsemi-?annual(?:ly)?\b|\bper quarter\b|\buntil you cancel\b|\bweeks? apart\b|\bauto-?renew/;
export const hasUnparsedRecurrence = (text: string): boolean => UNPARSED_RECURRENCE_RE.test(lc(text));
export const hasFixedSeries = (q: string): boolean => new RegExp(FIXED_SERIES_RE.source).test(lc(q));

function singleAmount(q: string): Derived<string> {
  const t = lc(q);
  if (DISCOUNT_RE.test(t)) return no('discount_or_reference_price_in_quote');
  if (AMOUNT_BOUND_RE.test(t)) return no('bounded_or_qualified_amount');
  const { amounts, invalid } = moneyTokens(q);
  if (invalid) return no('unparseable_amount_in_quote');
  const distinct = [...new Set(amounts.map((a) => a.minor))];
  if (distinct.length === 0) return no('no_amount_in_quote');
  if (distinct.length > 1) return no('multiple_amounts_in_quote');
  const first = amounts[0];
  return first ? ok(amountText(first)) : no('no_amount_in_quote');
}

function distinctCounts(t: string, re: RegExp): number[] {
  const out = new Set<number>();
  for (const m of t.matchAll(new RegExp(re.source, 'g'))) {
    const tok = m.slice(1).find((g) => g !== undefined && parseCount(g) !== null);
    const n = tok === undefined ? null : parseCount(tok);
    if (n !== null) out.add(n);
  }
  return [...out];
}

function oneEnum<T extends string>(t: string, table: Readonly<Record<T, RegExp[]>>, reasonNone: string): Derived<T> {
  const hits = (Object.keys(table) as T[]).filter((k) => table[k].some((re) => re.test(t)));
  if (hits.length === 0) return no(reasonNone);
  if (hits.length > 1) return no('mixed_keywords_in_quote');
  const v = hits[0];
  return v === undefined ? no(reasonNone) : ok(v);
}

// ── option fields ────────────────────────────────────────────────────────────────────────────
export function deriveDueNow(q: string): Derived<string> {
  const t = lc(q);
  if (!DUE_NOW_RE.test(t)) return no('no_due_now_wording');
  if (hasFixedSeries(t)) return no('fixed_series_wording');
  const periods = periodsIn(t);
  periods.delete('one_time');
  if (periods.size > 0 && !/\bdue today\b|\bdue now\b|\btoday\b|\btotal due\b/.test(t)) return no('recurring_price_wording');
  return singleAmount(q);
}

export function deriveTrialDays(q: string): Derived<number> {
  const t = lc(q);
  if (/\bno (?:free )?trial\b|\bwithout (?:a )?(?:free )?trial\b/.test(t)) return no('negated_trial');
  if (/\b(?:business|working) days?\b/.test(t)) return no('business_days_not_calendar_days');
  // "free for 30 days" / "7 days free" only count with trial wording ("Shipping is free for 30 days" is not a trial).
  const trialWord = /\btrial\b|\btry\b/.test(t);
  const res = [
    new RegExp(`\\b${NUM}[- ]day (?:free )?trial\\b`),
    new RegExp(`\\bfree trial of ${NUM} days?\\b`),
    ...(trialWord ? [new RegExp(`\\b${NUM} days? (?:for )?free\\b`), new RegExp(`\\bfree for ${NUM} days?\\b`), new RegExp(`\\b${NUM}[- ]day free\\b`)] : []),
  ];
  const vals = new Set<number>();
  for (const re of res) for (const v of distinctCounts(t, re)) vals.add(v);
  if (vals.size === 0) return no('no_trial_length_in_days');
  if (vals.size > 1) return no('multiple_trial_lengths');
  const v = [...vals][0] ?? -1;
  return v >= 0 && v <= 366 ? ok(v) : no('trial_length_out_of_range');
}

export function deriveRecurringPeriod(q: string): Derived<Period> {
  const t = lc(q);
  const ps = periodsIn(t);
  if (ps.size === 0) return no('no_period_wording');
  if (ps.size > 1) return no('mixed_period_wording');
  const p = [...ps][0];
  if (p === undefined) return no('no_period_wording');
  if (p !== 'one_time') {
    if (hasFixedSeries(t)) return no('fixed_series_wording');
    if (!CHARGE_CONTEXT_RE.test(t)) return no('period_without_charge_context');
  }
  return ok(p);
}

export function deriveRecurringAmount(q: string): Derived<string> {
  const t = lc(q);
  if (hasFixedSeries(t)) return no('fixed_series_wording');
  const p = deriveRecurringPeriod(q);
  if (!p.ok) return no(p.reason);
  if (p.value === 'one_time') return no('one_time_wording');
  return singleAmount(q);
}

export function deriveFixedChargeCount(q: string): Derived<number> {
  const t = lc(q);
  const vals = distinctCounts(t, FIXED_SERIES_RE);
  if (vals.length === 0) return no('no_fixed_series_count');
  if (vals.length > 1) return no('multiple_series_counts');
  const v = vals[0] ?? -1;
  return v >= 0 && v <= 52 ? ok(v) : no('series_count_out_of_range');
}

export function deriveFixedChargeAmount(q: string): Derived<string> {
  const t = lc(q);
  if (!hasFixedSeries(t)) return no('no_fixed_series_wording');
  if (!new RegExp(`\\beach\\b|\\bper ${UNIT}\\b|\\ba ${UNIT}\\b`).test(t)) return no('series_amount_not_per_charge');
  return singleAmount(q);
}

export type Cadence = { unit: 'day' | 'month'; n: number };
/** Cadence of a fixed series, from the cited series wording only ("weekly", "every 2 weeks", "two weeks apart"). */
export function deriveSeriesCadence(q: string): Derived<Cadence> {
  const t = lc(q);
  const found = new Map<string, Cadence>();
  const add = (c: Cadence): void => { found.set(`${c.unit}:${c.n}`, c); };
  if (/\bweekly\b|\b(?:every|each|per|a) week\b/.test(t)) add({ unit: 'day', n: 7 });
  if (/\bmonthly\b|\b(?:every|each|per|a) month\b/.test(t)) add({ unit: 'month', n: 1 });
  for (const m of t.matchAll(new RegExp(`\\bevery ${NUM} weeks\\b|\\b${NUM} weeks apart\\b|\\b${NUM}[- ]week intervals?\\b`, 'g'))) {
    const n = parseCount(m[1] ?? m[2] ?? m[3] ?? '');
    if (n !== null && n > 0 && n <= 52) add({ unit: 'day', n: 7 * n });
  }
  for (const m of t.matchAll(new RegExp(`\\bevery ${NUM} months\\b`, 'g'))) {
    const n = parseCount(m[1] ?? '');
    if (n !== null && n > 0 && n <= 24) add({ unit: 'month', n });
  }
  if (found.size === 0) return no('no_cadence_wording');
  if (found.size > 1) return no('mixed_cadence');
  const c = [...found.values()][0];
  return c ? ok(c) : no('no_cadence_wording');
}

/**
 * The cadence phrases `deriveSeriesCadence` parses that `UNPARSED_RECURRENCE_RE` would otherwise flag
 * ("every 2 weeks", "two weeks apart", "two-week intervals"). Used only to blank those phrases inside
 * a quote that was consumed as the cadence of an evidenced finite series (SP-2); any other recurrence
 * wording in the same quote ("until you cancel") still counts.
 */
export function stripSeriesCadence(q: string): string {
  return q.replace(new RegExp(`\\bevery ${NUM} (?:weeks?|months?)\\b|\\b${NUM} weeks? apart\\b|\\b${NUM}[- ]weeks? intervals?\\b`, 'gi'), ' ');
}

/** Wording that ties a cadence statement to a delivery/charge series ("Boxes ship every 2 weeks"). */
export const SERIES_CONTEXT_RE = new RegExp(`\\b${UNIT}\\b|\\b(?:ship|ships|shipped|shipping|deliver|delivers|delivered|arrive|arrives)\\b`);

/** A UTC instant stated to the minute: "[Thu] 3 Dec 2026, 17:41 UTC" (no offsets, no other zones). */
const MONTH_IDX: Readonly<Record<string, number>> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const UTC_INSTANT = String.raw`(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,? )?(\d{1,2}) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*,? (\d{4}),? (?:at )?(\d{1,2}):(\d{2}) utc\b(?!\s*[+\-−]\s*\d)`;
function toInstant(m: RegExpMatchArray, at: number): string | null {
  const [d, mon, y, hh, mm] = [Number(m[at]), MONTH_IDX[m[at + 1] ?? ''] ?? 0, Number(m[at + 2]), Number(m[at + 3]), Number(m[at + 4])];
  if (!(mon >= 1 && y >= 2000 && y <= 2099)) return null;
  try {
    return Temporal.PlainDateTime.from({ year: y, month: mon, day: d, hour: hh, minute: mm }, { overflow: 'reject' })
      .toZonedDateTime('UTC').toInstant().toString({ smallestUnit: 'second' });
  } catch { return null; }
}

/** Every UTC instant in a quote, in order; null when any of them is not a real date/time. */
export function instantsIn(q: string): string[] | null {
  const out: string[] = [];
  for (const m of lc(q).matchAll(new RegExp(UTC_INSTANT, 'g'))) { const i = toInstant(m, 1); if (i === null) return null; out.push(i); }
  return out;
}

/**
 * Absolute end of a free trial stated to the minute in UTC ("Your free 7-day trial ends on Thu 3 Dec
 * 2026, 17:41 UTC"). Date-only or zone-less wording is not an instant → not derived (SP-4).
 */
export function deriveTrialEndInstant(q: string): Derived<string> {
  const t = lc(q);
  if (/\bno (?:free )?trial\b/.test(t)) return no('negated_trial');
  const vals = new Set<string>();
  for (const m of t.matchAll(new RegExp(String.raw`\btrial (?:period )?(?:ends|finishes|expires|will end) (?:on )?` + UTC_INSTANT, 'g'))) {
    const i = toInstant(m, 1);
    if (i === null) return no('invalid_trial_end');
    vals.add(i);
  }
  if (vals.size === 0) return no('no_trial_end_instant');
  if (vals.size > 1) return no('multiple_trial_ends');
  return ok([...vals][0] as string);
}

/** "Each is charged on its ship date" / "We charge each one on the date it ships" (SP-2: series charge dates = ship dates). */
export function chargedOnShipDate(q: string): boolean {
  const t = lc(q);
  if (/\bnot\b|n't\b|\bnever\b/.test(t)) return false;
  return /\beach (?:box |one |delivery )?is (?:charged|billed) on (?:its|the) (?:ship(?:ping)?|delivery) date\b|\b(?:charge|bill)s? (?:each one|each box|each delivery|it) on the (?:date|day) (?:it|each one|the box) (?:ships|is shipped|is delivered)\b|\b(?:charged|billed) (?:on|when) (?:it|each box|each one) (?:ships|is shipped)\b/.test(t);
}

export function deriveQuantity(q: string): Derived<number> {
  const t = lc(q);
  const re = new RegExp(`\\b(then\\s+)?${NUM}\\s+(more\\s+|additional\\s+|extra\\s+|further\\s+|other\\s+)?${UNIT}\\b`, 'g');
  const vals = new Set<number>();
  for (const m of t.matchAll(re)) {
    if (m[1] !== undefined || m[3] !== undefined) continue; // "2 more boxes" / "then 2 boxes" count a series, not the total
    const n = parseCount(m[2] ?? '');
    if (n !== null) vals.add(n);
  }
  if (vals.size === 0) return no('no_quantity_wording');
  if (vals.size > 1) return no('multiple_quantities');
  const v0 = [...vals][0] ?? -1;
  return v0 >= 0 && v0 <= 1000 ? ok(v0) : no('quantity_out_of_range');
}
export function deriveExtraFeesIncluded(q: string): Derived<boolean> {
  const t = lc(q);
  const excluded = /\b(?:plus|\+)\s*(?:shipping|delivery|tax(?:es)?)\b|\b(?:shipping|delivery|tax(?:es)?|fees?)\b[^.]{0,30}\b(?:not included|extra|calculated|added|excluded|additional|apply|applies)\b|\bexcluding\b|\bexcludes?\b/.test(t);
  const included = /\btax(?:es)?\s+(?:and|&)\s+(?:delivery|shipping|fees)\s+(?:are |is )?included\b|\b(?:shipping|delivery)\s+(?:and|&)\s+tax(?:es)?\s+(?:are |is )?included\b|\b(?:including|includes) (?:all )?tax(?:es)? and (?:delivery|shipping|fees)\b|\ball tax(?:es)? and fees (?:are )?included\b/.test(t);
  if (excluded && included) return no('mixed_fee_wording');
  if (excluded) return ok(false);
  if (included) return ok(true);
  return no('no_fee_inclusion_wording');
}

// ── cancellation fields ──────────────────────────────────────────────────────────────────────
export function deriveEffectiveOn(q: string): Derived<'request' | 'completion'> {
  const t = lc(q);
  if (/\b(?:not|n't) (?:be )?(?:effective|take effect|takes effect) immediately\b|(?:\bnot|n't) immediately\b|\b(?:isn't|is not|doesn't|does not|won't|will not) (?:be )?(?:effective|take effect)\b/.test(t)) {
    return /\bprocess|\bcomplet/.test(t) ? ok('completion') : no('negated_effective_wording');
  }
  return oneEnum(t, {
    completion: [
      /\b(?:takes? effect|effective|becomes? effective)\b[^.]{0,40}\b(?:when|once|after|upon)\b[^.]{0,40}\b(?:process(?:ed|ing)?|complete[sd]?|completion)\b/,
      /\buntil (?:processing is complete|we (?:have )?process(?:ed)? it|it (?:is|has been) processed)\b/,
    ],
    request: [
      /\b(?:takes? effect|effective|is effective)\s+(?:immediately|right away|at once)\b/,
      /\b(?:effective|takes? effect)\b[^.]{0,30}\b(?:upon|on|when|as soon as)\s+(?:your )?(?:request|you (?:request|cancel|submit))\b/,
      // Store wording: "takes effect at the time we receive your request", "on the date you submit your request".
      /\b(?:takes? effect|becomes? effective|is effective)\b[^.]{0,20}\b(?:at the (?:time|moment)|on the (?:date|day)|when|as soon as)\b[^.]{0,20}\b(?:we receive|you submit|you send|you make)\b[^.]{0,15}\brequest\b/,
    ],
  }, 'no_effective_wording');
}

export function deriveProcessingMaxHours(q: string): Derived<number> {
  const t = lc(q);
  if (!/\bcancel/.test(t)) return no('no_cancellation_context');
  if (/\brefund|\border|\bshipping\b|\bdeliver/.test(t)) return no('not_cancellation_processing');
  if (/\b(?:business|working) days?\b/.test(t)) return no('business_days_not_hours');
  const hoursRe = new RegExp(`\\b(?:within|up to|no more than|at most|in up to|in no more than|no later than)\\s+${NUM}\\s*(?:hours|hour|hrs|hr|h)\\b`, 'g');
  const vals = distinctCounts(t, hoursRe);
  if (vals.length === 0) {
    if (new RegExp(`\\b${NUM}\\s+(?:calendar )?days?\\b`).test(t)) return no('days_not_hours');
    return no('no_hour_bound');
  }
  if (vals.length > 1) return no('multiple_hour_bounds');
  const v = vals[0] ?? -1;
  return v >= 0 && v <= 2160 ? ok(v) : no('hours_out_of_range');
}

export function deriveAccessEnd(q: string): Derived<'on_request' | 'on_completion' | 'at_period_end'> {
  const t = lc(q);
  const r = oneEnum(t, {
    at_period_end: [
      /\b(?:keep|retain|continue to have|still have|have) (?:full )?access\b[^.]{0,30}\b(?:until|through|till|to) the end of\b/,
      /\baccess (?:continues|remains)\b[^.]{0,30}\buntil the end of\b/,
      /\baccess (?:continues|remains)\b[^.]{0,20}\buntil\b[^.]{0,50}\b(?:period|trial|term)\b[^.]{0,5}\bends\b/,
    ],
    on_request: [
      /\baccess ends (?:immediately )?(?:when|as soon as|once) you (?:cancel|request)\b/,
      /\b(?:lose|end) access immediately\b/,
      /\baccess ends immediately\b/,
      /\baccess (?:ends|stops)\b[^.]{0,10}\b(?:as soon as|when|once|at the moment|the moment)\b[^.]{0,10}\byou (?:submit|send|make|request|cancel)\b/,
      /\baccess (?:ends|stops) (?:right away|immediately|at once)\b/,
    ],
    on_completion: [
      /\baccess (?:ends|stops) (?:when|once) (?:your )?(?:cancellation|processing) (?:is )?(?:complete|completed|processed)\b/,
      /\baccess (?:ends|stops) (?:when|once) we process\b/,
    ],
  }, 'no_access_wording');
  if (r.ok && /\bnot\b|n't\b|\bnever\b/.test(t)) return no('negated_access_wording');
  return r;
}

export function deriveDeadline(q: string): Derived<'before_trial_end' | 'before_renewal'> {
  const t = lc(q);
  if (!/\bcancel/.test(t)) return no('no_cancellation_context');
  if (/\bno need\b|\b(?:don't|do not|cannot|can't) (?:need to )?cancel\b/.test(t)) return no('negated_deadline_wording');
  // Store wording across two sentences: "Your free 7-day trial ends on 3 Dec 2026. Unless you cancel before then, …"
  if (/\btrial (?:ends|finishes|expires) on\b[^.]{0,40}\.\s*(?:unless you cancel|if you (?:have not|haven't) cancell?ed) before then\b/.test(t)) {
    return /\bbefore (?:your|the) (?:next )?(?:renewal|billing date)\b/.test(t) ? no('mixed_keywords_in_quote') : ok('before_trial_end');
  }
  return oneEnum(t, {
    before_trial_end: [/\bbefore (?:your|the) (?:free )?trial (?:ends|expires|period ends)\b|\bbefore the end of (?:your|the) (?:free )?trial\b/],
    before_renewal: [/\bbefore (?:your|the) (?:next )?(?:renewal|renewal date|billing date|next charge)\b/],
  }, 'no_deadline_wording');
}

// ── merchant time zone (offer scope) ─────────────────────────────────────────────────────────
/**
 * Only an explicit statement that the page's times are UTC is recognised ("All times are UTC",
 * "Times shown in UTC"). Named local zones, offsets and abbreviations (EST, IST, …) are ambiguous
 * or not IANA ids → not derived (the zone stays unevidenced; the engine reports a scope.zone gap).
 */
export function deriveZone(q: string): Derived<string> {
  const t = lc(q);
  if (/\b(?:not|never|except|unless)\b/.test(t)) return no('negated_zone_wording');
  // Only page-wide statements: no offsets (UTC+5:30), no scoped nouns ("Support times", "for UK orders only").
  if (/\butc\s*[+\-−]\s*\d/.test(t)) return no('utc_offset_not_utc');
  if (/\b(?:support|delivery|deliveries|shipping|office|opening|business|service|for|only)\b/.test(t)) return no('scoped_zone_wording');
  // "All dates and times on this page are in UTC." (fictional store wording) — whole-page scope only.
  if (/\ball (?:dates and times|times and dates)(?: (?:on|shown on) this page)? are (?:shown |given )?in utc\b/.test(t)) return ok('UTC');
  if (/\b(?:all )?(?:times|dates|deadlines|times and dates)(?: and dates)? (?:are |are shown |shown |are given |given )?in utc\b|\ball (?:times|dates|times and dates|deadlines) are utc\b/.test(t)) return ok('UTC');
  return no('no_zone_wording');
}

// ── add-ons ──────────────────────────────────────────────────────────────────────────────────
export const deriveAddOnAmount = (q: string): Derived<string> => singleAmount(q);

export function deriveAddOnOptional(q: string): Derived<boolean> {
  const t = lc(q);
  const negOpt = /\bnot optional\b/.test(t);
  const req = negOpt || /\brequired\b|\bmandatory\b/.test(t);
  const opt = !negOpt && /\boptional\b/.test(t);
  if (req && opt) return no('mixed_optional_wording');
  if (opt) return ok(true);
  if (req) return ok(false);
  return no('no_optional_wording');
}

/** How an add-on is charged, from its own label. null → not evidenced. */
export function deriveAddOnAppliesTo(q: string): 'due_now' | 'each_charge' | null {
  const t = lc(q);
  const each = /\beach (?:box|delivery|charge|month|year|week)\b|\bper (?:box|delivery|charge)\b/.test(t) || [...periodsIn(t)].some((p) => p !== 'one_time');
  const once = ONE_TIME_PURCHASE_RE.test(t) || /\btoday\b|\bonce\b/.test(t);
  if (each === once) return null;
  return each ? 'each_charge' : 'due_now';
}

// ── dispatch ─────────────────────────────────────────────────────────────────────────────────
export type FieldValue = string | number | boolean;
export const DERIVERS: Readonly<Record<FieldId, (q: string) => Derived<FieldValue>>> = {
  dueNow: deriveDueNow,
  trialDays: deriveTrialDays,
  recurringAmount: deriveRecurringAmount,
  recurringPeriod: deriveRecurringPeriod,
  fixedChargeCount: deriveFixedChargeCount,
  fixedChargeAmount: deriveFixedChargeAmount,
  quantity: deriveQuantity,
  extraFeesIncluded: deriveExtraFeesIncluded,
  effectiveOn: deriveEffectiveOn,
  processingMaxHours: deriveProcessingMaxHours,
  accessEnd: deriveAccessEnd,
  deadline: deriveDeadline,
  addOnAmount: deriveAddOnAmount,
  addOnOptional: deriveAddOnOptional,
};

/** Value equality after canonicalisation (amount text compared as minor units). */
export function sameValue(field: FieldId, a: FieldValue, b: FieldValue): boolean {
  if (field === 'dueNow' || field === 'recurringAmount' || field === 'fixedChargeAmount' || field === 'addOnAmount') {
    const ma = moneyTokens(`$${String(a)}`).amounts[0];
    const mb = moneyTokens(`$${String(b)}`).amounts[0];
    return ma !== undefined && mb !== undefined && ma.minor === mb.minor;
  }
  return a === b;
}

/** Fields whose value itself can be a negation ("does not renew", "not included", "not optional"). */
export const NEGATION_IN_VALUE: ReadonlySet<FieldId> = new Set<FieldId>(['recurringPeriod', 'extraFeesIncluded', 'addOnOptional', 'effectiveOn']);

/**
 * Evidenced absence from an explicit WHOLE sentence (lead request; contract gap). The quote must be
 * the entire sentence and match exactly one of these forms, so any qualifier, condition or scope
 * ("for annual plans", "unless …", "after the first year", "other than …") breaks the match.
 * Absence is never inferred from silence.
 */
export type Absence = 'fixedCharges' | 'extraFees' | 'minimumTermPeriods' | 'exitFee';
export function deriveAbsence(sentence: string): Absence[] {
  const t = lc(sentence).replace(/[.!]+$/, '').trim();
  if (/^(?:there are no other charges(?: or fees)?|no other charges(?: or fees)?)$/.test(t)) return ['fixedCharges', 'extraFees'];
  if (/^(?:there is no minimum term|no minimum term)$/.test(t)) return ['minimumTermPeriods'];
  if (/^(?:there is no cancellation fee|there are no cancellation fees|no cancellation fees?)$/.test(t)) return ['exitFee'];
  return [];
}
