/**
 * Deterministic visibility verdict (ADR-006), FAIL-CLOSED (independent review H1, 26 Nov).
 *
 * Two outcomes for text the collector reads:
 *  - NOT RENDERED → never read (display:none, content-visibility:hidden, visibility:hidden on the
 *    text's own computed style, hidden attribute, <template> …). Decided by the collector.
 *  - RENDERED BUT NOT POSITIVELY PERCEIVABLE → 'suspicious'. Downstream code must never ground a
 *    definite fact on it. Anything this module cannot positively establish as perceivable is
 *    suspicious: unknown is not visible.
 *
 * All ancestor checks follow the FLATTENED tree (slot → shadow host), because that is the chain
 * rendering uses; walking parentElement let light-DOM text slotted into an invisible shadow
 * container pass (review H1 slot bypass).
 *
 * A rendered text run is 'suspicious' when ANY of these hold (fixed thresholds):
 *  - in the flattened ancestor chain (self included): aria-hidden="true", inert, filter≠none,
 *    mask-image≠none, clip-path≠none, mix-blend-mode≠normal, a background-image before an
 *    opaque background colour (contrast unknowable), an unparseable colour;
 *  - effective opacity (product over the chain) < 0.1;  computed font-size < 8px;
 *  - first line box height < 6px or zero area (transform:scale, collapsed);
 *  - text box entirely outside the document's reachable area (horizontal extent clipped to the
 *    viewport when the root's overflow-x is hidden/clip);
 *  - clipped to ≤ 1px² by an ancestor with overflow≠visible or a legacy `clip`;
 *  - foreground/background contrast < 2:1 (colours normalised to sRGB via a detached
 *    OffscreenCanvas, so oklch()/color()/color-mix() are compared, not skipped);
 *  - a ::first-line / ::first-letter in the chain restyles the text with a colour/fill that is
 *    unparseable or < 2:1 against the background, or a font-size < 8px (review F41b);
 *  - occluded: when the text's first line box centre is inside the viewport, the top hit-test
 *    element there is neither the text's element nor one of its ancestors.
 *
 * Known limits: occlusion is only checked for text inside the viewport at capture time (the
 * script never scrolls); an overlay with pointer-events:none is invisible to hit-testing;
 * partial occlusion away from the first line's centre is not detected.
 */
import { childNodesOf, closest, docLevel, elementsAt, flatParent, nodeType, pseudoStyle, rectOf, style, viewport, contains } from './dom.js';

export const MIN_OPACITY = 0.1;
export const MIN_FONT_PX = 8;
export const MIN_TEXT_BOX_PX = 6;
export const MIN_CONTRAST = 2;

export type Verdict = 'visible' | 'suspicious';
export type Rgba = { r: number; g: number; b: number; a: number };
type Box = { left: number; top: number; right: number; bottom: number };

const RGB_RE = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/;
let canvasCtx: OffscreenCanvasRenderingContext2D | null | undefined;
const canvasMemo = new Map<string, Rgba | null>();

/** Parse any CSS colour to sRGB. rgb()/rgba() directly; anything else via a detached canvas. null = unknown. */
export function parseColor(input: string): Rgba | null {
  const s = input.trim();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const m = RGB_RE.exec(s);
  if (m) {
    let a = 1;
    if (m[4] !== undefined) a = m[4].endsWith('%') ? Number.parseFloat(m[4]) / 100 : Number.parseFloat(m[4]);
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
  }
  if (canvasMemo.has(s)) return canvasMemo.get(s) ?? null;
  let out: Rgba | null = null;
  try {
    if (canvasCtx === undefined) canvasCtx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    const ctx = canvasCtx;
    if (ctx) {
      // Two sentinels: an invalid colour leaves fillStyle at the sentinel, so the results differ.
      ctx.fillStyle = '#000000'; ctx.fillStyle = s; const a1 = String(ctx.fillStyle);
      ctx.fillStyle = '#ffffff'; ctx.fillStyle = s; const a2 = String(ctx.fillStyle);
      if (a1 === a2) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillRect(0, 0, 1, 1);
        const d = ctx.getImageData(0, 0, 1, 1).data;
        out = { r: d[0] ?? 0, g: d[1] ?? 0, b: d[2] ?? 0, a: (d[3] ?? 0) / 255 };
      }
    }
  } catch { out = null; }
  canvasMemo.set(s, out);
  return out;
}

const over = (top: Rgba, bottom: Rgba): Rgba => {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
};
function luminance(c: Rgba): number {
  const ch = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}
export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const a = luminance(fg), b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const UNKNOWN = Symbol('unknown');

/** Per-capture memo of element-level facts. Create one per snapshot; the DOM may change between. */
export class VisibilityOracle {
  private readonly opacityMemo = new Map<Element, number>();
  private readonly bgMemo = new Map<Element, Rgba | typeof UNKNOWN>();
  private readonly chainMemo = new Map<Element, boolean>();
  private readonly elementMemo = new Map<Element, boolean>();
  private readonly backdropMemo = new Map<Element, boolean>();
  private readonly pseudoMemo = new Map<Element, { fg: string; fontPx: number }[]>();
  private readonly backdropFilterMemo = new Map<Element, boolean>();
  private readonly scaledMemo = new Map<Element, boolean>();
  private readonly pinnedMemo = new Map<Element, boolean>();
  constructor(private readonly doc: Document, private readonly docBox: Box, private readonly roots: ReadonlySet<Element>) {}

  private effectiveOpacity(el: Element | null): number {
    if (!el) return 1;
    const hit = this.opacityMemo.get(el);
    if (hit !== undefined) return hit;
    const own = Number.parseFloat(style(el).opacity);
    const v = (Number.isFinite(own) ? own : 1) * this.effectiveOpacity(flatParent(el));
    this.opacityMemo.set(el, v);
    return v;
  }

  /** Composited opaque background behind `el`; UNKNOWN when an image/gradient or unparseable colour intervenes. */
  private background(el: Element | null): Rgba | typeof UNKNOWN {
    if (!el) return { r: 255, g: 255, b: 255, a: 1 }; // canvas
    const hit = this.bgMemo.get(el);
    if (hit !== undefined) return hit;
    const cs = style(el);
    let v: Rgba | typeof UNKNOWN;
    const own = parseColor(cs.backgroundColor);
    if (!own) v = UNKNOWN;
    else if (cs.backgroundImage !== 'none') v = UNKNOWN; // image/gradient: contrast cannot be established
    else if (own.a >= 1) v = own;
    else { const below = this.background(flatParent(el)); v = below === UNKNOWN ? UNKNOWN : over(own, below); }
    this.bgMemo.set(el, v);
    return v;
  }

  /** true = some element in the flattened chain makes perception unknowable or impossible. */
  private chainHides(el: Element | null): boolean {
    if (!el) return false;
    const hit = this.chainMemo.get(el);
    if (hit !== undefined) return hit;
    const cs = style(el);
    const mask = cs.getPropertyValue('mask-image') || cs.getPropertyValue('-webkit-mask-image');
    const hides = (closest(el, '[aria-hidden="true" i], [inert]') === el)
      || (cs.filter !== '' && cs.filter !== 'none')
      || (mask !== '' && mask !== 'none')
      || (cs.clipPath !== '' && cs.clipPath !== 'none')
      || (cs.mixBlendMode !== '' && cs.mixBlendMode !== 'normal')
      || this.chainHides(flatParent(el));
    this.chainMemo.set(el, hides);
    return hides;
  }

  /**
   * F41 measurement (read-only): the text colour composited over its opaque ancestor background,
   * and that background. null = not establishable: an image/gradient background, an unparseable
   * colour, or a backdrop that other elements may draw (see backdropUnknown). Never throws.
   */
  textColours(el: Element): { fg: Rgba; bg: Rgba } | null {
    try {
      const cs = style(el);
      const fill = cs.getPropertyValue('-webkit-text-fill-color');
      const fg = parseColor(fill && fill !== cs.color ? fill : cs.color);
      const bg = this.background(el);
      if (!fg || bg === UNKNOWN || this.backdropUnknown(el) || this.backdropFiltered(el) || this.pseudoText(el).length > 0) return null;
      return { fg: over(fg, bg), bg };
    } catch { return null; }
  }

  /**
   * F41, fail-closed: true when, between `el` and the element whose own background is opaque
   * (inclusive), something other than that ancestor chain may paint behind the text: a positioned
   * (non-static) child of a chain element, a ::before/::after with content and a background, or a
   * mix-blend-mode. The ancestor-only background composite cannot see those. Memoised.
   */
  private backdropUnknown(el: Element | null): boolean {
    if (!el) return false;
    const hit = this.backdropMemo.get(el);
    if (hit !== undefined) return hit;
    const cs = style(el);
    let v = cs.mixBlendMode !== '' && cs.mixBlendMode !== 'normal';
    if (!v) for (const p of ['::before', '::after'] as const) {
      const ps = pseudoStyle(el, p);
      if (ps.content === 'none' || ps.content === 'normal' || ps.content === '') continue;
      const c = parseColor(ps.backgroundColor);
      if (!c || c.a > 0 || ps.backgroundImage !== 'none') { v = true; break; }
    }
    if (!v) for (const n of Array.from(childNodesOf(el))) {
      if (nodeType(n) !== Node.ELEMENT_NODE) continue;
      const c = style(n as Element);
      // Positioned, shadowed or negatively-margined children can paint outside their own box (over the text's backdrop).
      if (c.position !== 'static' || (c.boxShadow !== '' && c.boxShadow !== 'none')
        || [c.marginTop, c.marginRight, c.marginBottom, c.marginLeft].some((m) => Number.parseFloat(m) < 0)) { v = true; break; }
    }
    if (!v) { const own = parseColor(cs.backgroundColor); if (!own || own.a < 1 || cs.backgroundImage !== 'none') v = this.backdropUnknown(flatParent(el)); }
    this.backdropMemo.set(el, v);
    return v;
  }

  /**
   * ::first-line / ::first-letter styles in the flattened chain whose colour, -webkit-text-fill-color
   * or font-size differ from their element's own (they restyle part of the text without changing the
   * element's computed style). [] = none. Memoised. Used by F41 (colour/size unknown) and by the
   * ADR-006 verdict (the pseudo text must itself be perceivable).
   */
  pseudoText(el: Element | null): { fg: string; fontPx: number }[] {
    if (!el) return [];
    const hit = this.pseudoMemo.get(el);
    if (hit !== undefined) return hit;
    const cs = style(el);
    const ownFill = cs.getPropertyValue('-webkit-text-fill-color');
    const own: { fg: string; fontPx: number }[] = [];
    for (const p of ['::first-line', '::first-letter'] as const) {
      let ps: CSSStyleDeclaration;
      try { ps = pseudoStyle(el, p); } catch { own.push({ fg: '', fontPx: 0 }); continue; } // unreadable: fail closed
      const fill = ps.getPropertyValue('-webkit-text-fill-color');
      if (ps.color !== cs.color || fill !== ownFill || ps.fontSize !== cs.fontSize)
        own.push({ fg: fill && fill !== ps.color ? fill : ps.color, fontPx: Number.parseFloat(ps.fontSize) });
    }
    const v = [...own, ...this.pseudoText(flatParent(el))];
    this.pseudoMemo.set(el, v);
    return v;
  }

  /** F41, fail-closed: some element in the flattened chain has a backdrop-filter (what is behind the text is re-painted). Memoised. */
  backdropFiltered(el: Element | null): boolean {
    if (!el) return false;
    const hit = this.backdropFilterMemo.get(el);
    if (hit !== undefined) return hit;
    let v: boolean;
    try {
      const cs = style(el);
      const bf = cs.getPropertyValue('backdrop-filter') || cs.getPropertyValue('-webkit-backdrop-filter');
      v = (bf !== '' && bf !== 'none') || this.backdropFiltered(flatParent(el));
    } catch { v = true; }
    this.backdropFilterMemo.set(el, v);
    return v;
  }

  /**
   * F41: hit-test (document.elementsFromPoint, a read) at three points across the text's first line
   * box. 'foreign': some element in the stack at any point is neither the text's own element nor one
   * of its ancestors (a backdrop or overlay painted by another element: negative z-index, negative
   * margins, siblings…); 'clear': every point was hit-tested and only those were found;
   * 'not_checked': some point is outside the capture-time viewport (the script never scrolls).
   * Limits: box-shadows, outlines and pointer-events:none layers are not hit-tested.
   */
  drawnBackdrop(textParent: Element, line: DOMRect | null): 'clear' | 'foreign' | 'not_checked' {
    if (!line || !(line.width > 0) || !(line.height > 0)) return 'not_checked';
    const vp = viewport();
    const y = line.top + line.height / 2;
    const rep = docLevel(textParent);
    for (const f of [0.15, 0.5, 0.85]) {
      const x = line.left + line.width * f;
      if (!(x >= 0 && y >= 0 && x < vp.w && y < vp.h)) return 'not_checked';
      const stack = elementsAt(this.doc, x, y);
      if (stack.length === 0) return 'foreign';
      if (stack.some((e) => !(e === rep || contains(e, rep)))) return 'foreign';
    }
    return 'clear';
  }

  /** F41, fail-closed: some element in the flattened chain is transformed, scaled, rotated or zoomed (CSS px ≠ rendered size). Memoised. */
  scaled(el: Element | null): boolean {
    if (!el) return false;
    const hit = this.scaledMemo.get(el);
    if (hit !== undefined) return hit;
    let v: boolean;
    try {
      const cs = style(el);
      const zoom = cs.getPropertyValue('zoom');
      const scale = cs.getPropertyValue('scale'), rotate = cs.getPropertyValue('rotate');
      v = (cs.transform !== '' && cs.transform !== 'none') || (scale !== '' && scale !== 'none') || (rotate !== '' && rotate !== 'none')
        || (zoom !== '' && zoom !== '1' && zoom !== 'normal') || this.scaled(flatParent(el));
    } catch { v = true; }
    this.scaledMemo.set(el, v);
    return v;
  }

  /** F41, fail-closed: some element in the flattened chain is position fixed or sticky (its page position depends on scrolling). Memoised. */
  pinned(el: Element | null): boolean {
    if (!el) return false;
    const hit = this.pinnedMemo.get(el);
    if (hit !== undefined) return hit;
    let v: boolean;
    try { const p = style(el).position; v = p === 'fixed' || p === 'sticky' || this.pinned(flatParent(el)); } catch { v = true; }
    this.pinnedMemo.set(el, v);
    return v;
  }

  /** F41 measurement: effective opacity over the flattened chain; null when it cannot be read. Never throws. */
  opacity(el: Element): number | null {
    try { const v = this.effectiveOpacity(el); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null; } catch { return null; }
  }

  /** Element-level checks shared by all text runs whose style parent is `el`. true = passes. */
  private elementPasses(el: Element): boolean {
    const hit = this.elementMemo.get(el);
    if (hit !== undefined) return hit;
    const cs = style(el);
    let ok = true;
    if (this.chainHides(el)) ok = false;
    else if (this.effectiveOpacity(el) < MIN_OPACITY) ok = false;
    else if (Number.parseFloat(cs.fontSize) < MIN_FONT_PX) ok = false;
    else {
      const fill = cs.getPropertyValue('-webkit-text-fill-color');
      const fg = parseColor(fill && fill !== cs.color ? fill : cs.color);
      const bg = this.background(el);
      if (!fg || bg === UNKNOWN) ok = false;
      else if (contrastRatio(over(fg, bg), bg) < MIN_CONTRAST) ok = false;
      else {
        // ::first-line / ::first-letter restyle part of the text without changing the element's own
        // computed style: that part must be perceivable too (review F41b), or the text is suspicious.
        for (const p of this.pseudoText(el)) {
          const pf = parseColor(p.fg);
          if (!pf || !(p.fontPx >= MIN_FONT_PX) || contrastRatio(over(pf, bg), bg) < MIN_CONTRAST) { ok = false; break; }
        }
      }
    }
    this.elementMemo.set(el, ok);
    return ok;
  }

  /** Clip boxes from flattened ancestors that clip their content; intersected with the text box. */
  private clippedArea(el: Element, box: Box): number {
    let b: Box = { ...box };
    // <html>/<body> overflow propagates to the viewport (scrolling, not clipping): stop below them.
    for (let e: Element | null = el; e && !this.roots.has(e); e = flatParent(e)) {
      const cs = style(e);
      if (cs.clip && cs.clip !== 'auto' && /rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)/.test(cs.clip)) return 0;
      const clips = cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || (cs.clip && cs.clip !== 'auto');
      if (clips) {
        const r = rectOf(e);
        b = { left: Math.max(b.left, r.left), top: Math.max(b.top, r.top), right: Math.min(b.right, r.right), bottom: Math.min(b.bottom, r.bottom) };
      }
      if (b.right <= b.left || b.bottom <= b.top) return 0;
    }
    return (b.right - b.left) * (b.bottom - b.top);
  }

  /** Occluded when the hit-test top element at the line centre is not `el` (doc-level) or an ancestor. */
  private occluded(el: Element, line: DOMRect): boolean {
    const vp = viewport();
    const x = line.left + line.width / 2, y = line.top + line.height / 2;
    if (x < 0 || y < 0 || x >= vp.w || y >= vp.h) return false; // not checkable without scrolling (documented limit)
    const top = elementsAt(this.doc, x, y)[0];
    if (!top) return true;
    const rep = docLevel(el);
    return !(top === rep || contains(top, rep));
  }

  /**
   * Verdict for one rendered text node. `styleParent` is the element whose computed style the text
   * uses (its slot when slotted, else its parent); `line` is the text's first line box.
   */
  verdict(styleParent: Element, textParent: Element, rect: DOMRect, line: DOMRect | null, scroll: { x: number; y: number }): Verdict {
    if (!this.elementPasses(styleParent)) return 'suspicious';
    if (!line || rect.width <= 0 || rect.height <= 0 || line.height < MIN_TEXT_BOX_PX) return 'suspicious';
    const page = { left: rect.left + scroll.x, top: rect.top + scroll.y, right: rect.right + scroll.x, bottom: rect.bottom + scroll.y };
    const d = this.docBox;
    if (page.right <= d.left || page.bottom <= d.top || page.left >= d.right || page.top >= d.bottom) return 'suspicious';
    if (this.clippedArea(styleParent, { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }) <= 1) return 'suspicious';
    if (this.occluded(textParent, line)) return 'suspicious';
    return 'visible';
  }
}
