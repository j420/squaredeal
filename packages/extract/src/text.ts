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
 * Money tokens in a text: a currency marker ($, US$, USD) followed by a number. Bare numbers
 * ("72 hours") are never money. A token that the strict en-US parser rejects ("$1,299") makes the
 * whole text unusable for amounts (`invalid`), never a guess.
 */
export function moneyTokens(text: string): { amounts: Money[]; invalid: boolean } {
  const re = /(?:US\$|\$|USD\s?)\s?(\d[\d,]*(?:\.\d+)?)/g;
  const amounts: Money[] = [];
  let invalid = false;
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
  const sentences = splitKeep(t, /(?<=[.!?])\s+(?=[A-Z0-9$(])/g);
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
