// @vitest-environment jsdom
/**
 * F25 web-preview "Show on page" (apps/web/preview/src/show-on-page.ts) in jsdom. Fictional store
 * markup only. jsdom has no CSS Custom Highlight API, so the Selection fallback runs by default; the
 * highlight path is exercised with a minimal registry stand-in. Real-Chromium behaviour (the
 * Highlight API, CSP, scrolling) is covered by tests/e2e/preview-flow.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HIGHLIGHT_NAME, SHOW_ON_PAGE_COPY, clearShowOnPage, locateQuote, showOnPage } from '../preview/src/show-on-page.js';

const STORE = `
  <div id="store">
    <fieldset>
      <div class="plan"><input type="radio" id="plan-annual"><label for="plan-annual"><span>Annual</span> <span>7-day free trial, then $119.88/year</span></label></div>
      <div class="plan"><input type="radio" id="plan-monthly"><label for="plan-monthly"><span>Monthly</span> <span>7-day free trial, then $12.99/month</span></label></div>
    </fieldset>
    <p class="total"><span>Due today</span><strong>$0.00</strong></p>
    <p>Cancellation requests are   processed
       within <em>72 hours</em>.</p>
    <p>Twice: same words. Twice: same words.</p>
    <p hidden>Hidden: then $119.88/year</p>
    <p>Minimum term 11 years.</p>
    <p>Notice period <b>2</b>2 weeks.</p>
    <p aria-hidden="true">Aria hidden: no refunds</p>
    <div inert><p>Inert: no refunds</p></div>
    <span style="position:absolute;width:1px;height:1px;overflow:hidden">Clipped: no refunds</span>
    <div data-sd-demo-controls><p>Cancellation requests are processed within 72 hours.</p></div>
  </div>`;

let root: HTMLElement;
let scrolled: Element[] = [];
beforeEach(() => {
  document.body.innerHTML = STORE;
  root = document.getElementById('store')!;
  scrolled = [];
  // jsdom has no layout: record scrollIntoView calls instead.
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
});
afterEach(() => {
  clearShowOnPage(document);
  delete (window as unknown as { CSS?: unknown }).CSS;
  delete (window as unknown as { Highlight?: unknown }).Highlight;
});

describe('locateQuote: the unique exact occurrence in rendered, non-excluded store text', () => {
  it('finds a quote inside one element, across inline elements and collapsed whitespace', () => {
    const a = locateQuote(root, 'then $119.88/year');
    expect(a.kind).toBe('unique');
    if (a.kind === 'unique') expect(a.range.toString()).toBe('then $119.88/year');
    const b = locateQuote(root, 'Cancellation requests are processed within 72 hours');
    expect(b.kind).toBe('unique'); // the demo-controls copy is not counted
    if (b.kind === 'unique') expect(b.range.toString().replace(/\s+/g, ' ')).toBe('Cancellation requests are processed within 72 hours');
  });
  it('matches the capture\'s one-line join ("Due today: $0.00")', () => {
    expect(locateQuote(root, 'Due today: $0.00').kind).toBe('unique');
  });
  it('token boundaries: "1 year" is not found inside "11 years"; the whole token is', () => {
    expect(locateQuote(root, '1 year').kind).toBe('not_found');
    expect(locateQuote(root, '1 years').kind).toBe('not_found');
    expect(locateQuote(root, '2 weeks').kind).toBe('not_found'); // an inline element boundary is not a word boundary
    expect(locateQuote(root, '22 weeks').kind).toBe('unique');
    expect(locateQuote(root, '11 years').kind).toBe('unique');
  });
  it('aria-hidden, inert and visually clipped text is not matched (as the capture does not read it)', () => {
    for (const q of ['Aria hidden: no refunds', 'Inert: no refunds', 'Clipped: no refunds']) expect(locateQuote(root, q).kind, q).toBe('not_found');
  });
  it('none, more than once, or only in hidden text → no range', () => {
    expect(locateQuote(root, 'then $119.89/year').kind).toBe('not_found');
    expect(locateQuote(root, 'same words').kind).toBe('ambiguous');
    expect(locateQuote(root, 'Hidden: then $119.88/year').kind).toBe('not_found');
    expect(locateQuote(root, '   ').kind).toBe('not_found');
  });
});

describe('showOnPage', () => {
  const observe = (): MutationRecord[] => {
    const recs: MutationRecord[] = [];
    const mo = new MutationObserver((r) => recs.push(...r));
    mo.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    return Object.assign(recs, { stop: () => { recs.push(...mo.takeRecords()); mo.disconnect(); } });
  };

  it('selection fallback: selects exactly the quote, focuses the label\'s existing control, writes nothing to the store DOM', () => {
    const before = root.innerHTML;
    const recs = observe() as MutationRecord[] & { stop: () => void };
    const out = showOnPage({ doc: document, root, quote: 'then $119.88/year', savedRevision: 'sha256:a', currentRevision: 'sha256:a' });
    recs.stop();
    expect(out).toEqual({ kind: 'shown', method: 'selection', focused: true });
    expect(document.getSelection()?.toString()).toBe('then $119.88/year');
    expect(document.activeElement?.id).toBe('plan-annual');
    expect(scrolled.map((e) => e.textContent)).toEqual(['7-day free trial, then $119.88/year']);
    expect([...recs]).toEqual([]);
    expect(root.innerHTML).toBe(before);
    expect((document.getElementById('plan-annual') as HTMLInputElement).checked).toBe(false); // focus only, no change
  });

  it('highlight API when present: registers one named highlight with the exact range; clear removes it', () => {
    const reg = new Map<string, { ranges: Range[] }>();
    class FakeHighlight { ranges: Range[]; constructor(...r: Range[]) { this.ranges = r; } }
    Object.assign(window, { CSS: { highlights: reg }, Highlight: FakeHighlight });
    const out = showOnPage({ doc: document, root, quote: 'Cancellation requests are processed within 72 hours', savedRevision: 'r', currentRevision: 'r' });
    expect(out.kind).toBe('shown');
    if (out.kind === 'shown') { expect(out.method).toBe('highlight'); expect(out.focused).toBe(false); } // a <p> is not focusable; no tabindex is added
    expect(reg.get(HIGHLIGHT_NAME)?.ranges.map((r) => r.toString().replace(/\s+/g, ' '))).toEqual(['Cancellation requests are processed within 72 hours']);
    expect(document.getSelection()?.toString()).toBe('');
    clearShowOnPage(document);
    expect(reg.has(HIGHLIGHT_NAME)).toBe(false);
  });

  it('revision changed, unknown, not found or ambiguous → nothing marked, honest outcome', () => {
    expect(showOnPage({ doc: document, root, quote: 'then $119.88/year', savedRevision: 'old', currentRevision: 'new' })).toEqual({ kind: 'changed' });
    expect(showOnPage({ doc: document, root, quote: 'then $119.88/year', savedRevision: 'r', currentRevision: null })).toEqual({ kind: 'changed' });
    expect(showOnPage({ doc: document, root: null, quote: 'then $119.88/year', savedRevision: 'r', currentRevision: 'r' })).toEqual({ kind: 'changed' });
    expect(showOnPage({ doc: document, root, quote: 'then $9.99/year', savedRevision: 'r', currentRevision: 'r' })).toEqual({ kind: 'not_found' });
    expect(showOnPage({ doc: document, root, quote: 'same words', savedRevision: 'r', currentRevision: 'r' })).toEqual({ kind: 'ambiguous' });
    expect(document.getSelection()?.toString()).toBe('');
    expect(scrolled).toEqual([]);
    expect(SHOW_ON_PAGE_COPY.not_found).toContain('This quote is no longer on the page');
    expect(SHOW_ON_PAGE_COPY.changed).toContain('This quote is no longer on the page');
    expect(SHOW_ON_PAGE_COPY.ambiguous).toContain('found more than once');
  });

  it('a new show first clears the previous mark', () => {
    showOnPage({ doc: document, root, quote: 'then $119.88/year', savedRevision: 'r', currentRevision: 'r' });
    expect(showOnPage({ doc: document, root, quote: 'same words', savedRevision: 'r', currentRevision: 'r' }).kind).toBe('ambiguous');
    expect(document.getSelection()?.toString()).toBe('');
  });
});
