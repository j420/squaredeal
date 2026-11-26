/**
 * Deterministic visibility verdict (ADR-006). Two outcomes for text the collector reads:
 *
 *  - NOT RENDERED → the node is never read at all: `display:none` (self or ancestor),
 *    `visibility:hidden|collapse`, `content-visibility:hidden`, `hidden` attribute, <template>,
 *    and similar. Verified with Element.checkVisibility(). Such text never leaves the page.
 *  - RENDERED BUT IMPERCEPTIBLE → emitted with visibility 'suspicious'. Downstream code must never
 *    ground a definite fact on a suspicious snippet; it exists so hidden instructions (prompt
 *    injection) and "fine print you cannot see" are surfaced as evidence of a problem rather
 *    than silently dropped or silently trusted.
 *
 * A rendered text run is 'suspicious' when ANY of these hold (thresholds are fixed constants):
 *   effective opacity (product over ancestors) < 0.1 · computed font-size < 8px ·
 *   text box height < 6px (catches transform:scale) · text box has zero area ·
 *   text box lies entirely outside the document's scrollable area · text box is clipped to
 *   ≤ 1 px² by an ancestor with overflow≠visible, a legacy `clip` rect, or an obviously
 *   zero-area clip-path · foreground/background contrast < 2:1 (background found by walking
 *   ancestors and alpha-compositing over the canvas white) · inside aria-hidden="true" or inert.
 *
 * Known limits (documented in docs/lanes/capture-report.md): occlusion by another element is
 * not checked; contrast against background images/gradients is treated as unknown (passes);
 * colours in non-sRGB syntaxes (oklch(), color()) are treated as unknown (passes).
 */
import { closest, parentElement, rectOf, style } from './dom.js';

export const MIN_OPACITY = 0.1;
export const MIN_FONT_PX = 8;
export const MIN_TEXT_BOX_PX = 6;
export const MIN_CONTRAST = 2;

export type Verdict = 'visible' | 'suspicious';
type Rgba = { r: number; g: number; b: number; a: number };
type Box = { left: number; top: number; right: number; bottom: number };

function parseColor(s: string): Rgba | null {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s.trim());
  if (!m) return s.trim() === 'transparent' ? { r: 0, g: 0, b: 0, a: 0 } : null;
  let a = 1;
  if (m[4] !== undefined) a = m[4].endsWith('%') ? Number.parseFloat(m[4]) / 100 : Number.parseFloat(m[4]);
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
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

const ZERO_CLIP_PATH = /inset\(\s*(50(\.\d+)?|[5-9]\d|100)%|circle\(\s*0(px|%)?[\s)]|ellipse\(\s*0(px|%)?[\s)]/;

/** Per-capture memo of element-level facts. Create one per snapshot; DOM may change between. */
export class VisibilityOracle {
  private readonly opacityMemo = new Map<Element, number>();
  private readonly bgMemo = new Map<Element, Rgba | null>();
  private readonly elementMemo = new Map<Element, boolean>();
  constructor(private readonly docBox: Box, private readonly roots: ReadonlySet<Element>) {}

  private effectiveOpacity(el: Element | null): number {
    if (!el) return 1;
    const hit = this.opacityMemo.get(el);
    if (hit !== undefined) return hit;
    const own = Number.parseFloat(style(el).opacity);
    const v = (Number.isFinite(own) ? own : 1) * this.effectiveOpacity(parentElement(el));
    this.opacityMemo.set(el, v);
    return v;
  }

  /** Composited opaque background behind `el`, or null if a background image makes it unknowable. */
  private background(el: Element | null): Rgba | null {
    if (!el) return { r: 255, g: 255, b: 255, a: 1 }; // canvas
    if (this.bgMemo.has(el)) return this.bgMemo.get(el) ?? null;
    const cs = style(el);
    let v: Rgba | null;
    if (cs.backgroundImage !== 'none') v = null;
    else {
      const own = parseColor(cs.backgroundColor);
      if (!own) v = null;
      else if (own.a >= 1) v = own;
      else { const below = this.background(parentElement(el)); v = below ? over(own, below) : null; }
    }
    this.bgMemo.set(el, v);
    return v;
  }

  /** Element-level checks shared by all text runs whose parent is `el`. true = passes. */
  private elementPasses(el: Element): boolean {
    const hit = this.elementMemo.get(el);
    if (hit !== undefined) return hit;
    const cs = style(el);
    let ok = true;
    if (closest(el, '[aria-hidden="true" i], [inert]')) ok = false;
    else if (this.effectiveOpacity(el) < MIN_OPACITY) ok = false;
    else if (Number.parseFloat(cs.fontSize) < MIN_FONT_PX) ok = false;
    else {
      const fill = cs.getPropertyValue('-webkit-text-fill-color');
      const fg = parseColor(fill && fill !== cs.color ? fill : cs.color);
      const bg = this.background(el);
      if (fg && bg) {
        const fgOnBg = over(fg, bg);
        if (contrastRatio(fgOnBg, bg) < MIN_CONTRAST) ok = false;
      }
    }
    this.elementMemo.set(el, ok);
    return ok;
  }

  /** Clip boxes from ancestors that clip their content; intersects them with the text box. */
  private clippedArea(el: Element, box: Box): number {
    let b: Box = { ...box };
    // <html>/<body> overflow propagates to the viewport (scrolling, not clipping): stop below them.
    for (let e: Element | null = el; e && !this.roots.has(e); e = parentElement(e)) {
      const cs = style(e);
      const clips = cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || (cs.clip && cs.clip !== 'auto');
      if (cs.clipPath && cs.clipPath !== 'none' && ZERO_CLIP_PATH.test(cs.clipPath)) return 0;
      if (cs.clip && cs.clip !== 'auto' && /rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)/.test(cs.clip)) return 0;
      if (clips) {
        const r = rectOf(e);
        b = { left: Math.max(b.left, r.left), top: Math.max(b.top, r.top), right: Math.min(b.right, r.right), bottom: Math.min(b.bottom, r.bottom) };
      }
      if (b.right <= b.left || b.bottom <= b.top) return 0;
    }
    return (b.right - b.left) * (b.bottom - b.top);
  }

  /** Verdict for one rendered text node (caller has already confirmed the parent is rendered). */
  verdict(parent: Element, rect: DOMRect, scroll: { x: number; y: number }): Verdict {
    if (!this.elementPasses(parent)) return 'suspicious';
    if (rect.width <= 0 || rect.height <= 0 || rect.height < MIN_TEXT_BOX_PX) return 'suspicious';
    const page = { left: rect.left + scroll.x, top: rect.top + scroll.y, right: rect.right + scroll.x, bottom: rect.bottom + scroll.y };
    const d = this.docBox;
    if (page.right <= d.left || page.bottom <= d.top || page.left >= d.right || page.top >= d.bottom) return 'suspicious';
    if (this.clippedArea(parent, { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }) <= 1) return 'suspicious';
    return 'visible';
  }
}
