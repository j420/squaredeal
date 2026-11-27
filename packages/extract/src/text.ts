/**
 * Text helpers shared by the rules extractor and the proposal validator. Pure, deterministic.
 * All matching is done on domain-normalized text (normalizeText) so a quote that validates here
 * also validates with domain `checkRef` against the compiled Evidence.
 */
import { normalizeText, parseAmountEnUS, type Money } from '@sd/domain';

export { normalizeText };

/** English number words accepted where a count/length is spelled out ("seven-day trial"). */
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, sixty: 60, ninety: 90,
};
export const NUM = `(\\d{1,4}|${Object.keys(NUMBER_WORDS).join('|')})`;

/** Parse a digit string or a number word. Returns null for anything else. */
export function parseCount(tok: string): number | null {
  const t = tok.toLowerCase();
  if (/^\d{1,4}$/.test(t)) return Number(t);
  return NUMBER_WORDS[t] ?? null;
}

/** Lower-cased normalized text for keyword tables. */
export const lc = (s: string): string => normalizeText(s).toLowerCase();

/**
 * Money tokens in a text: a USD marker ($, US$, USD) followed by a number. Bare numbers
 * ("72 hours") are never money. Any other currency marker (CA$, A$, HK$, €, £, ¥, ₹, or an ISO code
 * other than USD before/after a number) or a token the strict en-US parser rejects ("$1,299") makes
 * the whole text unusable for amounts (`invalid`), never a guess and never silently read as USD.
 */
const ISO_NON_USD = '(?:EUR|GBP|CAD|AUD|JPY|INR|CHF|NZD|HKD|SGD|MXN|CNY|SEK|NOK|DKK|BRL|ZAR)';
const FOREIGN_RE = new RegExp(`[€£¥₹]|\\b${ISO_NON_USD}\\s?\\d|\\d\\s?${ISO_NON_USD}\\b`);
export function hasForeignCurrency(text: string): boolean {
  const t = normalizeText(text);
  if (FOREIGN_RE.test(t)) return true;
  for (const m of t.matchAll(/([A-Za-z]{1,3})\$/g)) if ((m[1] ?? '') !== 'US') return true;
  return false;
}
export function moneyTokens(text: string): { amounts: Money[]; invalid: boolean } {
  const re = /(?<![A-Za-z])(?:US\$|\$|USD\s?)\s?(\d[\d,]*(?:\.\d+)?)/g;
  const amounts: Money[] = [];
  let invalid = hasForeignCurrency(text);
  for (const m of normalizeText(text).matchAll(re)) {
    const raw = (m[1] ?? '').replace(/[.,]$/, '');
    const parsed = parseAmountEnUS(raw, 'USD');
    if (parsed === null) invalid = true; else amounts.push(parsed);
  }
  return { amounts, invalid };
}

/** Money (USD minor units) → the proposal AmountText form "123.45". */
export function amountText(m: Money): string {
  const s = m.minor.padStart(3, '0');
  return `${s.slice(0, -2).replace(/^0+(?=\d)/, '')}.${s.slice(-2)}`;
}

/** Count occurrences of `needle` in `hay` (non-overlapping is irrelevant: we only need 0/1/many). */
export function occurrences(hay: string, needle: string): number {
  if (needle.length === 0) return 0;
  let n = 0;
  let i = hay.indexOf(needle);
  while (i >= 0 && n < 2) { n++; i = hay.indexOf(needle, i + 1); }
  return n;
}

/** Sentence boundary used by candidate quotes and sentence spans (one definition, so they cannot drift). */
const SENTENCE_SPLIT_RE = /(?<=[.!?])\s*(?=[A-Z])|(?<=[.!?])\s+(?=[0-9$(])/g;

/** Sentences of an already-normalized text as [start, end) offsets into it (delimiters excluded, trimmed). */
export function sentenceSpans(norm: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const push = (a: number, b: number): void => {
    while (a < b && /\s/.test(norm[a] ?? '')) a++;
    while (b > a && /\s/.test(norm[b - 1] ?? '')) b--;
    if (b > a) out.push({ start: a, end: b });
  };
  let last = 0;
  for (const m of norm.matchAll(new RegExp(SENTENCE_SPLIT_RE.source, 'g'))) {
    const i = m.index ?? 0;
    push(last, i);
    last = i + m[0].length;
  }
  push(last, norm.length);
  return out;
}

/**
 * Candidate quotes inside one snippet, in deterministic order: sentences, their comma/dash
 * clauses, and adjacent clause pairs. Each candidate is a verbatim substring of the normalized
 * snippet text (we only ever slice it), trimmed of trailing punctuation.
 */
export function candidateQuotes(text: string): string[] {
  const t = normalizeText(text);
  const out: string[] = [];
  const push = (s: string): void => {
    const q = s.trim().replace(/^[,;:—–-]\s*/, '').replace(/[\s,;:]+$/, '');
    if (q.length > 0 && q.length <= 300 && !out.includes(q)) out.push(q);
  };
  const sentences = splitKeep(t, SENTENCE_SPLIT_RE);
  // Adjacent sentence + first clause of the next one ("Your trial ends on 3 Dec. Unless you cancel before then").
  for (let i = 0; i + 1 < sentences.length; i++) {
    const s1 = sentences[i] ?? '';
    const s2 = sentences[i + 1] ?? '';
    const first = splitKeep(s2, /\s*(?:,|;|:|—|–|\s-\s)\s*/g)[0] ?? '';
    const a = t.indexOf(s1);
    const b = a >= 0 ? t.indexOf(first, a + s1.length) : -1;
    if (a >= 0 && b >= 0 && first.length > 0) push(t.slice(a, b + first.length));
  }
  for (const s of sentences) {
    push(s);
    const clauses = splitKeep(s, /\s*(?:,|;|—|–|\s-\s)\s*/g);
    if (clauses.length > 1) {
      for (const c of clauses) push(c);
      for (let i = 0; i + 1 < clauses.length; i++) {
        // Adjacent pair: slice the original sentence from the start of clause i to the end of i+1.
        const a = s.indexOf(clauses[i] ?? '');
        const bClause = clauses[i + 1] ?? '';
        const b = s.indexOf(bClause, a + (clauses[i] ?? '').length);
        if (a >= 0 && b >= 0) push(s.slice(a, b + bClause.length));
      }
    }
  }
  // Strip a single trailing sentence period only when the shorter form is still a substring (always is).
  return out.flatMap((q) => (q.endsWith('.') && q.length > 1 ? [q.slice(0, -1).trimEnd(), q] : [q]))
    .filter((q, i, a) => q.length > 0 && a.indexOf(q) === i);
}

/** Split keeping only the pieces (delimiters dropped); pieces are verbatim slices. */
function splitKeep(s: string, re: RegExp): string[] {
  const parts: string[] = [];
  let last = 0;
  for (const m of s.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) parts.push(s.slice(last, idx));
    last = idx + m[0].length;
  }
  if (last < s.length) parts.push(s.slice(last));
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

// ── context guard (negation / condition / scope around a quote) ────────────────────────────────
const NEG_RE = /\b(?:not|never|no|cannot|without|none)\b|n't\b/;
const COND_RE = /\b(?:unless|if|only|except|otherwise|other plans?|another plan)\b/;
const SCOPE_RE = /\bfor (?:[a-z0-9-]+ ){0,4}(?:customers|members|users|orders|residents|subscribers|accounts|students)\b|\bon the (?:[a-z0-9-]+ ){1,3}plan\b|\bin (?:the )?(?:uk|eu|us|united kingdom|united states|canada|australia)\b/;

/** Clause unit around a quote: bounded by . ! ? ; (the same text the quote was cut from). */
export function clauseContext(norm: string, quote: string): { prefix: string; suffix: string } | null {
  const at = norm.indexOf(quote);
  if (at < 0) return null;
  const end = at + quote.length;
  let a = at;
  while (a > 0 && !/[.!?;]/.test(norm[a - 1] ?? '') ) a--;
  // A period inside a number ("$119.88") is not a boundary.
  while (a > 1 && norm[a - 1] === '.' && /\d/.test(norm[a - 2] ?? '') && /\d/.test(norm[a] ?? '')) { a--; while (a > 0 && !/[.!?;]/.test(norm[a - 1] ?? '')) a--; }
  let b = end;
  while (b < norm.length && !/[.!?;]/.test(norm[b] ?? '')) b++;
  while (b < norm.length - 1 && norm[b] === '.' && /\d/.test(norm[b - 1] ?? '') && /\d/.test(norm[b + 1] ?? '')) { b++; while (b < norm.length && !/[.!?;]/.test(norm[b] ?? '')) b++; }
  return { prefix: norm.slice(a, at), suffix: norm.slice(end, b) };
}

/**
 * Shared qualifier guard for every value-bearing cite (review C2/H1/H3): a quote may not be cut out of
 * a clause that negates, conditions or scopes it ("You won't be charged $49.99 today", "On the Monthly
 * plan for UK customers, cancellation takes effect immediately"). Negation INSIDE the quote is left
 * to the field's deriver only where the negation is part of the value (`negationInValue`).
 * Returns a rejection reason, or null when the quote stands on its own.
 */
export function qualifierReason(norm: string, quote: string, negationInValue: boolean, deadline = false, upperBound = false, strip?: RegExp): string | null {
  const ctx = clauseContext(norm, quote);
  if (!ctx) return 'quote_not_found';
  let around = `${ctx.prefix} ${ctx.suffix}`.toLowerCase();
  let q = quote.toLowerCase();
  // A caller-named phrase that IS the fact's own condition (F10: "if you cancel before the minimum
  // term ends" is the exit fee's trigger) is not a qualifier; every other qualifier still rejects.
  if (strip) { const S = new RegExp(strip.source, 'g'); q = q.replace(S, ' '); around = around.replace(S, ' '); }
  // For an upper bound ("in no more than 72 hours", "no later than 48 hours") the "no" is the bound
  // itself, not a negation of the fact (SP-3). Only for fields whose value IS an upper bound; amounts
  // never get this ("no more than $10" is not the price), and any other negation still rejects.
  if (upperBound) { const B = /\bno (?:more|later) than\b/g; q = q.replace(B, ' '); around = around.replace(B, ' '); }
  // For a cancellation deadline the condition IS the fact ("Unless you cancel before then").
  if (deadline) q = q.replace(/\b(?:unless you cancel|if you (?:have not|haven't|do not|don't) cancel(?:led)?)\b/g, ' ');
  if (NEG_RE.test(around)) return 'negated_context';
  if (COND_RE.test(around) || COND_RE.test(q)) return 'conditional_context';
  if (SCOPE_RE.test(around) || SCOPE_RE.test(q)) return 'scoped_context';
  if (!negationInValue && NEG_RE.test(q)) return 'negated_quote';
  return null;
}
