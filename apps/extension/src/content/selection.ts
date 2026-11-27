/**
 * F08 Evidence Hunter, content half: read the user's CURRENT text selection (ADR-005/006).
 *
 * Runs only in the top frame, only on an explicit panel request (`sd.captureSelection`, strict
 * schema), and only after the user selected text themselves. It never selects, scrolls, clicks,
 * focuses, navigates or writes anything. It returns:
 *  - the selected text, normalised and PII-redacted with the SAME redactor as capture, bounded to
 *    MAX_SELECTION_CHARS (longer selections are refused, never truncated);
 *  - the nearest visible heading before the selection (redacted, ≤200), so the panel can judge
 *    which plan/region the text is about;
 *  - the page's sanitized URL (origin + path), semantic revision, language and the build-time
 *    demo-store flag, all computed by the same `snapshot()` as a normal capture.
 * Fail closed: any part of the selection that is not positively visible (ADR-006 verdict) or not
 * rendered → 'not_visible'; any part inside form fields, editable text or the excluded demo-store
 * controls → 'not_page_text'. A refusal carries no page text at all.
 */
import { MAX_SELECTION_CHARS, MAX_SELECTION_CONTEXT_CHARS, MAX_SELECTION_HEADING_CHARS, SelectionResultSchema, type SelectionRequest, type SelectionResult } from '@sd/domain';
import { DEMO_CONTROLS_ATTR, snapshot, type SnapshotOptions } from './collect.js';
import { isShownRange } from './own-selection.js';
import { lazyGetter } from './lazy.js';
import {
  anyShadowRoot, attr, clientWidth, rectOf, closest, hasChildren, rootNode, contains, docBody, docElement, docURL, firstLineRect, hasAttr, isContentEditable, isDisplayed, isRendered,
  nodeType, parentElement, qsaDoc, scrollHeight, scrollOffsets, scrollWidth, style, tagName, textAssignedSlot, textData, textRect, treeWalker,
} from './dom.js';
import { VisibilityOracle } from './visibility.js';
import { redact } from './redact.js';
import { sha256Hex } from './digest.js';

// Clobbering-safe accessors (same pattern as dom.ts), resolved lazily on first use (lazy.ts) so a
// renamed accessor can never stop content.js from loading; readSelection catches the failure.
const getter = <T, R>(proto: object | undefined, name: string): ((obj: T) => R) => lazyGetter<T, R>(() => proto, name);
const docGetSelection = Document.prototype.getSelection;
const selRangeCount = getter<Selection, number>(Selection.prototype, 'rangeCount');
const selGetRangeAt = Selection.prototype.getRangeAt;
const rangeStartContainer = getter<Range, Node>(Range.prototype, 'startContainer');
const rangeStartOffset = getter<Range, number>(Range.prototype, 'startOffset');
const rangeEndContainer = getter<Range, Node>(Range.prototype, 'endContainer');
const rangeEndOffset = getter<Range, number>(Range.prototype, 'endOffset');
const rangeCollapsed = getter<Range, boolean>(Range.prototype, 'collapsed');
const rangeCommon = getter<Range, Node>(Range.prototype, 'commonAncestorContainer');
const rangeIntersects = Range.prototype.intersectsNode;
const nodeCompare = Node.prototype.compareDocumentPosition;
const innerText = getter<HTMLElement, string>(HTMLElement.prototype, 'innerText');
const textContent = getter<Node, string | null>(Node.prototype, 'textContent');
const docDesignMode = getter<Document, string>(Document.prototype, 'designMode');
const nodeChildNodes = getter<Node, NodeListOf<ChildNode>>(Node.prototype, 'childNodes');
const nodeLastChild = getter<Node, ChildNode | null>(Node.prototype, 'lastChild');

const INVISIBLE_CHARS = /\p{Cf}/gu;
const normalize = (s: string): string => s.normalize('NFC').replace(INVISIBLE_CHARS, '').replace(/\s+/g, ' ').trim();
/** Elements whose contents are never page text for this purpose (same family as capture's SKIP_TAGS). */
const NOT_PAGE_TEXT = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'OPTGROUP', 'DATALIST', 'BUTTON']);
const NEVER_RENDERED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK']);
const INLINE_DISPLAY = /^(inline|inline-block|inline-flex|inline-grid|contents|ruby|ruby-text)$/;

type Read = { status: 'ok'; text: string; heading: string | null; context: string | null; contextCut: boolean; outline: string[]; after: string | null; unreadable: boolean; redactions: number } | { status: Exclude<SelectionResult['status'], 'ok' | 'context_only'> };

function blockOf(el: Element): Element {
  for (let e: Element | null = el; e; e = parentElement(e)) if (!INLINE_DISPLAY.test(style(e).display)) return e;
  return el;
}

type Visible = (t: Text) => boolean;

/**
 * The nearest heading before `start` (or containing it) whose text is POSITIVELY visible by the
 * ADR-006 verdict. An invisible heading (opacity 0, clipped, aria-hidden …) is skipped, so a page
 * cannot place an invisible neutral heading between a visible plan-specific title and the text.
 */
function headingLevel(h: Element): number {
  const m = /^H([1-6])$/.exec(tagName(h).toUpperCase());
  if (m) return Number(m[1]);
  const a = Number.parseInt(attr(h, 'aria-level') ?? '', 10);
  return Number.isInteger(a) && a >= 1 && a <= 6 ? a : 2;
}

/** Visible headings before `start`, in document order (last = nearest). */
function headingsBefore(doc: Document, start: Node, excluded: (el: Element) => boolean, visible: Visible): Element[] {
  const out: Element[] = [];
  for (const h of qsaDoc(doc, 'h1, h2, h3, h4, h5, h6, [role="heading"]')) {
    if (!isRendered(h) || excluded(h)) continue;
    const pos = nodeCompare.call(start, h);
    const before = (pos & Node.DOCUMENT_POSITION_PRECEDING) !== 0 || contains(h, start);
    if (!before) continue;
    const w = treeWalker(doc, h, (n: Node) => (nodeType(n) === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP));
    let seen = false;
    for (let n = w.nextNode(); n; n = w.nextNode()) if (normalize(textData(n as Text)) && visible(n as Text)) { seen = true; break; }
    if (seen) out.push(h); // qsa returns document order
  }
  return out;
}

/** Section titles above the nearest heading: each earlier heading of a higher level (nearest last), ≤4. */
function outlineAbove(list: readonly Element[]): string[] {
  const out: string[] = [];
  const nearest = list[list.length - 1];
  if (!nearest) return out;
  let level = headingLevel(nearest);
  for (let i = list.length - 2; i >= 0 && out.length < 4 && level > 1; i--) {
    const h = list[i] as Element;
    const l = headingLevel(h);
    if (l < level) { const t = headingText(h); if (t) out.unshift(t); level = l; }
  }
  return out;
}

const headingText = (h: Element | null): string | null => {
  if (!h || !(h instanceof HTMLElement)) return null;
  const t = redact(normalize(innerText(h))).text.slice(0, MAX_SELECTION_HEADING_CHARS).trim();
  return t || null;
};

/**
 * The positively visible text just before the selection, back to (not including) the chosen
 * heading, at most MAX_SELECTION_CONTEXT_CHARS (redacted). A styled title that is not a heading
 * element ("<div class=title>Family plan</div>") is therefore still seen when judging scope.
 */
/** Form fields: their VALUES are never read (button/summary/tab LABELS are read for scope). */
const FORM_FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'OPTGROUP', 'DATALIST']);
const MEDIA_TAGS = new Set(['IMG', 'SVG', 'PICTURE', 'CANVAS', 'OBJECT', 'EMBED', 'VIDEO']);
const gcsPseudo = globalThis.getComputedStyle.bind(globalThis);

/** Text Square Deal cannot read next to the selection (re-review B1(c), round 4): ::before/::after/::marker content, images, svg, CSS-painted images. */
function unreadableAt(el: Element): boolean {
  const tag = tagName(el).toUpperCase();
  if ((MEDIA_TAGS.has(tag) || (attr(el, 'role') ?? '').toLowerCase() === 'img') && isRendered(el)) {
    const r = rectOf(el);
    if (r.width > 0 && r.height > 0) return true;
  }
  for (const pseudo of ['::before', '::after', '::marker']) {
    let c: string;
    try { c = gcsPseudo(el, pseudo).content; } catch { c = ''; }
    if (c && c !== 'none' && c !== 'normal' && !/^(?:""|'')$/.test(c.trim())) return true;
  }
  // Images painted by CSS (round-4): background, mask, border image, list bullet image.
  const cs = style(el);
  // The element itself replaced by generated content (`content: url(…)` / a string) (round 5).
  if (cs.content && cs.content !== 'normal' && cs.content !== 'none') return true;
  for (const v of [cs.backgroundImage, cs.maskImage, cs.getPropertyValue('-webkit-mask-image'), cs.borderImageSource, cs.listStyleImage]) {
    if (v && v !== 'none' && v !== 'initial') return true;
  }
  return false;
}

type Scan = { text: string | null; cut: boolean; unreadable: boolean };

function scanFilter(excluded: (el: Element) => boolean, flag: () => void): (n: Node) => number {
  return (n: Node) => {
    if (nodeType(n) === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
    const el = n as Element;
    const tag = tagName(el).toUpperCase();
    if (NEVER_RENDERED.has(tag) || FORM_FIELDS.has(tag) || excluded(el) || (el instanceof HTMLElement && isContentEditable(el))) return NodeFilter.FILTER_REJECT;
    if (!isDisplayed(el) && style(el).display !== 'contents') return NodeFilter.FILTER_REJECT;
    if (unreadableAt(el)) flag();
    return NodeFilter.FILTER_SKIP;
  };
}

/**
 * The positively visible text just before the selection, back to (not including) the chosen
 * heading, at most MAX_SELECTION_CONTEXT_CHARS (redacted). Button, summary and tab LABELS count
 * (form values never do). A styled title that is not a heading element is therefore still seen.
 */
function contextBefore(doc: Document, start: Node, stopAt: Element | null, excluded: (el: Element) => boolean, visible: Visible): Scan {
  const body = docBody(doc);
  let unreadable = false;
  if (!body) return { text: null, cut: false, unreadable };
  const w = treeWalker(doc, body, scanFilter(excluded, () => { unreadable = true; }));
  const parts: string[] = [];
  let len = 0;
  let lastBlock: Element | null = null;
  let cut = false;
  w.currentNode = start;
  for (let n = w.previousNode(); n; n = w.previousNode()) {
    if (stopAt && contains(stopAt, n)) break;
    if (nodeType(n) !== Node.TEXT_NODE) continue;
    if (len >= MAX_SELECTION_CONTEXT_CHARS) {
      // More visible text before the window: scope above it can't be cleared (re-review R1).
      if (normalize(textData(n as Text)) && visible(n as Text)) { cut = true; break; }
      continue;
    }
    const t = n as Text;
    const piece = normalize(textData(t));
    if (!piece || !visible(t)) continue;
    const parent = parentElement(t);
    const block = parent ? blockOf(parent) : null;
    if (lastBlock !== null && block !== lastBlock) parts.unshift('.');
    lastBlock = block;
    parts.unshift(piece);
    len += piece.length + 1;
  }
  const joined = normalize(parts.join(' ')).replace(/^\.\s*/, '');
  const t = redact(joined).text;
  if (t.length > MAX_SELECTION_CONTEXT_CHARS) cut = true;
  const out = t.length > MAX_SELECTION_CONTEXT_CHARS ? t.slice(t.length - MAX_SELECTION_CONTEXT_CHARS).trim() : t.trim();
  return { text: out || null, cut, unreadable };
}

const AFTER_WINDOW = 200;
/**
 * The positively visible text right after the selection (re-review B1(a)): the rest of the
 * selection's block plus the next visible block, ≤AFTER_WINDOW characters (redacted). More text in
 * those blocks than the window holds → cut.
 */
function contextAfter(doc: Document, end: Node, endOffset: number, excluded: (el: Element) => boolean, visible: Visible): Scan {
  const body = docBody(doc);
  let unreadable = false;
  if (!body) return { text: null, cut: false, unreadable };
  const parts: string[] = [];
  let len = 0;
  let cut = false;
  const startEl = nodeType(end) === Node.TEXT_NODE ? parentElement(end) : end as Element;
  const blocks: Element[] = startEl ? [blockOf(startEl)] : [];
  if (nodeType(end) === Node.TEXT_NODE && visible(end as Text)) {
    const rest = normalize(textData(end as Text).slice(endOffset));
    if (rest) { parts.push(rest); len += rest.length; }
  }
  const w = treeWalker(doc, body, scanFilter(excluded, () => { unreadable = true; }));
  // Continue after the last node INSIDE the selection: (element, offset) ends point between children.
  let last: Node = end;
  if (nodeType(end) !== Node.TEXT_NODE) {
    const kids = nodeChildNodes(end);
    const k = endOffset > 0 ? kids[endOffset - 1] : undefined;
    if (k) { last = k; for (let c = nodeLastChild(last); c; c = nodeLastChild(last)) last = c; }
  }
  w.currentNode = last;
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (nodeType(n) !== Node.TEXT_NODE) continue;
    const t = n as Text;
    const piece = normalize(textData(t));
    if (!piece || !visible(t)) continue;
    const parent = parentElement(t);
    const block = parent ? blockOf(parent) : null;
    if (block && !blocks.includes(block)) {
      if (blocks.length >= 2) break; // the rest of the block + the next block only
      blocks.push(block);
      parts.push('.');
    }
    if (len >= AFTER_WINDOW) { cut = true; break; }
    parts.push(piece);
    len += piece.length + 1;
  }
  const t = redact(normalize(parts.join(' ')).replace(/^\.\s*/, '').replace(/([.!?:;])\s+\.(?=\s|$)/g, '$1')).text.trim();
  if (t.length > AFTER_WINDOW) cut = true;
  const out = t.slice(0, AFTER_WINDOW + 100).trim();
  return { text: out || null, cut, unreadable };
}

/** Labels of visible active tabs (role=tab, aria-selected=true): they scope the panel content below them. */
function activeTabs(doc: Document, excluded: (el: Element) => boolean): string[] {
  const out: string[] = [];
  for (const t of qsaDoc(doc, '[role="tab"][aria-selected="true"]')) {
    if (!isRendered(t) || excluded(t) || !(t instanceof HTMLElement)) continue;
    const s = redact(normalize(innerText(t))).text.slice(0, MAX_SELECTION_HEADING_CHARS).trim();
    if (s && out.length < 4) out.push(s);
  }
  return out;
}

function readRange(doc: Document, range: Range, excluded: (el: Element) => boolean): Read {
  const html = docElement(doc);
  const body = docBody(doc);
  if (!body || !html) return { status: 'no_selection' };
  const common = rangeCommon(range);
  if (rootNode(common) instanceof ShadowRoot) return { status: 'embedded' }; // inside an embedded component
  if (!contains(body, common)) return { status: 'not_page_text' }; // e.g. selection in <head> or outside the body
  const roots = new Set<Element>([html, body]);
  let docW = Math.max(scrollWidth(html), scrollWidth(body));
  const docH = Math.max(scrollHeight(html), scrollHeight(body));
  const clipsX = (el: Element) => /^(hidden|clip)$/.test(style(el).overflowX);
  if (clipsX(html) || clipsX(body)) docW = Math.min(docW, clientWidth(html));
  const oracle = new VisibilityOracle(doc, { left: 0, top: 0, right: docW, bottom: docH }, roots);
  const scroll = scrollOffsets();
  const visible: Visible = (t) => {
    const parent = parentElement(t);
    if (!parent) return false;
    const styleParent = textAssignedSlot(t) ?? parent;
    return style(styleParent).visibility === 'visible' && oracle.verdict(styleParent, parent, textRect(doc, t), firstLineRect(doc, t), scroll) === 'visible';
  };

  const sc = rangeStartContainer(range), so = rangeStartOffset(range);
  const ec = rangeEndContainer(range), eo = rangeEndOffset(range);
  // A whole page in designMode is editable text, never merchant text (review #7).
  if (docDesignMode(doc).toLowerCase() === 'on') return { status: 'not_page_text' };
  // Inside an embedded component (shadow DOM): not read (capture does not read it either).
  for (const n of [sc, ec, common]) if (rootNode(n) instanceof ShadowRoot) return { status: 'embedded' };
  // A selection boundary (or the common root) inside a form field / editable / excluded node is never page text.
  for (const n of [sc, ec, common]) {
    const el = nodeType(n) === Node.ELEMENT_NODE ? n as Element : parentElement(n);
    if (!el) continue;
    if (closest(el, 'input, textarea, select, option, button, [contenteditable]') || excluded(el)) return { status: 'not_page_text' };
    if (el instanceof HTMLElement && isContentEditable(el)) return { status: 'not_page_text' };
  }
  let bad: Read['status'] | null = null;
  let inside = false;
  const root = nodeType(common) === Node.TEXT_NODE ? (parentElement(common) ?? body) : common;
  const walker = treeWalker(doc, root, (n: Node) => {
    if (!rangeIntersects.call(range, n)) return NodeFilter.FILTER_REJECT;
    if (nodeType(n) === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
    const el = n as Element;
    const tag = tagName(el).toUpperCase();
    if (NEVER_RENDERED.has(tag)) return NodeFilter.FILTER_REJECT;
    if (NOT_PAGE_TEXT.has(tag) || (el instanceof HTMLElement && isContentEditable(el)) || hasAttr(el, 'contenteditable') || excluded(el)) {
      bad ??= 'not_page_text'; return NodeFilter.FILTER_REJECT;
    }
    const sr = anyShadowRoot(el);
    if (sr && hasChildren(sr)) { bad ??= 'embedded'; return NodeFilter.FILTER_REJECT; }
    if (isDisplayed(el) && unreadableAt(el)) inside = true;
    if (!isDisplayed(el) && style(el).display !== 'contents') {
      // Not rendered: if it holds any text the selection would silently differ from what is seen.
      if (normalize(textContent(el) ?? '')) bad ??= 'not_visible';
      return NodeFilter.FILTER_REJECT;
    }
    return NodeFilter.FILTER_SKIP;
  });
  const parts: string[] = [];
  let lastBlock: Element | null = null;
  // Single-text-node selection: the walker's root is its parent, so the node is still visited.
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    const data = textData(t);
    const from = t === sc ? so : 0;
    const to = t === ec ? eo : data.length;
    const piece = data.slice(from, to);
    if (!normalize(piece)) continue;
    const parent = parentElement(t);
    if (!parent) continue;
    const styleParent = textAssignedSlot(t) ?? parent;
    if (style(styleParent).visibility !== 'visible') { bad ??= 'not_visible'; continue; }
    if (!visible(t)) { bad ??= 'not_visible'; continue; }
    const block = blockOf(parent);
    if (lastBlock !== null && block !== lastBlock) parts.push(' ');
    lastBlock = block;
    parts.push(piece);
  }
  if (bad) return { status: bad };
  const norm = normalize(parts.join(''));
  if (!norm) return { status: 'no_selection' };
  const r = redact(norm);
  const text = normalize(r.text);
  if (text.length > MAX_SELECTION_CHARS) return { status: 'too_long' };
  if (!text) return { status: 'no_selection' };
  const redactions = r.counts.email + r.counts.card + r.counts.phone + r.counts.address + r.counts.iban;
  const hs = headingsBefore(doc, sc, excluded, visible);
  const h = hs[hs.length - 1] ?? null;
  const ctx = contextBefore(doc, sc, h, excluded, visible);
  const aft = contextAfter(doc, ec, eo, excluded, visible);
  // The selection's ancestor chain (its paragraph, a title wrapper …) may carry ::before/::after text.
  let chain = false;
  for (let e: Element | null = nodeType(common) === Node.ELEMENT_NODE ? common as Element : parentElement(common); e && e !== body; e = parentElement(e)) if (unreadableAt(e)) { chain = true; break; }
  const outline = [...outlineAbove(hs), ...activeTabs(doc, excluded)].slice(0, 8);
  return {
    status: 'ok', text, heading: headingText(h), context: ctx.text, contextCut: ctx.cut || aft.cut, outline, after: aft.text,
    unreadable: inside || chain || ctx.unreadable || aft.unreadable, redactions,
  };
}

function instantNow(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Answer a validated `sd.captureSelection` request. null = no answer: not the top frame, or the reply
 * could not be produced (an invalid self-made result, or an accessor this browser does not have). The
 * panel then fails closed with its own no_response / invalid_response error; no text is sent.
 */
export function readSelection(doc: Document, req: SelectionRequest, opts: SnapshotOptions): SelectionResult | null {
  if (globalThis.top !== globalThis.self) return null; // top frame only (the panel also injects into frame 0 only)
  try { return readSelectionUnsafe(doc, req, opts); } catch { return null; }
}

function readSelectionUnsafe(doc: Document, req: SelectionRequest, opts: SnapshotOptions): SelectionResult | null {
  const snap = snapshot(doc, opts);
  let origin = '';
  try { origin = new URL(docURL(doc)).origin; } catch { /* opaque */ }
  const demoStore = origin !== '' && origin !== 'null' && opts.demoStoreOrigins.includes(origin);
  const excluded = (el: Element): boolean => demoStore && closest(el, `[${DEMO_CONTROLS_ATTR}]`) !== null;
  const base = {
    type: 'sd.selectionResult' as const, requestId: req.requestId, sanitizedUrl: snap.sanitizedUrl, revision: snap.revision,
    capturedAt: instantNow(), language: snap.language, demoStore,
  };
  let out: SelectionResult;
  if (req.want === 'page_context') out = { ...base, status: 'context_only', selection: null };
  else {
    const sel = docGetSelection.call(doc);
    let read: Read = { status: 'no_selection' };
    if (sel && selRangeCount(sel) > 0) {
      const range = selGetRangeAt.call(sel, 0);
      // F25: the text Square Deal itself selected ("Show on page") is never the user's own answer.
      if (isShownRange(range)) read = { status: 'square_deal_selection' };
      else if (!rangeCollapsed(range)) read = readRange(doc, range, excluded);
    }
    out = read.status === 'ok'
      ? { ...base, status: 'ok', selection: {
          evidenceId: `ev_sel_${sha256Hex(`${snap.sanitizedUrl}\u0000${read.text}`).slice(0, 20)}`, text: read.text,
          heading: read.heading, context: read.context, contextCut: read.contextCut, outline: read.outline, after: read.after, unreadable: read.unreadable, visibility: 'visible', redactions: read.redactions,
          // ADR-0010 v3: possibly-hidden worded text anywhere on this page (counted over the whole page).
          // ADR-0010 v3.1: also any coverage gap (worded content this page's capture did not read).
          // v3.2: and a known-incomplete capture of that page (caps, frames, shadow roots).
          ...((snap.coverage.hiddenWordedRuns ?? 0) + (snap.coverage.unreadWordedContent ?? 0) + snap.coverage.crossOriginFrames + snap.coverage.shadowRootsSkipped > 0
            || snap.coverage.truncated ? { hiddenOnPage: true as const } : {}),
        } }
      : { ...base, status: read.status, selection: null };
  }
  const checked = SelectionResultSchema.safeParse(out);
  return checked.success ? checked.data : null;
}
