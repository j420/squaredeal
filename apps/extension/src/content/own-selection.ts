/**
 * F25 ↔ F08: the one Range that F25 "Show on page" put into the document Selection (in-memory,
 * this document only). F08's selection reader refuses a selection whose boundaries equal it, so the
 * text Square Deal itself highlighted is never read back as the user's own answer.
 * Read-only: comparing boundaries never changes the page.
 */
const startContainer = getter('startContainer');
const startOffset = getter('startOffset');
const endContainer = getter('endContainer');
const endOffset = getter('endOffset');

function getter(name: string): (r: Range) => unknown {
  for (let p: object | null = Range.prototype; p; p = Object.getPrototypeOf(p) as object | null) {
    const g = Object.getOwnPropertyDescriptor(p, name)?.get;
    if (g) return (r: Range) => g.call(r);
  }
  throw new Error(`no getter ${name}`);
}

let shown: Range | null = null;

/** Remember the Range F25 just selected (replaces any earlier one). */
export function rememberShownRange(r: Range): void { shown = r; }

/** True when `r` has exactly the boundaries of the Range F25 selected. */
export function isShownRange(r: Range): boolean {
  const s = shown;
  return s !== null && startContainer(r) === startContainer(s) && startOffset(r) === startOffset(s)
    && endContainer(r) === endContainer(s) && endOffset(r) === endOffset(s);
}
