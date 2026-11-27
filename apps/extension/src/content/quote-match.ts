/**
 * F25 "Show on page": the pure quote matcher shared by the extension content script
 * (./show-on-page.ts) and the hosted web preview (apps/web/preview/src/show-on-page.ts).
 *
 * Pure: no DOM calls, no globals. The caller walks the page with ITS OWN visibility rules and hands
 * in the visible text runs in document order, each with an opaque `block` identity (the nearest
 * block-level ancestor); this module only compares characters and returns positions.
 *
 * Matching (moved unchanged from the preview, reviewed in 4 rounds): the saved quote comes from the
 * capture, which collapses whitespace and joins the items of a one-line row with ": " (collect.ts
 * SP-1). Both sides are compared with whitespace, invisible format characters and colons removed;
 * every other character must match exactly, in order. A quote that starts (ends) with a letter or
 * digit must start (end) on a token boundary — whitespace, a change of block, or a non-word
 * character — so "1 year" never matches inside "11 years". Inline element boundaries
 * ("<b>1</b>1 years") and invisible format characters are not boundaries.
 */

/** One visible text node, in document order. `block` is compared by identity only. */
export type TextRun<N> = { node: N; text: string; block: unknown };
export type QuotePos<N> = { node: N; offset: number };
/** `start`/`end` are the first and last matched characters (end is inclusive). */
export type QuoteMatch<N> = { kind: 'unique'; start: QuotePos<N>; end: QuotePos<N> } | { kind: 'not_found' } | { kind: 'ambiguous' };

const DROPPED = /[\s:\p{Cf}]/u;
const SPACE = /\s/;
const WORD = /[\p{L}\p{N}]/u;
const START = Symbol('start');

/** The comparable form of a quote (what must appear, in order, in the page text). */
export function quoteNeedle(quote: string): string {
  return [...quote.normalize('NFC')].filter((c) => !DROPPED.test(c)).join('');
}

export function matchQuote<N>(runs: Iterable<TextRun<N>>, quote: string): QuoteMatch<N> {
  const needle = quoteNeedle(quote);
  if (needle.length === 0) return { kind: 'not_found' };
  let hay = '';
  const map: QuotePos<N>[] = [];
  /** gap[i]: whitespace, or a change of block-level ancestor, comes right before hay[i]. */
  const gap: boolean[] = [];
  let pendingGap = true;
  let lastBlock: unknown = START;
  for (const run of runs) {
    if (run.block !== lastBlock) { pendingGap = true; lastBlock = run.block; }
    const data = run.text;
    for (let i = 0; i < data.length; i++) {
      const c = data[i] ?? '';
      if (SPACE.test(c)) { pendingGap = true; continue; }
      if (DROPPED.test(c)) continue;
      hay += c;
      map.push({ node: run.node, offset: i });
      gap.push(pendingGap);
      pendingGap = false;
    }
  }
  gap.push(true); // end of text
  const startsWord = WORD.test(needle[0] ?? ''), endsWord = WORD.test(needle[needle.length - 1] ?? '');
  const bounded = (i: number): boolean => {
    const j = i + needle.length;
    const okStart = !startsWord || i === 0 || gap[i] === true || !WORD.test(hay[i - 1] ?? '');
    const okEnd = !endsWord || j >= hay.length || gap[j] === true || !WORD.test(hay[j] ?? '');
    return okStart && okEnd;
  };
  const hits: number[] = [];
  for (let i = hay.indexOf(needle); i >= 0 && hits.length < 2; i = hay.indexOf(needle, i + 1)) if (bounded(i)) hits.push(i);
  const first = hits[0];
  if (first === undefined) return { kind: 'not_found' };
  if (hits.length > 1) return { kind: 'ambiguous' };
  const a = map[first];
  const b = map[first + needle.length - 1];
  if (!a || !b) return { kind: 'not_found' };
  return { kind: 'unique', start: a, end: b };
}
