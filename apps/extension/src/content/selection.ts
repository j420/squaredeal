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
import { MAX_SELECTION_CHARS, MAX_SELECTION_HEADING_CHARS, SelectionResultSchema, type SelectionRequest, type SelectionResult } from '@sd/domain';
import { DEMO_CONTROLS_ATTR, snapshot, type SnapshotOptions } from './collect.js';
import {
  clientWidth, closest, contains, docBody, docElement, docURL, firstLineRect, hasAttr, isContentEditable, isDisplayed, isRendered,
  nodeType, parentElement, qsaDoc, scrollHeight, scrollOffsets, scrollWidth, style, tagName, textAssignedSlot, textData, textRect, treeWalker,
} from './dom.js';
import { VisibilityOracle } from './visibility.js';
import { redact } from './redact.js';
import { sha256Hex } from './digest.js';

// Clobbering-safe accessors (same pattern as dom.ts), captured once at load.
function getter<T, R>(proto: object, name: string): (obj: T) => R {
  let p: object | null = proto;
  while (p) {
    const d = Object.getOwnPropertyDescriptor(p, name);
    if (d?.get) { const g = d.get; return (obj: T) => g.call(obj) as R; }
    p = Object.getPrototypeOf(p) as object | null;
  }
  throw new Error(`no getter ${name}`);
}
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

const INVISIBLE_CHARS = /\p{Cf}/gu;
const normalize = (s: string): string => s.normalize('NFC').replace(INVISIBLE_CHARS, '').replace(/\s+/g, ' ').trim();
/** Elements whose contents are never page text for this purpose (same family as capture's SKIP_TAGS). */
const NOT_PAGE_TEXT = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'OPTGROUP', 'DATALIST', 'BUTTON']);
const NEVER_RENDERED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK']);
const INLINE_DISPLAY = /^(inline|inline-block|inline-flex|inline-grid|contents|ruby|ruby-text)$/;

type Read = { status: 'ok'; text: string; heading: string | null; redactions: number } | { status: Exclude<SelectionResult['status'], 'ok' | 'context_only'> };

function blockOf(el: Element): Element {
  for (let e: Element | null = el; e; e = parentElement(e)) if (!INLINE_DISPLAY.test(style(e).display)) return e;
  return el;
}

/** The nearest rendered heading that precedes `start` in document order (or contains it). */
function headingBefore(doc: Document, start: Node, excluded: (el: Element) => boolean): string | null {
  let best: Element | null = null;
  for (const h of qsaDoc(doc, 'h1, h2, h3, h4, h5, h6, [role="heading"]')) {
    if (!isRendered(h) || excluded(h)) continue;
    const pos = nodeCompare.call(start, h);
    const before = (pos & Node.DOCUMENT_POSITION_PRECEDING) !== 0 || contains(h, start);
    if (before) best = h; // qsa returns document order: the last match before `start` wins
  }
  if (!best || !(best instanceof HTMLElement)) return null;
  const t = redact(normalize(innerText(best))).text.slice(0, MAX_SELECTION_HEADING_CHARS).trim();
  return t || null;
}

function readRange(doc: Document, range: Range, excluded: (el: Element) => boolean): Read {
  const html = docElement(doc);
  const body = docBody(doc);
  if (!body || !html) return { status: 'no_selection' };
  const common = rangeCommon(range);
  if (!contains(body, common)) return { status: 'not_page_text' }; // e.g. selection in <head> or outside the body
  const roots = new Set<Element>([html, body]);
  let docW = Math.max(scrollWidth(html), scrollWidth(body));
  const docH = Math.max(scrollHeight(html), scrollHeight(body));
  const clipsX = (el: Element) => /^(hidden|clip)$/.test(style(el).overflowX);
  if (clipsX(html) || clipsX(body)) docW = Math.min(docW, clientWidth(html));
  const oracle = new VisibilityOracle(doc, { left: 0, top: 0, right: docW, bottom: docH }, roots);
  const scroll = scrollOffsets();

  const sc = rangeStartContainer(range), so = rangeStartOffset(range);
  const ec = rangeEndContainer(range), eo = rangeEndOffset(range);
  // A selection boundary inside a form field / editable / excluded node is never page text.
  for (const n of [sc, ec]) {
    const el = nodeType(n) === Node.ELEMENT_NODE ? n as Element : parentElement(n);
    if (!el) continue;
    if (closest(el, 'input, textarea, select, option, button, [contenteditable]') || excluded(el)) return { status: 'not_page_text' };
  }
  let bad: Read['status'] | null = null;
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
    if (oracle.verdict(styleParent, parent, textRect(doc, t), firstLineRect(doc, t), scroll) !== 'visible') { bad ??= 'not_visible'; continue; }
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
  return { status: 'ok', text, heading: headingBefore(doc, sc, excluded), redactions };
}

function instantNow(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Answer a validated `sd.captureSelection` request. null = this frame must not answer (not top). */
export function readSelection(doc: Document, req: SelectionRequest, opts: SnapshotOptions): SelectionResult | null {
  if (globalThis.top !== globalThis.self) return null; // top frame only (the panel also injects into frame 0 only)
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
      if (!rangeCollapsed(range)) read = readRange(doc, range, excluded);
    }
    out = read.status === 'ok'
      ? { ...base, status: 'ok', selection: {
          evidenceId: `ev_sel_${sha256Hex(`${snap.sanitizedUrl}\u0000${read.text}`).slice(0, 20)}`, text: read.text,
          heading: read.heading, visibility: 'visible', redactions: read.redactions,
        } }
      : { ...base, status: read.status, selection: null };
  }
  const checked = SelectionResultSchema.safeParse(out);
  return checked.success ? checked.data : null;
}
