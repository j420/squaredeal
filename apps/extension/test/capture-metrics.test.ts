// @vitest-environment jsdom
/**
 * F41 capture metrics (content/collect.ts): the optional Snippet.metrics are measured but are NOT
 * part of the semantic revision (F19) or the evidence ids. jsdom has no layout: the visibility
 * oracle is a labelled fake (verdict 'visible', colours/opacity from the test), checkVisibility and
 * Range rects are polyfilled. Real-browser measurement is proved in tests/e2e/prominence.spec.ts.
 * Synthetic markup only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SnippetSchema, type Snippet } from '@sd/domain';
import { canonicalJson, sha256Hex, type Json } from '../src/content/digest.js';

type Rgba = { r: number; g: number; b: number; a: number };
const fake: { colours: { fg: Rgba; bg: Rgba } | null; opacity: number | null; throws: boolean; scaled: boolean; pinned: boolean; pseudo: { fg: string; fontPx: number }[] } = { colours: null, opacity: null, throws: false, scaled: false, pinned: false, pseudo: [] };
vi.mock('../src/content/visibility.js', () => ({
  VisibilityOracle: class {
    verdict(): 'visible' { return 'visible'; }
    textColours(): { fg: Rgba; bg: Rgba } | null { if (fake.throws) throw new Error('boom'); return fake.colours; }
    opacity(): number | null { if (fake.throws) throw new Error('boom'); return fake.opacity; }
    scaled(): boolean { return fake.scaled; }
    pinned(): boolean { return fake.pinned; }
    pseudoText(): { fg: string; fontPx: number }[] { return fake.pseudo; }
  },
}));
let rectTop = 0;
/** Fake first-line height = inline font-size × lineScale (jsdom has no layout). */
let lineScale = 1.2;
const fakeFaces: unknown[] = [];
let fakeFace: (sizeAdjust: string, ascent: string, descent: string) => unknown = () => null;
(() => { // polyfills BEFORE dom.ts captures its getters at load
  const rect = (r: Range): DOMRect => {
    const el = r.startContainer.parentElement;
    const h = (Number.parseFloat(el?.style.fontSize ?? '') || 16) * lineScale;
    return { x: 10, y: rectTop, width: 100, height: h, top: rectTop, left: 10, right: 110, bottom: rectTop + h, toJSON: () => ({}) } as DOMRect;
  };
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= function (this: Element): boolean { return !this.closest('[hidden]'); };
  const rp = Range.prototype as unknown as Record<string, unknown>;
  rp.getBoundingClientRect = function (this: Range) { return rect(this); };
  rp.getClientRects = function (this: Range) { const x = rect(this); return { length: 1, item: () => x, [Symbol.iterator]: function* () { yield x; } }; };
  for (const [p, n] of [[Text.prototype, 'assignedSlot'], [Element.prototype, 'assignedSlot']] as const)
    if (!Object.getOwnPropertyDescriptor(p, n)) Object.defineProperty(p, n, { get: () => null, configurable: true });
  // jsdom has no CSS Font Loading API: a minimal read-only FontFaceSet/FontFace whose faces the tests set.
  class FakeFace {
    constructor(private readonly sa: string, private readonly ao: string, private readonly dO: string) {}
    get sizeAdjust(): string { return this.sa; }
    get ascentOverride(): string { return this.ao; }
    get descentOverride(): string { return this.dO; }
  }
  class FakeFontFaceSet { forEach(cb: (f: FakeFace) => void): void { for (const f of fakeFaces) cb(f as FakeFace); } }
  const g = globalThis as unknown as Record<string, unknown>;
  g.FontFace = FakeFace; g.FontFaceSet = FakeFontFaceSet;
  const theSet = new FakeFontFaceSet();
  Object.defineProperty(Document.prototype, 'fonts', { get: () => theSet, configurable: true });
  fakeFace = (sa, a, d) => new FakeFace(sa, a, d);
  if (!Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'isContentEditable'))
    Object.defineProperty(HTMLElement.prototype, 'isContentEditable', { get() { return false; }, configurable: true });
})();
const { snapshot, semanticRevision } = await import('../src/content/collect.js');
beforeEach(() => { fake.colours = null; fake.opacity = null; fake.throws = false; fake.scaled = false; fake.pinned = false; fake.pseudo = []; fakeFaces.length = 0; lineScale = 1.2; rectTop = 0; });

/** The user capture's options (metrics are opt-in). */
const OPTS = { demoStoreOrigins: [] as string[], metrics: true };
const page = (headPx: number, finePx: number, fineColour: string): string =>
  `<main><p style="font-size:${headPx}px">Due today: $0.00</p><p style="font-size:${finePx}px;color:${fineColour}">Then $119.88 per year. Your membership renews automatically each year.</p></main>`;
/** The pre-F41 revision algorithm, recomputed independently: canonical JSON of {snippets, controls} with no metrics. */
const legacyRevision = (snippets: readonly Snippet[], controls: unknown): string =>
  `sha256:${sha256Hex(canonicalJson({ snippets: snippets.map((s) => { const c: Snippet = { ...s }; delete c.metrics; return c; }), controls } as unknown as Json))}`;

describe('F41 capture metrics are measured but never change the revision', () => {
  it('records font size, colours, opacity, box and first-screen flag; every snippet validates', () => {
    fake.colours = { fg: { r: 153, g: 153, b: 153, a: 1 }, bg: { r: 255, g: 255, b: 255, a: 1 } };
    fake.opacity = 0.5;
    document.body.innerHTML = page(32, 11, '#999');
    const s = snapshot(document, OPTS);
    const fine = s.snippets.find((x) => x.text.startsWith('Then $119.88'));
    expect(fine?.metrics).toEqual({
      fontPx: 11, color: { r: 153, g: 153, b: 153 }, background: { r: 255, g: 255, b: 255 }, opacity: 0.5,
      box: { left: 10, top: 0, width: 100, height: 14 }, inInitialViewport: true, // 11 px × 1.2 line box
    });
    expect(s.snippets.find((x) => x.text === 'Due today: $0.00')?.metrics?.fontPx).toBe(32);
    for (const x of s.snippets) expect(SnippetSchema.safeParse(x).success).toBe(true);
  });

  it('revision equals the pre-F41 algorithm over the same snippets WITHOUT metrics', () => {
    fake.colours = { fg: { r: 0, g: 0, b: 0, a: 1 }, bg: { r: 255, g: 255, b: 255, a: 1 } };
    document.body.innerHTML = page(32, 11, '#999');
    const s = snapshot(document, OPTS);
    expect(s.snippets.every((x) => x.metrics !== undefined)).toBe(true);
    expect(s.revision).toBe(legacyRevision(s.snippets, s.controls));
    expect(semanticRevision(s.snippets, s.controls)).toBe(semanticRevision(s.snippets.map((x) => { const c: Snippet = { ...x }; delete c.metrics; return c; }), s.controls));
  });

  it('styling/layout-only changes (size, colour, position, measurable or not) change metrics but not revision or evidence ids', () => {
    fake.colours = { fg: { r: 153, g: 153, b: 153, a: 1 }, bg: { r: 255, g: 255, b: 255, a: 1 } };
    document.body.innerHTML = page(32, 11, '#999');
    const a = snapshot(document, OPTS);
    fake.colours = null; fake.opacity = 1; rectTop = 5000;
    document.body.innerHTML = page(18, 18, '#000');
    const b = snapshot(document, OPTS);
    fake.throws = true;
    const c = snapshot(document, OPTS);
    expect(a.snippets.map((x) => x.metrics)).not.toEqual(b.snippets.map((x) => x.metrics));
    expect(b.revision).toBe(a.revision);
    expect(c.revision).toBe(a.revision);
    expect(b.snippets.map((x) => x.evidenceId)).toEqual(a.snippets.map((x) => x.evidenceId));
    expect(b.snippets.find((x) => x.text.startsWith('Then'))?.metrics?.inInitialViewport).toBe(false);
  });

  it('a text change still changes the revision (control)', () => {
    document.body.innerHTML = page(32, 11, '#999');
    const a = snapshot(document, OPTS);
    document.body.innerHTML = page(32, 11, '#999').replace('$119.88', '$129.88');
    expect(snapshot(document, OPTS).revision).not.toBe(a.revision);
  });

  it('unavailable metrics are ABSENT, never 0 (colours/opacity unknown; measurement throws)', () => {
    document.body.innerHTML = page(32, 11, '#999');
    const m = snapshot(document, OPTS).snippets[0]?.metrics;
    expect(m).toBeDefined();
    expect(m && 'color' in m).toBe(false);
    expect(m && 'background' in m).toBe(false);
    expect(m && 'opacity' in m).toBe(false);
    fake.throws = true;
    const t = snapshot(document, OPTS).snippets[0]?.metrics;
    expect(t && ('color' in t || 'opacity' in t)).toBe(false);
    expect(t?.fontPx).toBe(32); // independent metrics survive one failing getter
  });

  it('FAIL CLOSED: a snippet whose runs differ in size/colour reports neither (never the longest run)', () => {
    let calls = 0;
    fake.colours = { fg: { r: 0, g: 0, b: 0, a: 1 }, bg: { r: 255, g: 255, b: 255, a: 1 } };
    document.body.innerHTML = '<main><p style="font-size:32px">Try 7 days free, then <span style="font-size:9px">$119.88 per year</span>.</p></main>';
    const one = snapshot(document, OPTS).snippets.find((x) => x.text.includes('$119.88'));
    expect(one?.metrics?.fontPx).toBeUndefined();
    // Colours: the fake returns a different colour for the second run → both absent.
    const orig = fake.colours;
    Object.defineProperty(fake, 'colours', { configurable: true, get: () => (calls++ % 2 === 0 ? orig : { fg: { r: 170, g: 170, b: 170, a: 1 }, bg: orig.bg }) });
    document.body.innerHTML = '<main><p style="font-size:20px">Try 7 days free, then <span style="font-size:20px">$119.88 per year</span>.</p></main>';
    const two = snapshot(document, OPTS).snippets.find((x) => x.text.includes('$119.88'));
    expect(two?.metrics?.fontPx).toBe(20); // same size in every run: reported
    expect(two?.metrics && ('color' in two.metrics || 'background' in two.metrics)).toBe(false);
    Object.defineProperty(fake, 'colours', { configurable: true, writable: true, value: null });
  });

  it('FAIL CLOSED: transformed/zoomed chain, or a line box that does not match the font size → fontPx absent', () => {
    document.body.innerHTML = page(32, 11, '#999');
    fake.scaled = true;
    expect(snapshot(document, OPTS).snippets.every((x) => x.metrics?.fontPx === undefined)).toBe(true);
    fake.scaled = false; lineScale = 0.35 * 1.2; // rendered at about a third of its CSS size
    expect(snapshot(document, OPTS).snippets.every((x) => x.metrics?.fontPx === undefined)).toBe(true);
    lineScale = 2.5;
    expect(snapshot(document, OPTS).snippets.every((x) => x.metrics?.fontPx === undefined)).toBe(true);
    lineScale = 1.2;
    expect(snapshot(document, OPTS).snippets.every((x) => x.metrics?.fontPx !== undefined)).toBe(true); // control
  });

  it('FAIL CLOSED: fixed/sticky chain → no box and no first-screen flag', () => {
    document.body.innerHTML = page(32, 11, '#999');
    fake.pinned = true;
    for (const x of snapshot(document, OPTS).snippets) { expect(x.metrics?.box).toBeUndefined(); expect(x.metrics?.inInitialViewport).toBeUndefined(); }
  });

  it('metrics are OPT-IN: default and metrics:false record none (rechecks, Show on page, selection, action) with the same revision', () => {
    fake.colours = { fg: { r: 0, g: 0, b: 0, a: 1 }, bg: { r: 255, g: 255, b: 255, a: 1 } };
    document.body.innerHTML = page(32, 11, '#999');
    const a = snapshot(document, OPTS);
    const b = snapshot(document, { ...OPTS, metrics: false });
    const d = snapshot(document, { demoStoreOrigins: [] });
    expect(d.snippets.every((x) => x.metrics === undefined)).toBe(true);
    expect(d.revision).toBe(a.revision);
    expect(b.snippets.every((x) => x.metrics === undefined)).toBe(true);
    expect(a.snippets.some((x) => x.metrics !== undefined)).toBe(true);
    expect(b.revision).toBe(a.revision);
    expect(b.snippets.map((x) => x.evidenceId)).toEqual(a.snippets.map((x) => x.evidenceId));
  });

  it('FAIL CLOSED: a ::first-line/::first-letter with another font-size → fontPx absent', () => {
    document.body.innerHTML = page(32, 32, '#000');
    fake.pseudo = [{ fg: 'rgb(0, 0, 0)', fontPx: 11 }];
    for (const x of snapshot(document, OPTS).snippets) expect(x.metrics?.fontPx).toBeUndefined();
    fake.pseudo = [{ fg: 'rgb(238, 238, 238)', fontPx: 32 }]; // colour-only pseudo: size still known
    expect(snapshot(document, OPTS).snippets[0]?.metrics?.fontPx).toBe(32);
  });

  it('FAIL CLOSED: a FontFace with size-adjust or ascent/descent overrides → no CSS font size anywhere; plain faces are fine', () => {
    document.body.innerHTML = page(32, 11, '#999');
    fakeFaces.push(fakeFace('100%', 'normal', 'normal'));
    expect(snapshot(document, OPTS).snippets.every((x) => x.metrics?.fontPx !== undefined)).toBe(true); // control
    for (const [sa, a, d] of [['45%', 'normal', 'normal'], ['100%', '80%', 'normal'], ['100%', 'normal', '10%']] as const) {
      fakeFaces.length = 0; fakeFaces.push(fakeFace('100%', 'normal', 'normal'), fakeFace(sa, a, d));
      const snips = snapshot(document, OPTS).snippets;
      expect(snips.every((x) => x.metrics?.fontPx === undefined)).toBe(true);
      expect(snips.some((x) => x.metrics?.box !== undefined)).toBe(true); // other metrics unaffected
    }
  });

  it('cost bound: a snippet of more than MAX_METRIC_RUNS text runs gets no metrics (fail closed); one at the bound does', async () => {
    const { MAX_METRIC_RUNS } = await import('../src/content/collect.js');
    const many = (n: number): string => `<main><p style="font-size:20px">${Array.from({ length: n }, (_, i) => `<span style="font-size:20px">w${i} </span>`).join('')}</p></main>`;
    document.body.innerHTML = many(MAX_METRIC_RUNS);
    expect(snapshot(document, OPTS).snippets[0]?.metrics?.fontPx).toBe(20);
    document.body.innerHTML = many(MAX_METRIC_RUNS + 1);
    expect(snapshot(document, OPTS).snippets.every((x) => x.metrics === undefined)).toBe(true);
  });
});
