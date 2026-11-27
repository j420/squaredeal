/**
 * One synchronous, read-only snapshot of the page's visible semantic text (F19, F25 capture).
 *
 * What is read: rendered text nodes (grouped into blocks), the visible text of links whose text
 * suggests policy/terms/cancel (+ their pathname, never query/fragment), checkbox/radio/select
 * state + label, the document title/lang and the URL origin+path.
 * What is never read: input/textarea values, contenteditable text, <select> options of
 * sensitive fields, non-rendered nodes (display:none, hidden, template…), text whose own computed
 * visibility is hidden/collapse, <script>/<style>/<noscript>, cross-origin frames, shadow-root
 * internals (counted in coverage.shadowRootsSkipped), arbitrary attributes, cookies, storage.
 * Attributes consulted (never emitted): href (pathname only), lang, type, autocomplete,
 * name/id (sensitivity classification, radio/select group scope), aria-label(ledby), role,
 * aria-hidden, inert, contenteditable.
 *
 * Line grouping (SP-1): a row container — computed display flex/inline-flex with flex-direction row,
 * or grid/inline-grid — whose rendered element children are 2…LINE_MAX_ITEMS short inline-text leaves
 * (phrasing elements, a generic div or dt/dd; never a paragraph, list or sectioning element)
 * (≤ LINE_ITEM_MAX_CHARS each, no controls/links/labels/buttons inside, no block-level descendants,
 * no loose text of its own) that are laid out on ONE line (every item's box vertically overlaps the
 * first item's box) is read as one snippet: the items' texts in DOM order joined with ": " (just a
 * space after a label that already ends in punctuation). So "<p class=total><span>Due today</span>
 * <strong>$0.00</strong></p>" (flex items compute to display:block) becomes "Due today: $0.00", not two
 * snippets. Visibility is still decided per text run: if any run of the line is not 'visible', the
 * line is NOT merged and each item becomes its own snippet exactly as without grouping, so a
 * suspicious item is never joined to visible text. Labels, buttons, headings and links are never
 * line containers (their own rules apply). Attribution (controlId) uses the container's DOM position,
 * which is the items' position as well.
 *
 * F41 measured metrics (Snippet.metrics, optional): font size, composited text/background colour,
 * effective opacity, document-coordinate box and first-screen overlap of each snippet, from the
 * style parents and text/line boxes this walk already reads for the visibility verdict plus a few
 * memoised getComputedStyle reads per style parent and one document.fonts read (see metricsOf).
 * No DOM writes, no listeners, no hit-tests beyond the visibility verdict's own. DECLARED styles
 * only, not pixels: adversarial CSS can make what is drawn differ. Fail closed: a metric the runs
 * disagree on, or that a known construct makes unreliable, is absent, never 0. They
 * are NOT in the evidence ids or the semantic revision (semanticRevision strips them).
 *
 * Deterministic: same DOM + layout → same snippets, ids, order and revision.
 */
import { MAX_METRIC_COORD_PX, MAX_METRIC_FONT_FAMILY_CHARS, MAX_METRIC_FONT_PX, MAX_SNIPPETS, MAX_SNIPPET_CHARS, countsAsHiddenText, type ControlObs, type Snippet, type SnippetMetrics } from '@sd/domain';
import {
  anyShadowRoot, attr, byId, childNodesOf, clientWidth, closest, contains, docBody, docElement, docTitle, docURL, firstLineRect, hasAttr,
  hasChildren, iframeContentDocument, inputChecked, inputDisabled, inputLabels, inputType, isContentEditable, isDisplayed,
  isRendered, labelControl, nodeType, optionText, parentElement, qsaDoc, rectOf, scrollHeight, scrollOffsets, scrollWidth,
  qsaEl, selectDisabled, selectLabels, selectSelectedOptions, style, tagName, textAssignedSlot, textContentOf, textData, textRect, treeWalker, viewport,
  imgComplete, imgNaturalWidth, inputDefaultValue, inputReadOnly, inputValue, pseudoStyle, textareaDefaultValue, textareaDisabled, textareaReadOnly, textareaValue,
} from './dom.js';
import { VisibilityOracle, type Rgba, type Verdict } from './visibility.js';
import { addCounts, redact, zeroCounts, type RedactionCounts } from './redact.js';
import { canonicalJson, sha256Hex, type Json } from './digest.js';
import { lazyGetter } from './lazy.js';
import { pseudoContentText } from './coverage-pure.js';

export const MAX_TEXT_NODES = 20_000;
export const MAX_SUSPICIOUS = 40;
export const MAX_CONTROLS = 24;
export const MIN_FRAME_PX = 16;
export const TERMS_CLAUSE_MIN = 60;
/** Line grouping (SP-1): at most this many items in one row container, each at most this long. */
export const LINE_MAX_ITEMS = 4;
export const LINE_ITEM_MAX_CHARS = 80;
const LINE_SEPARATOR = ': ';
/** Never line containers (their own rules apply), and never line items. */
const LINE_EXCLUDED_TAGS = new Set(['LABEL', 'BUTTON', 'A', 'AREA', 'SUMMARY', 'LEGEND', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SELECT', 'OPTION', 'TEXTAREA', 'INPUT']);
/** Line items must be phrasing-like (span, strong, data, time …), a generic div, or a dt/dd pair; paragraphs and sectioning blocks never are. */
const LINE_ITEM_BLOCKED_TAGS = new Set(['P', 'LI', 'UL', 'OL', 'DL', 'TABLE', 'TR', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'NAV', 'ASIDE', 'MAIN', 'FORM',
  'FIELDSET', 'BLOCKQUOTE', 'PRE', 'FIGURE', 'DETAILS', 'DIALOG', 'ADDRESS', 'CAPTION', 'FIGCAPTION', 'OUTPUT']);
const LINE_EXCLUDED_ROLES = new Set(['button', 'heading', 'link', 'checkbox', 'radio', 'switch', 'option', 'textbox', 'combobox']);
const LINE_INNER_BLOCKERS = 'input, select, textarea, button, label, a[href], area[href], iframe, object, embed, [contenteditable], [role="button" i], [role="link" i]';

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'OPTION', 'OPTGROUP', 'DATALIST',
  'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'CANVAS', 'SVG', 'MATH', 'INPUT', 'HEAD', 'TITLE', 'META', 'LINK', 'AUDIO', 'VIDEO']);
const BLOCK_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'LI', 'DT', 'DD', 'TD', 'TH', 'CAPTION', 'FIGCAPTION',
  'BLOCKQUOTE', 'LABEL', 'BUTTON', 'SUMMARY', 'LEGEND', 'OUTPUT', 'ASIDE', 'HEADER', 'FOOTER', 'SECTION', 'ARTICLE', 'MAIN',
  'NAV', 'FORM', 'FIELDSET', 'DIV', 'UL', 'OL', 'DL', 'TABLE', 'TR', 'ADDRESS', 'PRE', 'BODY', 'DETAILS', 'DIALOG', 'FIGURE']);
const BLOCK_DISPLAY = /^(block|list-item|table|table-cell|table-row|table-caption|flex|grid|flow-root)$/;
const BLOCK_ROLES = new Set(['button', 'heading', 'alert', 'status', 'note', 'dialog', 'alertdialog', 'listitem', 'cell', 'row']);

const TOTAL_RE = /\b(total|due today|amount due|you pay|pay today|charged today|today's charge|grand total|subtotal|balance due)\b/i;
const MONEY_RE = /(?:[$€£₹¥]\s?\d|\b\d(?:[\d,.]*\d)?\s?(?:USD|EUR|GBP|INR|JPY|CAD|AUD)\b)/;
const TERMS_RE = /\b(renews?|renewal|renewing|auto-?renew\w*|cancel\w*|trial|terms|refunds?|refundable|billing|billed|bills|subscriptions?|recurring|commitment|fees?|polic(y|ies)|agree\w*|charged?|charges|until you|per (month|year|week)|monthly|annually|yearly|minimum term|notice period)\b/i;
const POLICY_LINK_RE = /\b(terms|conditions|polic(y|ies)|cancel\w*|refunds?|returns?|privacy|subscriptions?|renew\w*|auto-?renew\w*|billing|agreement|fine print|legal|faq|help|trial)\b/i;
const SENSITIVE_AUTOCOMPLETE = /\b(cc-[a-z-]+|email|tel(-[a-z-]+)?|street-address|address-line\d|address-level\d|postal-code|country(-name)?|name|given-name|family-name|additional-name|honorific-\w+|bday(-\w+)?|username|new-password|current-password|one-time-code|organization)\b/i;
const SENSITIVE_NAME = /(card|cc-?(num|number|exp|csc)|cvv|cvc|csc|iban|account|e-?mail|phone|mobile|\btel\b|address|street|\bzip\b|postal|postcode|passw|ssn|\btax\b|birth|\bdob\b|first.?name|last.?name|full.?name|country)/i;
const INVISIBLE_CHARS = /\p{Cf}/gu; // format chars: soft hyphen, zero-width, bidi controls, BOM

const ROLE_RANK: Record<Snippet['role'], number> = { total: 0, price: 1, control_label: 2, terms: 3, button_label: 4, policy_link: 5, notice: 6, heading: 7, other: 8 };

/**
 * `item`: for a run inside a line container, the line item (direct child) it belongs to.
 * `sp`/`rect`/`line`: the run's style parent, text box and first line box, already read for the
 * visibility verdict and kept only so F41 metrics reuse them (no extra geometry reads).
 */
type Run = { text: string; vis: Verdict; item?: Element; sp?: Element; rect?: DOMRect; line?: DOMRect | null };
/** `anchor`: the element whose DOM position attributes the snippet to a control (block, link or control). */
type Cand = { key: [number, number]; role: Snippet['role']; text: string; vis: Verdict; block: Element | null; anchor: Element | null; forced?: boolean; mruns?: readonly Run[] };
type CtlDraft = { el: Element; kind: ControlObs['kind']; label: Cand; state: string; disabled: boolean; group: string | null };
/** Ancestors at which the "exactly one control" attribution walk stops (page-level containers). */
const ATTRIBUTION_STOP = new Set(['BODY', 'HTML', 'MAIN', 'FORM']);
const CONTROL_SELECTOR = 'input[type="checkbox" i], input[type="radio" i], select';

export type Snapshot = {
  snippets: Snippet[]; controls: ControlObs[]; revision: string; title: string; language: string; sanitizedUrl: string;
  coverage: { crossOriginFrames: number; truncated: boolean; excludedSensitiveFields: number; redactions: number; shadowRootsSkipped: number; hiddenWordedRuns?: number; unreadWordedContent?: number };
  /** Per-type breakdown (diagnostics; the contract carries the total in coverage.redactions). */
  redactionsByType: RedactionCounts;
  /**
   * In-memory only, never serialized: the element behind each reported controlId. Used by the
   * F32 action module (content/action.ts) to resolve the one control it may change.
   */
  controlElements: ReadonlyMap<string, Element>;
};

/**
 * Join two adjacent text runs. Adjacent inline elements (`<span>…72 hours.</span><span>Cancellation…`)
 * render with visual separation but no whitespace in the DOM; insert one space after sentence
 * punctuation before a letter so sentences are not glued. Digits are never split ("$9." + "99").
 */
function joinRun(a: string, b: string): string {
  return /[.!?;:]$/.test(a) && /^\p{L}/u.test(b) ? `${a} ${b}` : a + b;
}
/** Path → safe display: each segment percent-decoded, then id-like segments masked and PII redacted. */
function sanitizePath(pathname: string, red: (s: string) => string): string {
  return pathname.split('/').map((seg) => {
    let d = seg;
    try { d = decodeURIComponent(seg); } catch { /* keep raw */ }
    if (/\d{6,}/.test(d) || (d.length >= 20 && /^[A-Za-z0-9_-]+$/.test(d) && /\d/.test(d) && /[A-Za-z]/.test(d))) return '[id]';
    return red(d);
  }).join('/');
}

const normalize = (s: string): string => s.normalize('NFC').replace(INVISIBLE_CHARS, '').replace(/\s+/g, ' ').trim();

/**
 * F19 semantic revision: SHA-256 over the canonical JSON of the snippets WITHOUT their F41
 * `metrics` (layout/styling is not meaning) plus the controls. For a capture without metrics this
 * is byte-for-byte the pre-F41 revision.
 */
export function semanticRevision(snippets: readonly Snippet[], controls: readonly ControlObs[]): string {
  const bare = snippets.map((s) => {
    if (s.metrics === undefined) return s;
    const rest: Snippet = { ...s };
    delete rest.metrics;
    return rest;
  });
  return `sha256:${sha256Hex(canonicalJson({ snippets: bare, controls } as unknown as Json))}`;
}

const rgb = (c: Rgba): { r: number; g: number; b: number } => ({
  r: Math.min(255, Math.max(0, Math.round(c.r))), g: Math.min(255, Math.max(0, Math.round(c.g))), b: Math.min(255, Math.max(0, Math.round(c.b))),
});
const inCoord = (v: number): boolean => Number.isFinite(v) && Math.abs(v) <= MAX_METRIC_COORD_PX;

/** Rendered first-line height ÷ computed font size outside this range: the CSS px value is not what is drawn (F41, fail closed). */
/** A snippet made of more text runs than this gets no F41 metrics at all (cost bound; such long mixed blocks are not measured). */
export const MAX_METRIC_RUNS = 64;
export const LINE_TO_FONT_MIN = 0.9;
export const LINE_TO_FONT_MAX = 2.0;
const sameRgb = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }): boolean => a.r === b.r && a.g === b.g && a.b === b.b;

/**
 * Read-only, fail-closed check of document.fonts (F41 size): true when any loaded or declared
 * FontFace has size-adjust ≠ 100% or ascent/descent-override ≠ normal (glyphs then render at
 * another size than the CSS font size), or when the set cannot be read. Prototype accessors are
 * resolved lazily (content/lazy.ts) so a page cannot clobber them by named access.
 */
const docFonts = lazyGetter<Document, FontFaceSet>(() => Document.prototype, 'fonts');
const faceSizeAdjust = lazyGetter<FontFace, string>(() => globalThis.FontFace?.prototype, 'sizeAdjust');
const faceAscent = lazyGetter<FontFace, string>(() => globalThis.FontFace?.prototype, 'ascentOverride');
const faceDescent = lazyGetter<FontFace, string>(() => globalThis.FontFace?.prototype, 'descentOverride');
export function fontMetricsOverridden(doc: Document): boolean {
  try {
    const set = docFonts(doc);
    const forEach = (globalThis.FontFaceSet?.prototype as { forEach?: (this: FontFaceSet, cb: (f: FontFace) => void) => void } | undefined)?.forEach;
    if (!forEach) return true;
    let any = false;
    forEach.call(set, (f: FontFace) => {
      if (any) return;
      const sa = faceSizeAdjust(f).trim(), a = faceAscent(f).trim(), d = faceDescent(f).trim();
      if (!(sa === '100%' || sa === '') || !(a === 'normal' || a === '') || !(d === 'normal' || d === '')) any = true;
    });
    return any;
  } catch { return true; }
}

/**
 * F41 font weight, read-only and fail-closed: the web-font faces document.fonts declares.
 *  - `null`: the set cannot be read, or ANY face is variable (a weight range such as "100 900", or
 *    variation settings other than normal): no font weight is reported anywhere on the page.
 *  - otherwise: for each declared family (unquoted, lower-case), the single weights of its LOADED faces.
 *    A run whose first family is a declared web font gets a weight only when one of those equals its
 *    computed weight; any other weight is synthesised or substituted by the browser (font-synthesis),
 *    so it is not reported. A family not declared here is a local/system font: its weight is reported
 *    as declared only (labelled; what is drawn is not checked).
 */
const faceWeight = lazyGetter<FontFace, string>(() => globalThis.FontFace?.prototype, 'weight');
const faceFamily = lazyGetter<FontFace, string>(() => globalThis.FontFace?.prototype, 'family');
const faceStatus = lazyGetter<FontFace, string>(() => globalThis.FontFace?.prototype, 'status');
const faceVariation = (f: FontFace): string => {
  const d = globalThis.FontFace ? Object.getOwnPropertyDescriptor(globalThis.FontFace.prototype, 'variationSettings') : undefined;
  return d?.get ? String(d.get.call(f)) : 'normal';
};
export type WebFontWeights = ReadonlyMap<string, ReadonlySet<number>>;
const unquoteFamily = (f: string): string => f.trim().replace(/^(["'])(.*)\1$/, '$2').trim().toLowerCase();
const KEYWORD_WEIGHT: Readonly<Record<string, number>> = { normal: 400, bold: 700 };
export function webFontWeights(doc: Document): WebFontWeights | null {
  try {
    const set = docFonts(doc);
    const forEach = (globalThis.FontFaceSet?.prototype as { forEach?: (this: FontFaceSet, cb: (f: FontFace) => void) => void } | undefined)?.forEach;
    if (!forEach) return null;
    const out = new Map<string, Set<number>>();
    let variable = false;
    forEach.call(set, (f: FontFace) => {
      if (variable) return;
      const w = faceWeight(f).trim().toLowerCase();
      const n = KEYWORD_WEIGHT[w] ?? (/^\d+(\.\d+)?$/.test(w) ? Number(w) : Number.NaN);
      const vs = faceVariation(f).trim();
      if (!Number.isFinite(n) || !(vs === 'normal' || vs === '')) { variable = true; return; } // range / variable / unreadable
      const fam = unquoteFamily(faceFamily(f));
      const ws = out.get(fam) ?? new Set<number>();
      if (faceStatus(f) === 'loaded') ws.add(n);
      out.set(fam, ws);
    });
    return variable ? null : out;
  } catch { return null; }
}
/** First family of a computed font-family list (unquoted, lower-case); '' when unparseable. */
export function firstFamily(list: string): string {
  const m = /^\s*("[^"]*"|'[^']*'|[^,]*)/.exec(list);
  return m ? unquoteFamily(m[1] ?? '') : '';
}

/**
 * F41 measured style metrics for the runs of one snippet: DECLARED styles (what the page's CSS
 * sets), not pixels. Read-only and FAIL-CLOSED: a metric is reported only when EVERY run of the
 * snippet agrees on it and no known construct makes it differ from what is drawn; otherwise it is
 * ABSENT, never 0 and never one run standing for the others. Adversarial CSS can still make the
 * rendered page differ (no pixel check; the N6 vision part is not built).
 *  - fontPx (CSS font size): every run's computed font-size is equal, no element in any run's
 *    flattened chain is transformed/scaled/rotated/zoomed, no ::first-line/::first-letter resizes it,
 *    no FontFace overrides size-adjust/ascent/descent (`fontsOverridden`), and every run's first
 *    line box is LINE_TO_FONT_MIN..MAX times that size.
 *  - color/background: every run has an establishable declared composite (see
 *    VisibilityOracle.textColours for the fail-closed constructs) and all runs are equal.
 *    It is also absent when font-size-adjust, small caps or sub/superscript glyph variants apply.
 *  - fontWeight / fontFamily (declared; own components, never folded into fontPx): every run equal;
 *    weight absent under font-variation-settings, a text stroke, a font-restyling pseudo-element, a
 *    variable FontFace anywhere on the page, or a web font with no loaded face of that weight
 *    (`webFontWeights`).
 *  - opacity: every run equal.
 *  - box/inInitialViewport: union of the run boxes; absent when any run is in a fixed/sticky chain.
 * Reads: the style parents, text boxes and first line boxes the walk already read, plus memoised
 * getComputedStyle reads of each run's style parent, its pseudo-elements, its ancestors, their
 * children up to the opaque background and, for table cells, the table's col/colgroup/row
 * elements; two passes over document.fonts per snapshot (overrides; web-font weights). No other geometry reads, no hit-tests, no
 * DOM writes.
 */
function metricsOf(runs: readonly Run[], oracle: VisibilityOracle, scroll: { x: number; y: number }, vp: { w: number; h: number } | null, fontsOverridden: boolean, weights: WebFontWeights | null): SnippetMetrics | undefined {
  const out: SnippetMetrics = {};
  const measured = runs.filter((r) => r.sp !== undefined && normalize(r.text) !== '');
  if (measured.length > 0 && measured.length === runs.filter((r) => normalize(r.text) !== '').length) {
    const fonts: number[] = [];
    let fontOk = !fontsOverridden;
    for (const r of measured) {
      const sp = r.sp as Element;
      let f = Number.NaN;
      let glyphScaled = true; // font-size-adjust, small caps or sub/superscript glyphs: drawn at another size than font-size
      try {
        const cs = style(sp);
        f = Number.parseFloat(cs.fontSize);
        const set = (p: string, none: string): boolean => { const v = cs.getPropertyValue(p); return v !== '' && v !== none; }; // '' = property unsupported here, so it cannot apply
        glyphScaled = set('font-size-adjust', 'none')
          || set('font-variant-caps', 'normal')
          || set('font-variant-position', 'normal');
      } catch { /* unknown */ }
      let scaled = true;
      try { scaled = oracle.scaled(sp); } catch { /* unknown: treat as scaled */ }
      let pseudoSize = true; // a ::first-line/::first-letter with another font-size (or font-size-adjust)
      try { pseudoSize = oracle.pseudoText(sp).some((x) => x.fontPx !== f) || oracle.pseudoFont(sp); } catch { /* unknown: fail closed */ }
      if (!Number.isFinite(f) || f <= 0 || f > MAX_METRIC_FONT_PX || scaled || pseudoSize || glyphScaled) { fontOk = false; break; }
      const lh = r.line?.height;
      if (lh === undefined || !(lh / f >= LINE_TO_FONT_MIN && lh / f <= LINE_TO_FONT_MAX)) { fontOk = false; break; }
      fonts.push(f);
    }
    if (fontOk && fonts.every((f) => f === fonts[0])) out.fontPx = Math.round((fonts[0] as number) * 100) / 100;

    // Declared font weight and family: their own components, never folded into fontPx (fail closed, see SnippetMetricsSchema).
    let weight: number | null = null, family: string | null = null;
    let weightOk = weights !== null, familyOk = true;
    for (const r of measured) {
      const sp = r.sp as Element;
      let w = Number.NaN, fam = '', vs = '', stroke = Number.NaN, pseudo = true;
      try {
        const cs = style(sp);
        w = Number(cs.getPropertyValue('font-weight'));
        fam = cs.getPropertyValue('font-family').replace(/\s+/g, ' ').trim();
        vs = cs.getPropertyValue('font-variation-settings');
        stroke = Number.parseFloat(cs.getPropertyValue('-webkit-text-stroke-width') || '0');
      } catch { /* unknown */ }
      try { pseudo = oracle.pseudoFont(sp); } catch { /* unknown: fail closed */ }
      const famOk = !pseudo && fam !== '' && fam.length <= MAX_METRIC_FONT_FAMILY_CHARS && /^[\x20-\x7e]+$/.test(fam);
      if (!famOk || (family !== null && family !== fam)) familyOk = false;
      else family = fam;
      let wOk = !pseudo && Number.isInteger(w) && w >= 1 && w <= 1000 && (vs === 'normal' || vs === '') && stroke === 0;
      if (wOk && weights) {
        const faces = weights.get(firstFamily(fam));
        if (faces !== undefined && !faces.has(w)) wOk = false; // a web font without a loaded face of this weight: synthesised/substituted
      }
      if (!wOk || (weight !== null && weight !== w)) weightOk = false;
      else weight = w;
    }
    if (weightOk && weight !== null) out.fontWeight = weight;
    if (familyOk && family !== null) out.fontFamily = family;

    let colours: { color: { r: number; g: number; b: number }; background: { r: number; g: number; b: number } } | null = null;
    let colourOk = true;
    for (const r of measured) {
      let c: ReturnType<VisibilityOracle['textColours']>;
      try { c = oracle.textColours(r.sp as Element); } catch { c = null; }
      if (!c) { colourOk = false; break; }
      const x = { color: rgb(c.fg), background: rgb(c.bg) };
      if (colours && (!sameRgb(colours.color, x.color) || !sameRgb(colours.background, x.background))) { colourOk = false; break; }
      colours = x;
    }
    if (colourOk && colours) { out.color = colours.color; out.background = colours.background; }

    const ops = measured.map((r) => { try { return oracle.opacity(r.sp as Element); } catch { return null; } });
    if (ops.every((o) => o !== null && o === ops[0])) out.opacity = Math.round((ops[0] as number) * 1000) / 1000;
  }
  let pinned = true;
  try { pinned = runs.some((r) => !r.sp || oracle.pinned(r.sp)); } catch { /* unknown: no box */ }
  if (pinned) return Object.keys(out).length > 0 ? out : undefined;
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const run of runs) {
    const x = run.rect;
    if (!x || !(x.width > 0) || !(x.height > 0)) continue;
    l = Math.min(l, x.left + scroll.x); t = Math.min(t, x.top + scroll.y); r = Math.max(r, x.right + scroll.x); b = Math.max(b, x.bottom + scroll.y);
  }
  if (inCoord(l) && inCoord(t) && inCoord(r) && inCoord(b) && r > l && b > t) {
    const left = Math.floor(l), top = Math.floor(t);
    const box = { left, top, width: Math.max(1, Math.ceil(r) - left), height: Math.max(1, Math.ceil(b) - top) };
    if (box.width <= MAX_METRIC_COORD_PX && box.height <= MAX_METRIC_COORD_PX) {
      out.box = box;
      if (vp && vp.w > 0 && vp.h > 0) out.inInitialViewport = l < vp.w && r > 0 && t < vp.h && b > 0;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function chunk(text: string): string[] {
  const out: string[] = [];
  let t = text;
  while (t.length > MAX_SNIPPET_CHARS) {
    let cut = t.lastIndexOf(' ', MAX_SNIPPET_CHARS);
    if (cut < MAX_SNIPPET_CHARS / 2) cut = MAX_SNIPPET_CHARS;
    out.push(t.slice(0, cut).trim());
    t = t.slice(cut).trim();
  }
  if (t) out.push(t);
  return out;
}

function roleOf(el: Element | null, text: string): Snippet['role'] {
  if (el) {
    const tag = tagName(el).toUpperCase();
    const role = (attr(el, 'role') ?? '').toLowerCase();
    if (/^H[1-6]$/.test(tag) || role === 'heading') return 'heading';
    if (tag === 'BUTTON' || role === 'button') return 'button_label';
    if (tag === 'LABEL') return 'control_label';
  }
  if (TOTAL_RE.test(text) && MONEY_RE.test(text)) return 'total';
  // A sentence-length clause about renewal/cancellation is terms even when it quotes a price.
  if (TERMS_RE.test(text) && text.length >= TERMS_CLAUSE_MIN) return 'terms';
  if (MONEY_RE.test(text)) return 'price';
  if (TERMS_RE.test(text)) return 'terms';
  if (el) {
    const tag = tagName(el).toUpperCase();
    const role = (attr(el, 'role') ?? '').toLowerCase();
    if (tag === 'ASIDE' || tag === 'OUTPUT' || role === 'alert' || role === 'status' || role === 'note') return 'notice';
  }
  return 'other';
}

function sanitizeGroup(name: string | null): string | null {
  if (!name) return null;
  const g = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 48);
  return g || null;
}

function isSensitiveField(el: Element): boolean {
  const tag = tagName(el).toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT' && tag !== 'SELECT') return el instanceof HTMLElement && isContentEditable(el) && hasAttr(el, 'contenteditable');
  if (tag === 'INPUT') {
    const t = inputType(el as HTMLInputElement).toLowerCase();
    if (t === 'checkbox' || t === 'radio' || t === 'hidden' || t === 'submit' || t === 'button' || t === 'reset' || t === 'image') return false;
    if (t === 'password' || t === 'email' || t === 'tel') return true;
  }
  const ac = attr(el, 'autocomplete') ?? '';
  if (SENSITIVE_AUTOCOMPLETE.test(ac)) return true;
  return SENSITIVE_NAME.test(`${attr(el, 'name') ?? ''} ${attr(el, 'id') ?? ''}`);
}

/**
 * Demo-store harness UI (lane D: scenario switcher, demo clock, mutation lab) is marked with
 * `[data-sd-demo-controls]`. It is excluded ONLY on demo-store origins fixed at build time;
 * on every other origin the attribute is ignored, so a real page cannot use it to hide text.
 */
export const DEMO_CONTROLS_ATTR = 'data-sd-demo-controls';
/**
 * `metrics: true` also records the F41 metrics. OPT-IN (default false): only the user-initiated
 * capture reply needs them; revision rechecks, Show on page, selection and the F32 action module
 * use the snapshot for text/revision only (metrics never change either).
 */
export type SnapshotOptions = { demoStoreOrigins: readonly string[]; metrics?: boolean };

/** True when `node` lies inside the demo-store harness UI that this build excludes on this origin. */
export function isExcludedDemoNode(doc: Document, node: Node, opts: SnapshotOptions): boolean {
  let origin: string;
  try { origin = new URL(docURL(doc)).origin; } catch { return false; }
  if (!opts.demoStoreOrigins.includes(origin)) return false;
  const el = nodeType(node) === Node.ELEMENT_NODE ? node as Element : parentElement(node);
  return el !== null && closest(el, `[${DEMO_CONTROLS_ATTR}]`) !== null;
}

/**
 * F25 "Show on page" (content/show-on-page.ts): told, in document order and during the SAME walk,
 * about every text node the snapshot reads as 'visible' (never suspicious or unread text), with the
 * block it belongs to (a line item for SP-1 lines), and about every whitespace-only text node the
 * walk passes over (block `undefined`: it can only separate words, it is never matched).
 * Read-only; it does not change the snapshot.
 */
export type VisibleTextSink = (node: Text, block: Element | null | undefined) => void;

const HAS_WORD = /[\p{L}\p{N}]/u;
const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'number']);
/**
 * ADR-0010 v3.1: unread worded content of one element (0 or more), counted only. Never read into a
 * snippet. Contenteditable roots and readonly/disabled field values are only TESTED for a letter or
 * digit; their text is never kept. Legitimately readable unread text (SVG <text>/<title>, MathML,
 * broken-image alt) goes through the same benign allowlist as hidden runs. Structural exclusions only:
 * an SVG title inside an aria-hidden SVG is not exposed; empty alt is decorative.
 */
function unreadContentOf(el: Element, tag: string): number {
  if (el instanceof HTMLElement && isContentEditable(el)) {
    const p = parentElement(el);
    if (p instanceof HTMLElement && isContentEditable(p)) return 0; // only the editable root counts
    if (!isDisplayed(el)) return 0;
    // v3.2: an editable root's own ::before/::after counts too (an empty host can still show text).
    return (HAS_WORD.test(textContentOf(el) ?? '') ? 1 : 0) + pseudoContentCount(el);
  }
  if (tag === 'SVG') {
    if (!isDisplayed(el)) return 0;
    let n = 0;
    for (const t of qsaEl(el, 'text')) if (!closest(parentElement(t) ?? el, 'text') && countsAsHiddenText(textContentOf(t) ?? '')) n += 1;
    if (attr(el, 'aria-hidden') !== 'true') for (const t of qsaEl(el, 'title')) if (countsAsHiddenText(textContentOf(t) ?? '')) n += 1;
    // v3.2: HTML inside <foreignObject> is rendered but never walked.
    for (const f of qsaEl(el, 'foreignObject')) if (countsAsHiddenText(textContentOf(f) ?? '')) n += 1;
    return n;
  }
  if (tag === 'MATH') return isDisplayed(el) && countsAsHiddenText(textContentOf(el) ?? '') ? 1 : 0;
  // v3.2: <object> fallback content is rendered when the object fails, and is never walked.
  if (tag === 'OBJECT') return isDisplayed(el) && countsAsHiddenText(textContentOf(el) ?? '') ? 1 : 0;
  if (tag === 'INPUT') {
    const i = el as HTMLInputElement;
    if (!isRendered(i)) return 0;
    const type = inputType(i).toLowerCase();
    // v3.2: button-like labels and an image input's alt are merchant text shown on screen.
    if (type === 'button' || type === 'submit' || type === 'reset') return countsAsHiddenText(inputValue(i)) ? 1 : 0;
    if (type === 'image') return countsAsHiddenText(attr(i, 'alt') ?? '') ? 1 : 0;
    if (!TEXT_INPUT_TYPES.has(type)) return 0;
    // Personal-data fields (password/email/tel, personal autocomplete or names) are never tested at all:
    // not their value, not their placeholder, not whether they are empty.
    if (isSensitiveNamedField(i)) return 0;
    const value = inputValue(i);
    // A readonly/disabled field shows merchant text; an editable one only while it still holds the
    // merchant's default (never anything the user typed). Personal-data fields are never tested.
    // Only presence is tested; the string is never kept or emitted.
    const merchantValue = (inputReadOnly(i) || inputDisabled(i) || value === inputDefaultValue(i)) && HAS_WORD.test(value);
    // v3.2: a placeholder shows while the field is empty.
    const placeholder = value === '' && countsAsHiddenText(attr(i, 'placeholder') ?? '');
    return (merchantValue ? 1 : 0) + (placeholder ? 1 : 0);
  }
  if (tag === 'TEXTAREA') {
    const t = el as HTMLTextAreaElement;
    if (!isRendered(t)) return 0;
    if (isSensitiveNamedField(t)) return 0; // never tested at all (see the INPUT branch)
    const value = textareaValue(t);
    const merchantValue = (textareaReadOnly(t) || textareaDisabled(t) || value === textareaDefaultValue(t)) && HAS_WORD.test(value);
    const placeholder = value === '' && countsAsHiddenText(attr(t, 'placeholder') ?? '');
    return (merchantValue ? 1 : 0) + (placeholder ? 1 : 0);
  }
  if (tag === 'IMG') {
    const img = el as HTMLImageElement;
    if (!imgComplete(img) || imgNaturalWidth(img) > 0 || !isDisplayed(img)) return 0;
    return countsAsHiddenText(attr(img, 'alt') ?? '') ? 1 : 0;
  }
  return 0;
}

function pseudoContentCount(el: Element): number {
  let n = 0;
  for (const which of ['::before', '::after'] as const) {
    let c: string;
    let q: string;
    try { const ps = pseudoStyle(el, which); c = ps.content; q = ps.quotes; } catch { c = ''; q = ''; }
    if (c && c !== 'none' && c !== 'normal' && countsAsHiddenText(pseudoContentText(c, (name) => attr(el, name), q))) n += 1;
  }
  return n;
}

/**
 * A field whose value may be the user's personal data (password/email/tel types, personal-data
 * autocomplete tokens or names). Unlike isSensitiveField, a textarea is not sensitive by tag alone here:
 * its merchant default is tested for presence only, never read.
 */
function isSensitiveNamedField(el: Element): boolean {
  if (tagName(el).toUpperCase() === 'INPUT') {
    const t = inputType(el as HTMLInputElement).toLowerCase();
    if (t === 'password' || t === 'email' || t === 'tel') return true;
  }
  if (SENSITIVE_AUTOCOMPLETE.test(attr(el, 'autocomplete') ?? '')) return true;
  return SENSITIVE_NAME.test(`${attr(el, 'name') ?? ''} ${attr(el, 'id') ?? ''}`);
}

export function snapshot(doc: Document, opts: SnapshotOptions = { demoStoreOrigins: [] }, onVisibleText?: VisibleTextSink): Snapshot {
  let pageOrigin = '';
  try { pageOrigin = new URL(docURL(doc)).origin; } catch { /* opaque */ }
  const excludeDemo = pageOrigin !== '' && pageOrigin !== 'null' && opts.demoStoreOrigins.includes(pageOrigin);
  const inDemo = (el: Element): boolean => excludeDemo && closest(el, `[${DEMO_CONTROLS_ATTR}]`) !== null;
  const html = docElement(doc);
  const body = docBody(doc);
  let truncated = false;
  let redactions = zeroCounts();
  const red = (s: string): string => { const r = redact(s); redactions = addCounts(redactions, r.counts); return r.text; };

  const roots = new Set<Element>([html, body].filter((x): x is HTMLElement => x !== null));
  let docW = Math.max(html ? scrollWidth(html) : 0, body ? scrollWidth(body) : 0);
  const docH = Math.max(html ? scrollHeight(html) : 0, body ? scrollHeight(body) : 0);
  // overflow-x hidden/clip on the root: content beyond the viewport width is unreachable (review H1).
  const clipsX = (el: Element | null) => el !== null && /^(hidden|clip)$/.test(style(el).overflowX);
  if (html && (clipsX(html) || clipsX(body))) docW = Math.min(docW, clientWidth(html));
  const oracle = new VisibilityOracle(doc, { left: 0, top: 0, right: docW, bottom: docH }, roots);
  const scroll = scrollOffsets();
  let vp: { w: number; h: number } | null = null;
  try { const v = viewport(); if (Number.isFinite(v.w) && Number.isFinite(v.h)) vp = v; } catch { /* inInitialViewport absent */ }
  const withMetrics = opts.metrics === true;
  const fontsOverridden = withMetrics ? fontMetricsOverridden(doc) : true;
  const weights = withMetrics ? webFontWeights(doc) : null;
  // Memoised per run list: the chunks of one long block share the same runs (and metrics).
  const measured = new Map<readonly Run[], SnippetMetrics | undefined>();
  const measure = (runs: readonly Run[]): SnippetMetrics | undefined => {
    if (!withMetrics) return undefined;
    if (runs.length > MAX_METRIC_RUNS) return undefined; // cost bound, fail closed: not measured
    if (measured.has(runs)) return measured.get(runs);
    let m: SnippetMetrics | undefined;
    try { m = metricsOf(runs, oracle, scroll, vp, fontsOverridden, weights); } catch { m = undefined; }
    measured.set(runs, m);
    return m;
  };

  // ---- 1. walk rendered text ------------------------------------------------------------
  // Line containers (SP-1, see header): memoised items, or null when `el` is not one.
  const lineMemo = new Map<Element, Element[] | null>();
  const lineItems = (el: Element): Element[] | null => {
    const hit = lineMemo.get(el);
    if (hit !== undefined) return hit;
    let out: Element[] | null = null;
    const tag = tagName(el).toUpperCase();
    const cs = style(el);
    const rowFlex = /^(inline-)?flex$/.test(cs.display) && cs.flexDirection === 'row';
    if (!LINE_EXCLUDED_TAGS.has(tag) && !LINE_EXCLUDED_ROLES.has((attr(el, 'role') ?? '').toLowerCase()) && anyShadowRoot(el) === null
      && (rowFlex || /^(inline-)?grid$/.test(cs.display))) {
      const items: Element[] = [];
      let ok = true;
      for (const n of Array.from(childNodesOf(el))) {
        const nt = nodeType(n);
        if (nt === Node.TEXT_NODE) { if (normalize(textData(n as Text))) { ok = false; break; } continue; }
        if (nt !== Node.ELEMENT_NODE) continue;
        const c = n as Element;
        if (!isDisplayed(c)) continue; // no box: never read, does not break the line
        const ct = tagName(c).toUpperCase();
        if (SKIP_TAGS.has(ct) || LINE_EXCLUDED_TAGS.has(ct) || LINE_ITEM_BLOCKED_TAGS.has(ct) || LINE_EXCLUDED_ROLES.has((attr(c, 'role') ?? '').toLowerCase())
          || style(c).display === 'contents' || anyShadowRoot(c) !== null || qsaEl(c, LINE_INNER_BLOCKERS).length > 0
          || qsaEl(c, '*').some((d) => !/^(inline|none)$/.test(style(d).display))) { ok = false; break; }
        const len = normalize(textContentOf(c) ?? '').length;
        if (len === 0 || len > LINE_ITEM_MAX_CHARS) { ok = false; break; }
        items.push(c);
      }
      if (ok && items.length >= 2 && items.length <= LINE_MAX_ITEMS) {
        const r0 = rectOf(items[0] as Element);
        const sameRow = r0.height > 0 && items.every((c) => { const r = rectOf(c); return r.height > 0 && r.top < r0.bottom && r.bottom > r0.top; });
        if (sameRow) out = items;
      }
    }
    lineMemo.set(el, out);
    return out;
  };
  const blockOf = new Map<Element, Element | null>();
  const nearestBlock = (el: Element): Element | null => {
    const path: Element[] = [];
    let found: Element | null = null;
    for (let e: Element | null = el; e; e = parentElement(e)) {
      const hit = blockOf.get(e);
      if (hit !== undefined) { found = hit; break; }
      path.push(e);
      const up = parentElement(e);
      if (up && lineItems(up)) { found = up; break; } // an item of a line: the line is the block
      const tag = tagName(e).toUpperCase();
      if (BLOCK_TAGS.has(tag) || BLOCK_ROLES.has((attr(e, 'role') ?? '').toLowerCase()) || BLOCK_DISPLAY.test(style(e).display)) { found = e; break; }
    }
    for (const p of path) blockOf.set(p, found);
    return found;
  };
  const blocks = new Map<Element, { key: number; runs: Run[] }>();
  const links = new Map<Element, { key: number; runs: Run[] }>();
  const linkOf = new Map<Element, Element | null>();
  let counter = 0;
  let textNodes = 0;
  let pendingBreak = false;
  let shadowRootsSkipped = 0;
  /** A shadow root counts as a coverage gap when it holds its own non-empty text (slots alone do not). */
  const shadowHasText = (sr: ShadowRoot): boolean => {
    const w = treeWalker(doc, sr, (n: Node) => {
      if (nodeType(n) === Node.TEXT_NODE) return normalize(textData(n as Text)) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      return SKIP_TAGS.has(tagName(n as Element).toUpperCase()) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    });
    return w.nextNode() !== null;
  };
  let orphanKey = -1; const orphanRuns: Run[] = [];
  // ADR-0010 v3 (page-level rule): possibly-hidden rendered runs that count (a letter or digit, not an
  // allowlisted benign phrase), over the WHOLE page before the bounded selection.
  let hiddenWordedRuns = 0;
  let unreadWordedContent = 0;

  if (body) {
    const walker = treeWalker(doc, body, (n: Node) => {
      if (nodeType(n) === Node.TEXT_NODE) {
        if (normalize(textData(n as Text))) return NodeFilter.FILTER_ACCEPT;
        onVisibleText?.(n as Text, undefined);
        return NodeFilter.FILTER_SKIP;
      }
      const el = n as Element;
      const tag = tagName(el).toUpperCase();
      if (excludeDemo && hasAttr(el, DEMO_CONTROLS_ATTR)) return NodeFilter.FILTER_REJECT;
      // ADR-0010 v3.1: content this walk does not read into snippets is a coverage gap when it holds
      // a letter or digit (counted, never emitted; user-typed text is only tested, never kept).
      unreadWordedContent += unreadContentOf(el, tag);
      if (SKIP_TAGS.has(tag)) return NodeFilter.FILTER_REJECT;
      if (el instanceof HTMLElement && isContentEditable(el)) return NodeFilter.FILTER_REJECT;
      // No box (display:none / content-visibility:hidden): never read. visibility:hidden is NOT a
      // reason to reject the subtree — a descendant may be visibility:visible (review M3); it is
      // decided per text node from the text's own computed style.
      if (!isDisplayed(el)) {
        if (style(el).display !== 'contents') return NodeFilter.FILTER_REJECT;
        unreadWordedContent += pseudoContentCount(el); // v3.2: a display:contents host still renders its pseudo-elements
        return NodeFilter.FILTER_SKIP;
      }
      unreadWordedContent += pseudoContentCount(el);
      const sr = anyShadowRoot(el);
      if (sr && hasChildren(sr) && shadowHasText(sr)) shadowRootsSkipped += 1;
      if (tag === 'BR') pendingBreak = true;
      counter += 1;
      if ((tag === 'A' || tag === 'AREA') && hasAttr(el, 'href')) links.set(el, { key: counter, runs: [] });
      return NodeFilter.FILTER_SKIP;
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (++textNodes > MAX_TEXT_NODES) { truncated = true; break; }
      counter += 1;
      const t = n as Text;
      const parent = parentElement(t);
      if (!parent) continue;
      const styleParent = textAssignedSlot(t) ?? parent; // slotted text takes the slot's style
      if (style(styleParent).visibility !== 'visible') continue; // not rendered: never read
      const rect = textRect(doc, t);
      const line = firstLineRect(doc, t);
      const vis = oracle.verdict(styleParent, parent, rect, line, scroll);
      const run: Run = { text: pendingBreak ? ` ${textData(t)}` : textData(t), vis, sp: styleParent, rect, line };
      pendingBreak = false;
      const b = nearestBlock(parent);
      const items = b ? lineItems(b) : null;
      if (items) for (let x: Element | null = parent; x && x !== b; x = parentElement(x)) if (parentElement(x) === b) { run.item = x; break; }
      if (onVisibleText && vis === 'visible') onVisibleText(t, run.item ?? b);
      if (b) {
        let entry = blocks.get(b);
        if (!entry) { entry = { key: counter, runs: [] }; blocks.set(b, entry); }
        entry.runs.push(run);
      } else { if (orphanKey < 0) orphanKey = counter; orphanRuns.push(run); }
      if (vis !== 'visible' && countsAsHiddenText(run.text)) hiddenWordedRuns += 1;
      let a = linkOf.get(parent);
      if (a === undefined) { a = closest(parent, 'a[href], area[href]'); linkOf.set(parent, a); }
      if (a) links.get(a)?.runs.push(run);
    }
  }

  // ---- 2. blocks → candidate snippets ---------------------------------------------------
  const cands: Cand[] = [];
  const pushRuns = (block: Element | null, key: number, runs: Run[], firstSub = 0): number => {
    const items = block ? lineItems(block) : null;
    if (block && items) {
      if (runs.some((r) => r.vis !== 'visible')) {
        // Not merged: each item is its own snippet, exactly as without line grouping.
        let s = firstSub;
        for (const it of items) { const rs = runs.filter((r) => r.item === it); if (rs.length > 0) s = pushRuns(it, key, rs, s); }
        return s;
      }
      const parts = items.map((it) => normalize(runs.filter((r) => r.item === it).map((r) => r.text).reduce(joinRun, ''))).filter(Boolean);
      const line = parts.reduce((a, b) => (a === '' ? b : /[:.!?;,]$/.test(a) ? `${a} ${b}` : `${a}${LINE_SEPARATOR}${b}`), '');
      let s = firstSub;
      if (line) {
        const role = roleOf(block, line);
        for (const c of chunk(red(line))) cands.push({ key: [key, s++], role, text: c, vis: 'visible', block, anchor: block, mruns: runs });
      }
      return s;
    }
    const groups: (Run & { members: Run[] })[] = [];
    for (const r of runs) {
      const last = groups[groups.length - 1];
      if (last && last.vis === r.vis) { last.text = joinRun(last.text, r.text); last.members.push(r); } else groups.push({ ...r, members: [r] });
    }
    let sub = firstSub;
    const whole = normalize(groups.filter((g) => g.vis === 'visible').map((g) => g.text).join(' '));
    for (const g of groups) {
      const text = normalize(g.text);
      if (!text) continue;
      // Role from the visible text of the block (suspicious runs never set a block's role).
      const role = roleOf(block, g.vis === 'visible' ? whole : text);
      for (const c of chunk(red(text))) cands.push({ key: [key, sub++], role, text: c, vis: g.vis, block, anchor: block, mruns: g.members });
    }
    return sub;
  };
  for (const [el, b] of blocks) pushRuns(el, b.key, b.runs);
  if (orphanRuns.length) pushRuns(null, orphanKey, orphanRuns);

  const baseUrl = docURL(doc);
  for (const [a, l] of links) {
    const visible = normalize(l.runs.filter((r) => r.vis === 'visible').map((r) => r.text).reduce(joinRun, ''));
    if (!visible || !POLICY_LINK_RE.test(visible)) continue;
    let path = '';
    try {
      const u = new URL(attr(a, 'href') ?? '', baseUrl);
      if (u.protocol === 'http:' || u.protocol === 'https:') path = sanitizePath(u.pathname, red).slice(0, 120);
    } catch { /* unparsable href: text only */ }
    const text = normalize(path ? `${red(visible)} (link: ${path})` : red(visible)).slice(0, MAX_SNIPPET_CHARS);
    cands.push({ key: [l.key, 0], role: 'policy_link', text, vis: 'visible', block: null, anchor: a, mruns: l.runs.filter((r) => r.vis === 'visible') });
  }

  // ---- 3. controls (state + label; never values) -----------------------------------------
  // A label's snippet: its own block (first visible run preferred), else a block inside it,
  // else the block it is inline within.
  const blockCands = new Map<Element, Cand>();
  for (const c of cands) {
    if (!c.block) continue;
    const prev = blockCands.get(c.block);
    if (!prev || (prev.vis !== 'visible' && c.vis === 'visible')) blockCands.set(c.block, c);
  }
  const labelCand = (L: Element): Cand | null => {
    const direct = blockCands.get(L);
    if (direct) return direct;
    for (const [b, c] of blockCands) if (contains(L, b)) return c;
    const nb = nearestBlock(L);
    return nb ? blockCands.get(nb) ?? null : null;
  };
  const drafts: CtlDraft[] = [];
  let excludedSensitiveFields = 0;
  for (const el of qsaDoc(doc, 'input, textarea, select, [contenteditable]')) if (isSensitiveField(el)) excludedSensitiveFields += 1;
  let controlKey = 1e9;
  const allControls = qsaDoc(doc, CONTROL_SELECTOR).filter((el) => !inDemo(el));
  for (const el of allControls) {
    if (isSensitiveField(el)) continue;
    const isSelect = tagName(el).toUpperCase() === 'SELECT';
    const kind: ControlObs['kind'] = isSelect ? 'select' : (inputType(el as HTMLInputElement).toLowerCase() as 'checkbox' | 'radio');
    const labelEls: Element[] = Array.from((isSelect ? selectLabels(el as HTMLSelectElement) : inputLabels(el as HTMLInputElement)) ?? []);
    for (const id of (attr(el, 'aria-labelledby') ?? '').split(/\s+/).filter(Boolean)) { const t = byId(doc, id); if (t) labelEls.push(t); }
    let label: Cand | null = null;
    for (const L of labelEls) { label = labelCand(L); if (label) break; }
    if (!label) {
      const aria = normalize(attr(el, 'aria-label') ?? '');
      if (!aria) continue;
      // Accessible name that is not rendered text: kept, but can never ground a definite fact.
      label = { key: [controlKey++, 0], role: 'control_label', text: red(aria).slice(0, MAX_SNIPPET_CHARS), vis: 'suspicious', block: null, anchor: el };
      cands.push(label);
    }
    if (!isRendered(el) && label.vis !== 'visible') continue;
    if (drafts.length >= MAX_CONTROLS) { truncated = true; break; }
    label.forced = true;
    let state: string;
    if (isSelect) {
      const opt = selectSelectedOptions(el as HTMLSelectElement)[0];
      state = opt ? red(normalize(optionText(opt))).slice(0, 120) : '';
    } else state = inputChecked(el as HTMLInputElement) ? 'checked' : 'unchecked';
    const disabled = isSelect ? selectDisabled(el as HTMLSelectElement) : inputDisabled(el as HTMLInputElement);
    drafts.push({ el, kind, label, state, disabled, group: kind === 'checkbox' ? null : sanitizeGroup(attr(el, 'name')) });
  }

  // ---- 4. deterministic bounded selection -------------------------------------------------
  cands.sort((x, y) => x.key[0] - y.key[0] || x.key[1] - y.key[1]);
  cands.forEach((c, i) => { (c as Cand & { order: number }).order = i; });
  const orderOf = (c: Cand): number => (c as Cand & { order: number }).order;
  // ADR-0010 v3: accessible names that exist only as aria-label are possibly hidden too (not runs).
  for (const c of cands) if (c.vis !== 'visible' && !c.mruns && countsAsHiddenText(c.text)) hiddenWordedRuns += 1;
  let selected = cands;
  const suspiciousCount = cands.filter((c) => c.vis === 'suspicious').length;
  if (cands.length > MAX_SNIPPETS || suspiciousCount > MAX_SUSPICIOUS) {
    truncated = true;
    const ranked = [...cands].sort((x, y) =>
      Number(!x.forced) - Number(!y.forced) || Number(x.vis !== 'visible') - Number(y.vis !== 'visible')
      || ROLE_RANK[x.role] - ROLE_RANK[y.role] || orderOf(x) - orderOf(y));
    const keep = new Set<Cand>();
    let sus = 0;
    for (const c of ranked) {
      if (keep.size >= MAX_SNIPPETS) break;
      if (c.vis === 'suspicious') { if (sus >= MAX_SUSPICIOUS) continue; sus += 1; }
      keep.add(c);
    }
    selected = cands.filter((c) => keep.has(c));
  }
  const idOf = new Map<Cand, string>();
  for (const c of selected) {
    const order = Math.min(orderOf(c), 100000);
    idOf.set(c, `ev_${sha256Hex(`${c.role}\u0000${order}\u0000${c.text}`).slice(0, 20)}`);
  }
  const controls: ControlObs[] = [];
  const controlIdOf = new Map<Element, string>();
  const controlElements = new Map<string, Element>();
  drafts.forEach((d, i) => {
    const labelEvidenceId = idOf.get(d.label);
    if (!labelEvidenceId) { truncated = true; return; }
    const controlId = `ctl_${sha256Hex(`${d.kind}\u0000${i}\u0000${labelEvidenceId}\u0000${d.group ?? ''}`).slice(0, 24)}`;
    controlIdOf.set(d.el, controlId);
    controlElements.set(controlId, d.el);
    controls.push({ controlId, kind: d.kind, labelEvidenceId, state: d.state, disabled: d.disabled, group: d.group });
  });

  // Structural attribution of text to a control (contract Snippet.controlId). Evidence is DOM
  // position only, never wording: (1) inside a <label> whose control (for= or wrapping) is that
  // control; (2) the nearest ancestor (below body/main/form) that contains exactly ONE checkout
  // control of the page. A label for some other/unreported control, or an ancestor with several
  // controls, yields no attribution.
  const ownerMemo = new Map<Element, string | null>();
  const ownerOf = (start: Element | null): string | null => {
    if (!start) return null;
    const hit = ownerMemo.get(start);
    if (hit !== undefined) return hit;
    let out: string | null = null;
    const lab = closest(start, 'label');
    const labelled = lab instanceof HTMLLabelElement ? labelControl(lab) : null;
    if (lab && labelled) out = controlIdOf.get(labelled) ?? null;
    else {
      for (let e: Element | null = start; e && !ATTRIBUTION_STOP.has(tagName(e).toUpperCase()); e = parentElement(e)) {
        const inside = allControls.filter((c) => contains(e as Element, c));
        if (inside.length === 1) { out = controlIdOf.get(inside[0] as Element) ?? null; break; }
        if (inside.length > 1) break;
      }
    }
    ownerMemo.set(start, out);
    return out;
  };
  const snippets: Snippet[] = selected.map((c) => {
    const s: Snippet = { evidenceId: idOf.get(c) as string, role: c.role, text: c.text, visibility: c.vis, order: Math.min(orderOf(c), 100000) };
    const owner = ownerOf(c.anchor);
    if (owner) s.controlId = owner;
    // F41 metrics only for the snippets actually kept (after the MAX_SNIPPETS cut), never in rechecks.
    const metrics = c.mruns ? measure(c.mruns) : undefined;
    if (metrics) s.metrics = metrics;
    return s;
  });

  // ---- 5. coverage: frames are never traversed --------------------------------------------
  let crossOriginFrames = 0;
  for (const f of qsaDoc(doc, 'iframe, frame')) {
    if (!isRendered(f)) continue;
    const r = rectOf(f);
    if (r.width < MIN_FRAME_PX || r.height < MIN_FRAME_PX) continue; // tracking pixels are not a coverage gap
    const inner = f instanceof HTMLIFrameElement ? iframeContentDocument(f) : null;
    if (!inner) crossOriginFrames += 1;
    else { const b = docBody(inner); if (b && hasChildren(b)) truncated = true; } // same-origin frame content not captured (H scope)
  }

  // ---- 6. page metadata, sanitised -------------------------------------------------------
  let sanitizedUrl: string;
  try {
    const u = new URL(baseUrl);
    sanitizedUrl = (u.protocol === 'http:' || u.protocol === 'https:') ? `${u.origin}${sanitizePath(u.pathname, red)}` : u.protocol;
  } catch { sanitizedUrl = ''; }
  const langRaw = (html ? attr(html, 'lang') : null) ?? '';
  const language = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(langRaw) ? langRaw.slice(0, 16) : 'und';
  const title = red(normalize(docTitle(doc))).slice(0, 200);

  const revision = semanticRevision(snippets, controls); // F41 metrics excluded
  const total = redactions.email + redactions.card + redactions.phone + redactions.address + redactions.iban;
  return {
    snippets, controls, revision, title, language, sanitizedUrl: sanitizedUrl.slice(0, 300),
    coverage: { crossOriginFrames, truncated, excludedSensitiveFields, redactions: total, shadowRootsSkipped, ...(hiddenWordedRuns > 0 ? { hiddenWordedRuns: Math.min(hiddenWordedRuns, 100000) } : {}),
      ...(unreadWordedContent + shadowRootsSkipped > 0 ? { unreadWordedContent: Math.min(unreadWordedContent + shadowRootsSkipped, 100000) } : {}) }, redactionsByType: redactions,
    controlElements,
  };
}
