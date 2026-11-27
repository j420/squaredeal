// @vitest-environment jsdom
/**
 * F41 white-canvas rule (review rounds 5–6) in the REAL VisibilityOracle.textColours. jsdom has no
 * cascade for most properties, so getComputedStyle is replaced (before content/dom.ts captures it
 * at load) by a labelled fake that returns plain defaults plus the values each test sets. The DOM,
 * the meta element and every oracle code path are real. Synthetic markup only. Removing the canvas
 * rule (or the meta check) makes these tests fail.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Props = Record<string, string>;
const DEFAULTS: Props = {
  'background-color': 'rgba(0, 0, 0, 0)', 'background-image': 'none', 'background-clip': 'border-box', '-webkit-background-clip': 'border-box',
  color: 'rgb(119, 119, 119)', '-webkit-text-fill-color': 'rgb(119, 119, 119)', 'font-size': '32px', display: 'block', position: 'static',
  'mix-blend-mode': 'normal', 'box-shadow': 'none', 'outline-style': 'none', 'margin-top': '0px', 'margin-right': '0px', 'margin-bottom': '0px',
  'margin-left': '0px', 'text-decoration-line': 'none', '-webkit-text-stroke-width': '0px', 'text-shadow': 'none', 'backdrop-filter': 'none',
  '-webkit-backdrop-filter': 'none', 'color-scheme': 'normal', content: 'none', transform: 'none', filter: 'none', opacity: '1',
};
/** Per-element overrides (by element id; 'root' = <html>). */
let overrides: Record<string, Props> = {};
const camel = (k: string): string => k.replace(/^-webkit-/, 'webkit-').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
function fakeStyle(el: Element, pseudo?: string | null): CSSStyleDeclaration {
  const key = el.tagName === 'HTML' ? 'root' : el.id;
  const props: Props = { ...DEFAULTS, ...(pseudo ? {} : overrides[key] ?? {}) };
  if (pseudo) { // pseudo-elements inherit the element's colour and size (no pseudo rules in these tests)
    const own = overrides[key] ?? {};
    props.color = own.color ?? DEFAULTS.color ?? ''; props['-webkit-text-fill-color'] = props.color; props['font-size'] = own['font-size'] ?? DEFAULTS['font-size'] ?? '';
  }
  const decl: Record<string, unknown> = { getPropertyValue: (n: string) => props[n] ?? '' };
  for (const [k, v] of Object.entries(props)) decl[camel(k)] = v;
  return decl as unknown as CSSStyleDeclaration;
}
(globalThis as unknown as { getComputedStyle: typeof fakeStyle }).getComputedStyle = fakeStyle;
// jsdom lacks these accessors; dom.ts resolves them at load (as in capture-metrics.test.ts).
for (const [p, n] of [[Text.prototype, 'assignedSlot'], [Element.prototype, 'assignedSlot']] as const)
  if (!Object.getOwnPropertyDescriptor(p, n)) Object.defineProperty(p, n, { get: () => null, configurable: true });
if (!Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'isContentEditable'))
  Object.defineProperty(HTMLElement.prototype, 'isContentEditable', { get() { return false; }, configurable: true });
const { VisibilityOracle, canvasIsLight } = await import('../src/content/visibility.js');

const PAGE = '<main id="m"><p id="t">Try 7 days free, then $119.88 per year.</p></main>';
function colours(head = ''): ReturnType<InstanceType<typeof VisibilityOracle>['textColours']> {
  document.head.innerHTML = head;
  document.body.innerHTML = PAGE;
  const oracle = new VisibilityOracle(document, { left: 0, top: 0, right: 1000, bottom: 1000 }, new Set([document.documentElement, document.body]));
  return oracle.textColours(document.getElementById('t') as Element);
}
beforeEach(() => { overrides = {}; vi.restoreAllMocks(); });

describe('F41 white-canvas rule (real oracle)', () => {
  it('CONTROL: transparent chain, light root, no meta → colours over the assumed white canvas', () => {
    expect(colours()).toEqual({ fg: { r: 119, g: 119, b: 119, a: 1 }, bg: { r: 255, g: 255, b: 255, a: 1 } });
    overrides.root = { 'color-scheme': 'light' };
    expect(colours()).not.toBeNull();
  });
  it.each(['dark', 'light dark', 'only light', 'only dark', ''])('root color-scheme %j with a transparent chain → unknown', (scheme) => {
    overrides.root = { 'color-scheme': scheme };
    expect(colours()).toBeNull();
  });
  it.each(['dark', 'light dark', 'DARK', 'dark light'])('<meta name="color-scheme" content=%j> → unknown even though the root computes "normal"', (content) => {
    expect(colours(`<meta name="color-scheme" content="${content}">`)).toBeNull();
    expect(colours(`<meta name="COLOR-SCHEME" content="${content}">`)).toBeNull();
  });
  it('<meta name="color-scheme"> without a readable content → unknown; content "light" or "normal" → light', () => {
    expect(colours('<meta name="color-scheme">')).toBeNull();
    expect(colours('<meta name="color-scheme" content="light">')).not.toBeNull();
    expect(colours('<meta name="color-scheme" content="normal">')).not.toBeNull();
    expect(colours('<meta name="viewport" content="dark">')).not.toBeNull(); // another meta: ignored
  });
  it('an opaque ancestor background is the backdrop: the canvas (and its scheme) is not reached', () => {
    overrides.root = { 'color-scheme': 'dark' };
    overrides.m = { 'background-color': 'rgb(32, 32, 32)' };
    expect(colours('<meta name="color-scheme" content="dark">')).toEqual({ fg: { r: 119, g: 119, b: 119, a: 1 }, bg: { r: 32, g: 32, b: 32, a: 1 } });
  });
  it('canvasIsLight (pure)', () => {
    expect(canvasIsLight('normal', [])).toBe(true);
    expect(canvasIsLight(' light ', ['light'])).toBe(true);
    expect(canvasIsLight(null, [])).toBe(false);
    expect(canvasIsLight('normal', [null])).toBe(false);
    expect(canvasIsLight('normal', ['light dark'])).toBe(false);
    expect(canvasIsLight('light dark', [])).toBe(false);
  });
});
