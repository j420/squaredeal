/**
 * ADR-0010 single neighbour rule, structure-free (confirmation review of a161f85).
 *
 * Input: EVERY rendered text run of the page in document order, visible and possibly hidden
 * ('suspicious'), before any merging into snippets and before the bounded selection. Policy-link
 * duplicates and aria-label-only names are not runs and never appear here.
 *
 * A run is TRANSPARENT when it contains no letter (\p{L}): digits only, symbols, separators and
 * footnote marks (¹ † *) cannot carry a qualifier on their own and are skipped.
 *
 * Output: the indices of visible non-transparent runs whose nearest non-transparent neighbour before
 * OR after is a suspicious run (which, being non-transparent, contains a letter). Block structure,
 * nesting and snippet boundaries play no part. Pure: no DOM.
 */
export type SeqRun = { readonly vis: 'visible' | 'suspicious'; readonly text: string };

const LETTER = /\p{L}/u;

export function isTransparentRun(text: string): boolean { return !LETTER.test(text); }

export function visibleRunsNextToHidden(seq: readonly SeqRun[]): Set<number> {
  const out = new Set<number>();
  let prev: SeqRun | null = null; // nearest non-transparent run before
  let lastVisible = -1; // index of the nearest non-transparent run before, when it is visible
  for (let i = 0; i < seq.length; i++) {
    const r = seq[i] as SeqRun;
    if (isTransparentRun(r.text)) continue;
    if (r.vis === 'visible') {
      if (prev !== null && prev.vis !== 'visible') out.add(i);
      lastVisible = i;
    } else if (lastVisible >= 0 && prev !== null && prev.vis === 'visible') {
      out.add(lastVisible); // this hidden run is the visible run's nearest neighbour after it
    }
    prev = r;
  }
  return out;
}
