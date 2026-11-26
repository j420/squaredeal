/**
 * Deterministic re-derivation of values from verbatim quotes (English only). A cloud-proposed
 * value is accepted only if the quote itself states it: numbers must appear with a fixed-length
 * unit, enums must be supported by exactly one keyword class. Unsure → reject (fail closed).
 * These tables are reviewed product logic, not model output and not answer keys.
 */
import { normalizeText } from '@sd/domain';

export type Located = { start: number; end: number; quote: string };
export type LocateResult = { ok: true; loc: Located } | { ok: false; reason: 'quote_too_short' | 'quote_not_found' | 'quote_ambiguous' };

export const MIN_QUOTE_CHARS = 8;

/** Find a quote verbatim (after the shared NFC/whitespace normalisation) and uniquely. */
export function locateQuote(docText: string, quote: string): LocateResult {
  const text = normalizeText(docText);
  const q = normalizeText(quote);
  if (q.length < MIN_QUOTE_CHARS || !/\s/.test(q)) return { ok: false, reason: 'quote_too_short' };
  const first = text.indexOf(q);
  if (first < 0) return { ok: false, reason: 'quote_not_found' };
  if (text.indexOf(q, first + 1) >= 0) return { ok: false, reason: 'quote_ambiguous' };
  return { ok: true, loc: { start: first, end: first + q.length, quote: q } };
}

const NEGATIONS = new Set(['not', 'never', 'no', 'cannot', "won't", "doesn't", "don't", "isn't", "aren't", 'without']);

function isWordChar(c: string | undefined): boolean { return c !== undefined && /[a-z0-9]/.test(c); }

/**
 * Values of `table` whose phrases occur in `quote` (case-insensitive, word-bounded), longest
 * phrase first with masking, ignoring phrases negated within the same clause (≤3 words before).
 */
export function matchedValues<V extends string>(quote: string, table: Readonly<Record<V, readonly string[]>>): Set<V> {
  const q = normalizeText(quote).toLowerCase();
  const mask = new Array<boolean>(q.length).fill(false);
  const entries: { v: V; p: string }[] = [];
  for (const v of Object.keys(table) as V[]) for (const p of table[v]) entries.push({ v, p: p.toLowerCase() });
  entries.sort((a, b) => b.p.length - a.p.length || (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
  const out = new Set<V>();
  for (const { v, p } of entries) {
    let from = 0;
    for (;;) {
      const i = q.indexOf(p, from);
      if (i < 0) break;
      from = i + 1;
      const j = i + p.length;
      if ((isWordChar(p[0]) && isWordChar(q[i - 1])) || (isWordChar(p[p.length - 1]) && isWordChar(q[j]))) continue;
      if (mask.slice(i, j).some(Boolean)) continue;
      for (let k = i; k < j; k++) mask[k] = true;
      const clause = q.slice(0, i).split(/[,;:.!?]/).pop() ?? '';
      const before = clause.trim().split(/\s+/).slice(-3);
      if (before.some((w) => NEGATIONS.has(w))) continue; // negated: masked but not counted
      out.add(v);
    }
  }
  return out;
}

/**
 * Negation / condition / exception tokens. A quote that still contains any of these after the
 * phrases that support the value are masked out is rejected: its wording may contradict or limit
 * the value ("does not under any circumstances become effective upon request", "only if you are a
 * premium member"). This rejects some true statements; false rejection is acceptable, false
 * acceptance is not.
 */
export const CONTRADICTION_TOKENS = /\b(not|never|no|none|nor|cannot|can't|won't|doesn't|don't|isn't|aren't|wasn't|weren't|shan't|without|unless|except|excluding|exception|if|only if|provided|subject to|otherwise|but|however|although|instead)\b/i;
/** Exact benign phrases removed before the contradiction check (they state the default rule). */
export const BENIGN_CONDITIONS: readonly string[] = ['unless cancelled', 'unless canceled', 'unless you cancel'];

/** Mask every keyword phrase of `table` in `quote`, return the remainder (lower-cased). */
export function unmaskedRemainder<V extends string>(quote: string, table: Readonly<Record<V, readonly string[]>>, benign: readonly string[] = []): string {
  let q = normalizeText(quote).toLowerCase();
  const phrases = [...benign, ...Object.values<readonly string[]>(table).flat()].map((p) => p.toLowerCase()).sort((a, b) => b.length - a.length);
  for (const p of phrases) q = q.split(p).join(' ');
  return q;
}

export function hasContradiction(remainder: string): boolean {
  return CONTRADICTION_TOKENS.test(remainder);
}

export type EnumCheck = { ok: true } | { ok: false; reason: 'enum_not_supported_by_quote' | 'enum_ambiguous_in_quote' };
export function enumSupported<V extends string>(quote: string, table: Readonly<Record<V, readonly string[]>>, value: V, benign: readonly string[] = []): EnumCheck | { ok: false; reason: 'negation_or_condition_in_quote' } {
  const m = matchedValues(quote, table);
  if (!m.has(value)) return { ok: false, reason: 'enum_not_supported_by_quote' };
  if (m.size > 1) return { ok: false, reason: 'enum_ambiguous_in_quote' };
  if (hasContradiction(unmaskedRemainder(quote, table, benign))) return { ok: false, reason: 'negation_or_condition_in_quote' };
  return { ok: true };
}

export const EFFECTIVE_ON: Readonly<Record<'request' | 'completion', readonly string[]>> = {
  completion: [
    'when processing is complete', 'when processing is completed', 'once processing is complete', 'after processing is complete',
    'once processed', 'when processed', 'once it is processed', 'when it is processed', 'once the cancellation is processed',
    'when the cancellation is processed', 'upon completion', 'on completion', 'once completed', 'when completed',
    'after processing', 'once processing completes', 'when processing completes',
  ],
  request: [
    'effective immediately', 'takes effect immediately', 'immediately upon request', 'upon request', 'on request',
    'when you request', 'when requested', 'at the time of your request', 'at the time of the request', 'as soon as you request',
    'when you submit',
  ],
};

export const ACCESS_END: Readonly<Record<'on_request' | 'on_completion' | 'at_period_end', readonly string[]>> = {
  at_period_end: ['until the end of', 'through the end of', 'at the end of the current', 'at the end of the billing period', 'at the end of your billing period', 'until the period ends', 'until your period ends'],
  on_request: ['access ends immediately', 'lose access immediately', 'immediately lose access', 'access ends when you request', 'access ends on request', 'access stops immediately', 'access ends as soon as you cancel'],
  on_completion: ['access ends when processing is complete', 'access ends once processed', 'access ends when the cancellation is processed', 'until the cancellation is processed', 'until processing is complete', 'until processing completes'],
};

export const RENEWAL_AUTOMATIC: Readonly<Record<'true' | 'false', readonly string[]>> = {
  true: ['renews automatically', 'automatically renews', 'auto-renews', 'auto renews', 'automatic renewal', 'will renew automatically', 'will automatically renew', 'renew automatically', 'automatically renew'],
  false: ['does not renew', 'will not renew', 'does not automatically renew', 'will not automatically renew', 'no automatic renewal', 'does not auto-renew', 'not renew automatically', 'never renews', 'one-time purchase'],
};

export const INCLUSIVITY: Readonly<Record<'before' | 'at_or_before', readonly string[]>> = {
  before: ['before', 'prior to'],
  at_or_before: ['on or before', 'no later than', 'by the end of', 'up to and including'],
};

/** ISO 3166-1 alpha-2 codes we can re-derive from English place names. Others are rejected. */
export const REGIONS: Readonly<Record<string, readonly string[]>> = {
  US: ['united states', 'u.s.', 'u.s.a.', 'usa'],
  GB: ['united kingdom', 'u.k.'],
  CA: ['canada'],
  IN: ['india'],
  AU: ['australia'],
  IE: ['ireland'],
  NZ: ['new zealand'],
  DE: ['germany'],
  FR: ['france'],
  JP: ['japan'],
};

/** Topic guards: the quote must be about the field it is cited for. */
export const TOPIC: Readonly<Record<string, RegExp>> = {
  'cancellation.effectiveOn': /\b(takes? effect|effective)\b/i,
  // Processing must be the processing of a CANCELLATION (not refunds, orders, …): both words required.
  'cancellation.processingMaxHours': /^(?=.*\bcancel\w*)(?=.*\b(process\w*|complet\w*|handled)\b)/i,
  'cancellation.accessEnd': /\baccess\b/i,
  'renewal.automatic': /\b(renew\w*|auto-renew\w*)\b/i,
  'scope.region': /\b(offered|available|customers|residents|only|sold)\b/i,
};

export const BOUND_WORDS = /\b(within|up to|no more than|no later than|at most|maximum|may take|as long as)\b/i;
/** Lower-bound / open-ended wording: the stated duration is NOT a maximum. */
export const LOWER_BOUND_WORDS = /\b(at least|minimum|min\.|more than|or more|or longer|over|exceeds?|exceeding|after|beyond|longer than|not less than)\b/i;
/** Benign upper-bound phrases containing 'no' removed before the contradiction check. */
export const BOUND_PHRASES: readonly string[] = ['no more than', 'no later than'];

export type DurationHit = { seconds: bigint; fixed: boolean; text: string };
/** Any decimal or digit-grouped number ("1.5", "2,160"): we never parse these (fail closed). */
export const NON_INTEGER_NUMBER = /\d[.,]\d/;
const UNIT_SEC: Readonly<Record<string, bigint>> = { minute: 60n, min: 60n, hour: 3600n, hr: 3600n, day: 86400n, week: 604800n };

/** Durations stated with digits and a unit ("72 hours", "7-day"). Business/working days are not fixed-length. */
export function durationsIn(quote: string): DurationHit[] {
  const q = normalizeText(quote).toLowerCase();
  // The number must not be part of a larger number: no digit, '.' or ',' directly before it.
  const re = /(?<![\d.,])(\d{1,5})(?:\s+|-)?(business\s+|working\s+)?(minutes?|mins?|hours?|hrs?|days?|weeks?)\b/g;
  const out: DurationHit[] = [];
  for (const m of q.matchAll(re)) {
    const n = BigInt(m[1] ?? '0');
    const unitRaw = (m[3] ?? '').replace(/s$/, '');
    const unit = UNIT_SEC[unitRaw];
    if (unit === undefined) continue;
    out.push({ seconds: n * unit, fixed: m[2] === undefined, text: m[0] });
  }
  return out;
}

/** Rationale/note prose: forbid URLs, markup, code-like content and selectors. */
export const FORBIDDEN_PROSE = /(\b(safe|safely|safety|guarantee[ds]?|guaranteeing|verified|approved|certified|risk-free)\b|https?:|www\.|\bfile:|data:|<\s*[a-z/!]|`|\$\{|=>|\bfunction\b|\beval\b|\bselector\b|\bquerySelector|document\.|window\.|\bregex\b|\\[dws])/i;
