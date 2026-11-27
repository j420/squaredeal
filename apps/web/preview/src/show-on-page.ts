/**
 * F25 "Show on page" for the hosted web preview (store and panel share one document).
 *
 * Read-only: finds the UNIQUE exact occurrence of a saved quote in the rendered text of the store
 * root for the revision that was checked, and marks it with the CSS Custom Highlight API (styled by
 * a `::highlight()` rule in preview.css — no inline style, no CSP change). Where that API is missing
 * it falls back to a Selection range. It never writes to the merchant's DOM: no wrapper elements, no
 * attributes (no tabindex), no classes. It then scrolls the containing element into view and moves
 * focus only to something that is already focusable (the element itself, the control of the label
 * that contains it, or a focusable ancestor inside the store).
 *
 * Fail closed: if the page revision differs from the saved evidence's revision, or the quote is not
 * found exactly once, nothing is highlighted and an honest message is returned instead.
 *
 * Matching: the saved quote comes from the capture, which collapses whitespace and joins the items of
 * a one-line row with ": " (collect.ts SP-1). Both sides are compared with whitespace, invisible
 * format characters and colons removed; every other character must match exactly, in order.
 */

export const HIGHLIGHT_NAME = 'sd-show-on-page';

export type ShowOnPageOutcome =
  | { kind: 'shown'; method: 'highlight' | 'selection'; focused: boolean }
  | { kind: 'changed' }
  | { kind: 'not_found' }
  | { kind: 'ambiguous' };

/** Fixed copy (never page text, never browser error text). */
export const SHOW_ON_PAGE_COPY: Record<ShowOnPageOutcome['kind'], string> = {
  shown: 'The quote is highlighted on the page.',
  changed: 'This quote is no longer on the page: the page changed since it was checked. The saved excerpt is shown in the panel.',
  not_found: 'This quote is no longer on the page. The saved excerpt is shown in the panel.',
  ambiguous: 'This quote was found more than once on the page, so it is not highlighted.',
};

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'OPTION', 'HEAD', 'TITLE']);
const DROPPED = /[\s:\p{Cf}]/u;
const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';

/** Visually clipped to nothing (the usual "screen-reader only" patterns). */
function clipped(st: CSSStyleDeclaration): boolean {
  if (/^rect\(\s*0(px)?[,\s]+0(px)?[,\s]+0(px)?[,\s]+0(px)?\s*\)$/.test(st.clip)) return true;
  if (/inset\(\s*(50%|100%)/.test(st.clipPath)) return true;
  const w = parseFloat(st.width), h = parseFloat(st.height);
  return /hidden|clip/.test(st.overflow) && w <= 1 && h <= 1;
}

/**
 * Text a sighted reader can see, as the capture reads it: not hidden, not aria-hidden or inert
 * (collect.ts does not read those either), not display:none / visibility:hidden, not clipped away.
 */
function rendered(el: Element, memo: Map<Element, boolean>): boolean {
  const hit = memo.get(el);
  if (hit !== undefined) return hit;
  let ok = el.closest('[aria-hidden="true" i], [inert]') === null;
  const cv = (el as Element & { checkVisibility?: (o?: object) => boolean }).checkVisibility;
  if (ok && typeof cv === 'function') ok = cv.call(el, { visibilityProperty: true });
  for (let e: Element | null = el; ok && e; e = e.parentElement) {
    if (e.hasAttribute('hidden')) { ok = false; break; }
    const st = e.ownerDocument.defaultView?.getComputedStyle(e);
    if (st && (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse' || clipped(st))) ok = false;
  }
  memo.set(el, ok);
  return ok;
}
const WORD = /[\p{L}\p{N}]/u;

/** Nearest ancestor (within root) that is not laid out inline. */
function blockOf(el: Element, root: Element): Element {
  for (let e: Element | null = el; e && e !== root; e = e.parentElement) {
    const d = e.ownerDocument.defaultView?.getComputedStyle(e).display ?? '';
    if (d !== '' && !d.startsWith('inline') && d !== 'contents') return e;
  }
  return root;
}

type Pos = { node: Text; offset: number };
export type Located = { kind: 'unique'; range: Range } | { kind: 'not_found' } | { kind: 'ambiguous' };

/**
 * The unique occurrence of `quote` in the rendered text under `root`, outside subtrees matching
 * `excluded` (the preview's own chrome and the store's demo controls, which the capture skips too).
 */
export function locateQuote(root: Element, quote: string, excluded = '[data-sd-demo-controls]'): Located {
  const doc = root.ownerDocument;
  const needle = [...quote.normalize('NFC')].filter((c) => !DROPPED.test(c)).join('');
  if (needle.length === 0) return { kind: 'not_found' };
  let hay = '';
  const map: Pos[] = [];
  /**
   * gap[i]: whitespace, or a change of block-level ancestor, comes right before hay[i]. Inline
   * element boundaries ("<b>1</b>1 years") and invisible format characters are not gaps.
   */
  const gap: boolean[] = [];
  const memo = new Map<Element, boolean>();
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pendingGap = true;
  let lastBlock: Element | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    const el = t.parentElement;
    if (!el || SKIP.has(el.tagName) || el.closest(excluded) !== null || !rendered(el, memo)) continue;
    const block = blockOf(el, root);
    if (block !== lastBlock) { pendingGap = true; lastBlock = block; }
    const data = t.data;
    for (let i = 0; i < data.length; i++) {
      const c = data[i] ?? '';
      if (/\s/.test(c)) { pendingGap = true; continue; }
      if (DROPPED.test(c)) continue;
      hay += c;
      map.push({ node: t, offset: i });
      gap.push(pendingGap);
      pendingGap = false;
    }
  }
  gap.push(true); // end of text
  // Token boundaries: "1 year" never matches inside "11 years".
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
  const range = doc.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset + 1);
  return { kind: 'unique', range };
}

/** Something already focusable that stands for the quote's element; never adds tabindex. */
function focusTarget(el: Element, root: Element): HTMLElement | null {
  for (let e: Element | null = el; e && root.contains(e); e = e.parentElement) {
    if (e instanceof HTMLLabelElement && e.control) return e.control;
    if (e.matches(FOCUSABLE) && e instanceof HTMLElement && !(e as HTMLButtonElement).disabled) return e;
  }
  return null;
}

type HighlightRegistry = { set(name: string, h: unknown): void; delete(name: string): boolean };
function highlightApi(doc: Document): { registry: HighlightRegistry; Highlight: new (...r: Range[]) => unknown } | null {
  const w = doc.defaultView as (Window & { CSS?: { highlights?: HighlightRegistry }; Highlight?: new (...r: Range[]) => unknown }) | null;
  const registry = w?.CSS?.highlights;
  const H = w?.Highlight;
  return registry && typeof H === 'function' ? { registry, Highlight: H } : null;
}

let selectionRange: Range | null = null;

/** Remove any highlight or selection this module made. */
export function clearShowOnPage(doc: Document): void {
  highlightApi(doc)?.registry.delete(HIGHLIGHT_NAME);
  if (selectionRange) {
    const sel = doc.getSelection();
    if (sel && sel.rangeCount > 0 && sel.getRangeAt(0) === selectionRange) sel.removeAllRanges();
    selectionRange = null;
  }
}

export function showOnPage(args: {
  doc: Document; root: Element | null; quote: string; savedRevision: string | null; currentRevision: string | null; excluded?: string;
}): ShowOnPageOutcome {
  const { doc, root } = args;
  clearShowOnPage(doc);
  if (!root || args.savedRevision === null || args.currentRevision === null || args.savedRevision !== args.currentRevision) return { kind: 'changed' };
  const found = locateQuote(root, args.quote, args.excluded);
  if (found.kind !== 'unique') return found;
  const { range } = found;
  const c = range.commonAncestorContainer;
  const el = c.nodeType === Node.ELEMENT_NODE ? c as Element : c.parentElement;
  el?.scrollIntoView({ block: 'center', inline: 'nearest' });
  // Focus before marking: moving focus can reset the document selection used by the fallback.
  const target = el ? focusTarget(el, root) : null;
  target?.focus({ preventScroll: true });
  const api = highlightApi(doc);
  let method: 'highlight' | 'selection';
  if (api) {
    api.registry.set(HIGHLIGHT_NAME, new api.Highlight(range));
    method = 'highlight';
  } else {
    const sel = doc.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    selectionRange = range;
    method = 'selection';
  }
  return { kind: 'shown', method, focused: target !== null && doc.activeElement === target };
}
