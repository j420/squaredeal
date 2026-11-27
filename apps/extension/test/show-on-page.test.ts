// @vitest-environment jsdom
/**
 * F25 "Show on page" (extension). Pure matcher (quote-match.ts), the panel-side orchestrator and the
 * content half (show-on-page.ts) in jsdom. jsdom has no layout, so the ADR-006 visibility ORACLE is
 * replaced by a labelled fake that marks nodes carrying `data-test-hidden` as suspicious (the real
 * oracle runs in real Chromium in tests/e2e/panel-show-on-page.spec.ts); checkVisibility and Range
 * rects are polyfilled for the test only. The snapshot, revision, matching, selection and the reply
 * schema are real. Fictional markup only.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShowOnPageRequest, ShowOnPageResult } from '@sd/domain';
import { matchQuote, quoteNeedle, type TextRun } from '../src/content/quote-match.js';
import { createShowOnPageOrchestrator } from '../src/capture/show-on-page-orchestrator.js';

vi.mock('../src/content/visibility.js', () => ({
  VisibilityOracle: class {
    verdict(styleParent: Element): 'visible' | 'suspicious' { return styleParent.closest('[data-test-hidden]') ? 'suspicious' : 'visible'; }
  },
}));

type Snap = (doc: Document, opts: { demoStoreOrigins: readonly string[] }) => { revision: string; snippets: { evidenceId: string; text: string; visibility: string }[] };
type Show = (doc: Document, req: ShowOnPageRequest, opts: { demoStoreOrigins: readonly string[] }) => ShowOnPageResult;
let snapshot: Snap;
let showOnPage: Show;
const scrolled: Element[] = [];

beforeAll(async () => {
  const rect = (): DOMRect => ({ x: 0, y: 0, width: 100, height: 16, top: 0, left: 0, right: 100, bottom: 16, toJSON: () => ({}) }) as DOMRect;
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= function (this: Element): boolean { return !this.closest('[hidden]') && (this as HTMLElement).style?.display !== 'none'; };
  // jsdom has no layout: record scrollIntoView calls (captured by show-on-page.ts at import time).
  proto.scrollIntoView = function (this: Element): void { scrolled.push(this); };
  const rp = Range.prototype as unknown as Record<string, unknown>;
  rp.getBoundingClientRect ??= rect;
  rp.getClientRects ??= () => ({ length: 1, item: () => rect(), [Symbol.iterator]: function* () { yield rect(); } });
  const getterless = (p0: object, name: string, get: (this: never) => unknown): void => {
    for (let p: object | null = p0; p; p = Object.getPrototypeOf(p) as object | null) if (Object.getOwnPropertyDescriptor(p, name)?.get) return;
    Object.defineProperty(p0, name, { get, configurable: true });
  };
  getterless(HTMLElement.prototype, 'isContentEditable', function (this: HTMLElement) { return this.closest('[contenteditable=""], [contenteditable="true"]') !== null; } as never);
  getterless(Text.prototype, 'assignedSlot', function () { return null; } as never);
  getterless(Element.prototype, 'assignedSlot', function () { return null; } as never);
  ({ snapshot } = await import('../src/content/collect.js') as unknown as { snapshot: Snap });
  ({ showOnPage } = await import('../src/content/show-on-page.js') as unknown as { showOnPage: Show });
});

// ── pure matcher ───────────────────────────────────────────────────────────────────────────────
const runs = (...parts: [string, unknown][]): TextRun<number>[] => parts.map(([text, block], i) => ({ node: i, text, block }));

describe('matchQuote (shared with the web preview)', () => {
  it('finds the unique occurrence with node/offset positions, ignoring whitespace runs and colons', () => {
    const r = matchQuote(runs(['7-day free trial, then ', 'A'], ['$119.88/year', 'A']), 'then $119.88/year');
    expect(r).toEqual({ kind: 'unique', start: { node: 0, offset: 18 }, end: { node: 1, offset: 11 } });
    expect(matchQuote(runs(['Due today', 'A'], ['$0.00', 'B']), 'Due today: $0.00').kind).toBe('unique');
  });
  it('0 → not_found, >1 → ambiguous, empty needle → not_found', () => {
    expect(matchQuote(runs(['Annual plan', 'A']), 'Monthly plan').kind).toBe('not_found');
    expect(matchQuote(runs(['same words', 'A'], ['same words', 'B']), 'same words').kind).toBe('ambiguous');
    expect(matchQuote(runs(['x', 'A']), ' : ​ ').kind).toBe('not_found');
    expect(quoteNeedle('Due today: $0.00')).toBe('Duetoday$0.00');
  });
  it('token boundaries: whitespace or a change of block separates words; an inline boundary does not', () => {
    expect(matchQuote(runs(['Minimum term 11 years.', 'A']), '1 years').kind).toBe('not_found');
    expect(matchQuote(runs(['Minimum term 11 years.', 'A']), '11 years').kind).toBe('unique');
    expect(matchQuote(runs(['Notice period ', 'A'], ['2', 'A'], ['2 weeks.', 'A']), '2 weeks').kind).toBe('not_found');
    expect(matchQuote(runs(['Total', 'A'], ['12', 'B']), '12').kind).toBe('unique'); // a new block is a boundary
    expect(matchQuote(runs(['Total', 'A'], ['12', 'A']), '12').kind).toBe('not_found');
  });
});

// ── panel-side orchestrator ────────────────────────────────────────────────────────────────────
const REV = `sha256:${'a'.repeat(64)}`;
const INPUT = { revision: REV, evidenceId: 'ev_abc', quote: 'then $119.88/year' };

describe('createShowOnPageOrchestrator', () => {
  it('sends one strict sd.showOnPage to the given tab and returns the validated status', async () => {
    const sent: [number, unknown][] = [];
    const o = createShowOnPageOrchestrator(async (t, m) => { sent.push([t, m]); return { status: 'shown' }; });
    expect(await o.show(7, INPUT)).toBe('shown');
    expect(sent).toEqual([[7, { type: 'sd.showOnPage', ...INPUT }]]);
  });
  it('fails closed as unreachable: no tab, invalid request, rejected send, no reply, invalid reply (nothing sent when invalid)', async () => {
    const send = vi.fn(async (): Promise<unknown> => ({ status: 'shown' }));
    const o = createShowOnPageOrchestrator(send);
    expect(await o.show(null, INPUT)).toBe('unreachable');
    expect(await o.show(7, { ...INPUT, revision: 'sha256:short' })).toBe('unreachable');
    expect(await o.show(7, { ...INPUT, quote: ' ' })).toBe('unreachable');
    expect(send).not.toHaveBeenCalled();
    for (const reply of [undefined, null, { status: 'maybe' }, { status: 'shown', text: 'leak' }, 'shown'])
      expect(await createShowOnPageOrchestrator(async () => reply).show(7, INPUT)).toBe('unreachable');
    expect(await createShowOnPageOrchestrator(async () => { throw new Error('Could not establish connection'); }).show(7, INPUT)).toBe('unreachable');
  });
});

// ── content half ───────────────────────────────────────────────────────────────────────────────
const STORE = `
  <main>
    <h1>Fictional store</h1>
    <label><input type="radio" name="plan" id="plan-annual" checked> <span>Annual</span> <span>7-day free trial, then $119.88/year</span></label>
    <label><input type="radio" name="plan" id="plan-monthly"> <span>Monthly</span> <span>7-day free trial, then $12.99/month</span></label>
    <p>Minimum term 11 years.</p>
    <p data-test-hidden>Hidden copy: then $119.88/year</p>
    <p hidden>Not rendered: then $119.88/year</p>
    <div data-sd-demo-controls><p>Demo: then $119.88/year</p></div>
  </main>`;
const OPTS = { demoStoreOrigins: [location.origin] };

function page(html = STORE): Document {
  document.documentElement.setAttribute('lang', 'en');
  document.body.innerHTML = html; // test fixture only (synthetic markup)
  document.getSelection()?.removeAllRanges();
  scrolled.length = 0;
  return document;
}
const evidenceFor = (doc: Document, needle: string): { revision: string; evidenceId: string } => {
  const s = snapshot(doc, OPTS);
  const ev = s.snippets.find((x) => x.visibility === 'visible' && x.text.includes(needle));
  if (!ev) throw new Error(`no visible snippet with ${needle}: ${s.snippets.map((x) => x.text).join(' | ')}`);
  return { revision: s.revision, evidenceId: ev.evidenceId };
};
const req = (over: Partial<ShowOnPageRequest> & { revision: string; evidenceId: string }): ShowOnPageRequest => ({ type: 'sd.showOnPage', quote: 'then $119.88/year', ...over });

describe('content showOnPage (same snapshot as capture; read-only)', () => {
  beforeEach(() => { page(); });

  it('selects the unique visible occurrence (hidden, suspicious and demo-control copies do not count) and scrolls its element; no DOM mutation', async () => {
    const at = evidenceFor(document, 'then $119.88/year');
    const before = document.body.innerHTML;
    const seen: MutationRecord[] = [];
    const mo = new MutationObserver((r) => seen.push(...r));
    mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    expect(showOnPage(document, req(at), OPTS)).toEqual({ status: 'shown' });
    await new Promise((r) => setTimeout(r, 0));
    mo.disconnect();
    expect(document.getSelection()?.toString()).toBe('then $119.88/year');
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]?.textContent).toBe('7-day free trial, then $119.88/year');
    expect(seen).toEqual([]);
    expect(document.body.innerHTML).toBe(before);
    expect(document.activeElement).toBe(document.body); // focus untouched
  });

  it('page_changed when the revision differs (nothing selected or scrolled)', () => {
    const at = evidenceFor(document, 'then $119.88/year');
    document.querySelector('p')!.textContent = 'Minimum term 12 years.';
    expect(showOnPage(document, req(at), OPTS)).toEqual({ status: 'page_changed' });
    expect(showOnPage(document, req({ ...at, revision: `sha256:${'0'.repeat(64)}` }), OPTS)).toEqual({ status: 'page_changed' });
    expect(document.getSelection()?.rangeCount).toBe(0);
    expect(scrolled).toEqual([]);
  });

  it('ambiguous when the quote occurs more than once in visible text; not_found when absent, not in that evidence, or only in hidden text', () => {
    const at = evidenceFor(document, 'then $119.88/year');
    expect(showOnPage(document, req({ ...at, quote: '7-day free trial' }), OPTS)).toEqual({ status: 'ambiguous' });
    expect(showOnPage(document, req({ ...at, quote: 'then $99.00/year' }), OPTS)).toEqual({ status: 'not_found' });
    expect(showOnPage(document, req({ ...at, quote: 'Minimum term 11 years' }), OPTS)).toEqual({ status: 'not_found' }); // other evidence
    expect(showOnPage(document, req({ ...at, evidenceId: 'ev_nosuchid' }), OPTS)).toEqual({ status: 'not_found' });
    const hidden = snapshot(document, OPTS).snippets.find((s) => s.text.startsWith('Hidden copy'));
    expect(hidden?.visibility).toBe('suspicious');
    expect(showOnPage(document, req({ ...at, evidenceId: hidden!.evidenceId, quote: 'Hidden copy' }), OPTS)).toEqual({ status: 'not_found' });
    expect(showOnPage(document, req({ ...evidenceFor(document, 'Minimum term'), quote: '1 years' }), OPTS)).toEqual({ status: 'not_found' }); // token boundary
    expect(document.getSelection()?.rangeCount).toBe(0);
    expect(scrolled).toEqual([]);
  });

  it('on a non-demo origin the demo-controls copy is page text, so the quote becomes ambiguous', () => {
    const s = snapshot(document, { demoStoreOrigins: [] });
    const ev = s.snippets.find((x) => x.visibility === 'visible' && x.text.includes('7-day free trial, then $119.88/year'));
    expect(showOnPage(document, req({ revision: s.revision, evidenceId: ev!.evidenceId }), { demoStoreOrigins: [] })).toEqual({ status: 'ambiguous' });
  });
});
