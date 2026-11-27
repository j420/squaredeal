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
const fake: { colours: { fg: Rgba; bg: Rgba } | null; opacity: number | null; throws: boolean } = { colours: null, opacity: null, throws: false };
vi.mock('../src/content/visibility.js', () => ({
  VisibilityOracle: class {
    verdict(): 'visible' { return 'visible'; }
    textColours(): { fg: Rgba; bg: Rgba } | null { if (fake.throws) throw new Error('boom'); return fake.colours; }
    opacity(): number | null { if (fake.throws) throw new Error('boom'); return fake.opacity; }
  },
}));
let rectTop = 0;
(() => { // polyfills BEFORE dom.ts captures its getters at load
  const rect = (): DOMRect => ({ x: 10, y: rectTop, width: 100, height: 16, top: rectTop, left: 10, right: 110, bottom: rectTop + 16, toJSON: () => ({}) }) as DOMRect;
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= function (this: Element): boolean { return !this.closest('[hidden]'); };
  const rp = Range.prototype as unknown as Record<string, unknown>;
  rp.getBoundingClientRect = rect;
  rp.getClientRects = () => ({ length: 1, item: () => rect(), [Symbol.iterator]: function* () { yield rect(); } });
  for (const [p, n] of [[Text.prototype, 'assignedSlot'], [Element.prototype, 'assignedSlot']] as const)
    if (!Object.getOwnPropertyDescriptor(p, n)) Object.defineProperty(p, n, { get: () => null, configurable: true });
  if (!Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'isContentEditable'))
    Object.defineProperty(HTMLElement.prototype, 'isContentEditable', { get() { return false; }, configurable: true });
})();
const { snapshot, semanticRevision } = await import('../src/content/collect.js');
beforeEach(() => { fake.colours = null; fake.opacity = null; fake.throws = false; rectTop = 0; });

const OPTS = { demoStoreOrigins: [] as string[] };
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
      box: { left: 10, top: 0, width: 100, height: 16 }, inInitialViewport: true,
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
});
