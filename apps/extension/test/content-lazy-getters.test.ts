// @vitest-environment jsdom
/**
 * Load-time safety of the F08/F25 content modules (own-selection.ts, show-on-page.ts, selection.ts):
 * a browser that renames or moves an accessor (Chromium 158 inserted NodeRange into the Range chain)
 * must never stop them from loading, and each function must fail safe. Getters are DELETED from the
 * prototype chain here (restored afterwards), the modules are re-imported fresh, and the outcomes are
 * checked. Also: the BUILT content.js (apps/extension/dist/test, from `pnpm build`) is evaluated in a
 * separate jsdom window with those getters missing and must still install its message listener.
 * jsdom has no layout: the visibility oracle is a labelled fake and checkVisibility is polyfilled.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { SelectionRequest, SelectionResult, ShowOnPageRequest, ShowOnPageResult } from '@sd/domain';

// jsdom ships no type declarations; only the constructor and window are used here.
type JsdomCtor = new (html: string, o: { url: string; runScripts: 'outside-only' }) => { window: Window & { close(): void } };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as { JSDOM: JsdomCtor };

vi.mock('../src/content/visibility.js', () => ({
  VisibilityOracle: class { verdict(): 'visible' { return 'visible'; } },
}));

type Opts = { demoStoreOrigins: readonly string[] };
type Show = (doc: Document, req: ShowOnPageRequest, opts: Opts) => ShowOnPageResult | null;
type ReadSel = (doc: Document, req: SelectionRequest, opts: Opts) => SelectionResult | null;
type Snap = (doc: Document, opts: Opts) => { revision: string; snippets: { evidenceId: string; text: string }[] };
type Own = { rememberShownRange(r: Range): void; isShownRange(r: Range): boolean };

/** Every accessor these modules resolve lazily. */
const LAZY = ['startContainer', 'startOffset', 'endContainer', 'endOffset', 'collapsed', 'commonAncestorContainer', 'rangeCount', 'activeElement', 'designMode', 'innerText'];

function polyfill(w: Window & typeof globalThis): void {
  const rect = (): DOMRect => ({ x: 0, y: 0, width: 100, height: 16, top: 0, left: 0, right: 100, bottom: 16, toJSON: () => ({}) }) as DOMRect;
  const proto = w.Element.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= function (this: Element): boolean { return !this.closest('[hidden]'); };
  proto.scrollIntoView = function (): void { /* jsdom: no layout */ };
  const rp = w.Range.prototype as unknown as Record<string, unknown>;
  rp.getBoundingClientRect ??= rect;
  rp.getClientRects ??= () => ({ length: 1, item: () => rect(), [Symbol.iterator]: function* () { yield rect(); } });
  const getterless = (p0: object, name: string, get: (this: never) => unknown): void => {
    for (let p: object | null = p0; p; p = Object.getPrototypeOf(p) as object | null) if (Object.getOwnPropertyDescriptor(p, name)?.get) return;
    Object.defineProperty(p0, name, { get, configurable: true });
  };
  getterless(w.HTMLElement.prototype, 'isContentEditable', function (this: HTMLElement) { return this.closest('[contenteditable="true"]') !== null; } as never);
  getterless(w.HTMLElement.prototype, 'innerText', function (this: HTMLElement) { return this.textContent ?? ''; } as never);
  getterless(w.Text.prototype, 'assignedSlot', function () { return null; } as never);
  getterless(w.Element.prototype, 'assignedSlot', function () { return null; } as never);
  getterless(w.Document.prototype, 'designMode', function () { return 'off'; } as never);
}

/** Deletes `name` wherever it is defined on the chains of these prototypes; returns a restore function. */
function removeGetters(names: readonly string[], protos: object[]): () => void {
  const removed: [object, string, PropertyDescriptor][] = [];
  for (const name of names) for (const p0 of protos)
    for (let p: object | null = p0; p; p = Object.getPrototypeOf(p) as object | null) {
      const d = Object.getOwnPropertyDescriptor(p, name);
      if (d?.get && Reflect.deleteProperty(p, name)) removed.push([p, name, d]);
    }
  return () => { for (const [p, n, d] of removed.reverse()) Object.defineProperty(p, n, d); };
}
const chains = (): object[] => [Range.prototype, Selection.prototype, Document.prototype, HTMLElement.prototype];

beforeAll(() => { polyfill(window); });
let restore: () => void = () => undefined;
afterEach(() => { restore(); restore = () => undefined; document.getSelection()?.removeAllRanges(); });

const OPTS: Opts = { demoStoreOrigins: [] };
const STORE = '<main><p>Annual plan: then $119.88/year after the trial.</p><input id="email" type="text"></main>';
async function fresh(): Promise<{ showOnPage: Show; readSelection: ReadSel; snapshot: Snap; own: Own }> {
  vi.resetModules();
  const own = await import('../src/content/own-selection.js') as Own;
  const { showOnPage } = await import('../src/content/show-on-page.js') as unknown as { showOnPage: Show };
  const { readSelection } = await import('../src/content/selection.js') as unknown as { readSelection: ReadSel };
  const { snapshot } = await import('../src/content/collect.js') as unknown as { snapshot: Snap };
  return { showOnPage, readSelection, snapshot, own };
}
function setup(snapshot: Snap): ShowOnPageRequest {
  document.body.innerHTML = STORE; // synthetic markup
  const s = snapshot(document, OPTS);
  const ev = s.snippets.find((x) => x.text.includes('then $119.88/year'));
  if (!ev) throw new Error('no snippet');
  return { type: 'sd.showOnPage', revision: s.revision, evidenceId: ev.evidenceId, quote: 'then $119.88/year' };
}
const SEL: SelectionRequest = { type: 'sd.captureSelection', requestId: 'req_abcdef12', want: 'selection' };

describe('F08/F25 content modules never throw at load; each function fails safe', () => {
  it('all lazily-resolved getters missing: own-selection, show-on-page and selection still import', async () => {
    restore = removeGetters(LAZY, chains());
    expect(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Range.prototype), 'startContainer')).toBeUndefined();
    await expect(fresh()).resolves.toBeDefined();
  });

  it('control: with every getter present Show on page selects the quote', async () => {
    const m = await fresh();
    expect(m.showOnPage(document, setup(m.snapshot), OPTS)).toEqual({ status: 'shown' });
    expect(document.getSelection()?.toString()).toBe('then $119.88/year');
  });

  it('show-on-page: commonAncestorContainer missing → not_found, nothing selected', async () => {
    const m = await fresh();
    const req = setup(m.snapshot);
    restore = removeGetters(['commonAncestorContainer'], chains());
    expect(m.showOnPage(document, req, OPTS)).toEqual({ status: 'not_found' });
    expect(document.getSelection()?.rangeCount).toBe(0);
  });

  it('focusInField: activeElement missing → focus_in_field (refuse), selection untouched', async () => {
    const m = await fresh();
    const req = setup(m.snapshot);
    restore = removeGetters(['activeElement'], chains());
    expect(m.showOnPage(document, req, OPTS)).toEqual({ status: 'focus_in_field' });
    expect(document.getSelection()?.rangeCount).toBe(0);
  });

  it('own-selection: boundaries unreadable → not Square Deal\'s own when nothing was shown; Square Deal\'s own once something was', async () => {
    const m = await fresh();
    document.body.innerHTML = STORE;
    const r = document.createRange();
    r.selectNodeContents(document.querySelector('p')!);
    restore = removeGetters(['startContainer'], chains());
    expect(m.own.isShownRange(r)).toBe(false);
    m.own.rememberShownRange(document.createRange());
    expect(m.own.isShownRange(r)).toBe(true);
  });

  it('readSelection: a range getter missing → null (no reply; the panel fails closed), never a throw', async () => {
    const m = await fresh();
    document.body.innerHTML = STORE;
    const r = document.createRange();
    r.selectNodeContents(document.querySelector('p')!);
    document.getSelection()?.addRange(r);
    expect(m.readSelection(document, SEL, OPTS)?.status).toBe('ok'); // control (fresh module, getters present)
    const m2 = await fresh(); // getters resolve on first use and are then cached: remove BEFORE first use
    restore = removeGetters(['startContainer'], chains());
    expect(m2.readSelection(document, SEL, OPTS)).toBeNull();
  });
});

const BUILT = 'apps/extension/dist/test/content.js';
describe.skipIf(!existsSync(BUILT))('built content.js (run `pnpm build` first)', () => {
  it('loads and installs its listener in a window where every lazily-resolved getter is missing', () => {
    const dom = new JSDOM('<!doctype html><html lang="en"><body><p>then $119.88/year</p></body></html>', { url: 'https://store.example.test/', runScripts: 'outside-only' });
    const w = dom.window as unknown as Window & typeof globalThis;
    polyfill(w);
    const removedBefore = removeGetters(LAZY, [w.Range.prototype, w.Selection.prototype, w.Document.prototype, w.HTMLElement.prototype]);
    void removedBefore; // the window is discarded afterwards
    const listeners: unknown[] = [];
    (w as unknown as { chrome: unknown }).chrome = {
      runtime: { id: 'x', getURL: () => 'chrome-extension://x/', onMessage: { addListener: (f: unknown) => listeners.push(f) }, sendMessage: async () => undefined },
    };
    const run = (w as unknown as { eval: (s: string) => unknown }).eval;
    expect(() => run(readFileSync(BUILT, 'utf8'))).not.toThrow();
    expect(listeners).toHaveLength(1);
    dom.window.close();
  });
});
