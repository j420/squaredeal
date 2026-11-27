/**
 * F25 ↔ F08: the one Range that F25 "Show on page" put into the document Selection (in-memory,
 * this document only). F08's selection reader refuses a selection whose boundaries equal it, so the
 * text Square Deal itself highlighted is never read back as the user's own answer.
 * Read-only: comparing boundaries never changes the page. Getters resolve lazily (lazy.ts): nothing
 * here can throw at module load.
 */
import { lazyGetter } from './lazy.js';

const RANGE = (): object | undefined => globalThis.Range?.prototype;
const startContainer = lazyGetter<Range, Node>(RANGE, 'startContainer');
const startOffset = lazyGetter<Range, number>(RANGE, 'startOffset');
const endContainer = lazyGetter<Range, Node>(RANGE, 'endContainer');
const endOffset = lazyGetter<Range, number>(RANGE, 'endOffset');

let shown: Range | null = null;

/** Remember the Range F25 just selected (replaces any earlier one). */
export function rememberShownRange(r: Range): void { shown = r; }

/**
 * True when `r` has exactly the boundaries of the Range F25 selected. If the boundaries cannot be
 * read (a getter is missing), it fails safe: any selection counts as Square Deal's own while a Show
 * on page selection exists in this document, and none does otherwise.
 */
export function isShownRange(r: Range): boolean {
  const s = shown;
  if (s === null) return false;
  try {
    return startContainer(r) === startContainer(s) && startOffset(r) === startOffset(s)
      && endContainer(r) === endContainer(s) && endOffset(r) === endOffset(s);
  } catch { return true; }
}
