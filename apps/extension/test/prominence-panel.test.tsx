// @vitest-environment jsdom
/**
 * F41 measured-only Prominence panel card. REAL: @sd/extract rules → compileOffer → prominence.
 * Synthetic fictional captures with hand-set metrics (jsdom has no layout); expected copy lives here.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult, type Offer, type SnippetMetrics } from '@sd/domain';
import { compileOffer, rulesClaims } from '@sd/extract';
import { PROMINENCE_SUMMARY, Prominence, sizeWords } from '../src/panel/Prominence.js';

const NOW = '2026-11-26T00:00:00Z';
/** Copy bans (same lists as packages/ui/test/cases.ts / studio compare.test.tsx) plus F41 judgement words. */
const BANNED_PHRASES = ['safe', 'guaranteed', 'good to go', 'verified by square deal', 'we recommend', 'best deal', 'recommend', 'you should', 'we advise', 'our advice',
  'score', 'unfair', 'deceptive', 'misleading', 'illegal', 'compliant', 'dark pattern', 'hidden fee', 'buried', 'trick'];
const RAW = [/SUPPORTED_IN_MODEL|VIOLATION_FOUND|NO_SUPPORTED_PLAN|UNRESOLVED|UNAVAILABLE|\bSTALE\b/, /\bev_[0-9a-z]/, /\b(headline|subordinate)Px\b/, /\bundefined\b|\bnull\b|NaN/, /\bbest\b/i];
function bannedIn(text: string): string[] {
  const lower = text.toLowerCase();
  return [...BANNED_PHRASES.filter((b) => lower.includes(b)), ...RAW.filter((r) => r.test(text)).map(String)];
}
const W = { r: 255, g: 255, b: 255 };
const cap = (priceMetrics: SnippetMetrics | undefined, totalMetrics: SnippetMetrics | undefined): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision: `sha256:${'ab'.repeat(32)}`,
  capturedAt: NOW, language: 'en', title: 'Fictional checkout', controls: [],
  snippets: [
    { evidenceId: 'ev_head', role: 'heading', text: 'Annual membership', visibility: 'visible', order: 0 },
    { evidenceId: 'ev_total', role: 'total', text: 'Due today: $0.00', visibility: 'visible', order: 1, ...(totalMetrics ? { metrics: totalMetrics } : {}) },
    { evidenceId: 'ev_price', role: 'price', text: 'Try 7 days free, then $119.88 per year.', visibility: 'visible', order: 2, ...(priceMetrics ? { metrics: priceMetrics } : {}) },
    { evidenceId: 'ev_renew', role: 'terms', text: 'Your membership renews automatically each year.', visibility: 'visible', order: 3 },
  ],
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

async function render(c: CaptureResult, stale = false): Promise<HTMLElement> {
  const { offer } = await compileOffer(rulesClaims(c)!, c, { now: NOW, merchantKey: 'fictional-store', zone: 'UTC' });
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<Prominence capture={c} offer={offer as Offer} stale={stale} />));
  return host;
}
function open(el: HTMLElement): void {
  const d = el.querySelector('details')!;
  act(() => { d.open = true; d.dispatchEvent(new Event('toggle')); });
}

describe('Prominence card', () => {
  it('collapsed by default; nothing but the question is rendered until opened', async () => {
    const el = await render(cap({ fontPx: 11 }, { fontPx: 32 }));
    expect(el.querySelector('summary')?.textContent).toBe(PROMINENCE_SUMMARY);
    expect(el.textContent).toBe(PROMINENCE_SUMMARY);
  });

  it('opened: neutral per-component measurements, the quotes and the not-a-judgement note', async () => {
    const el = await render(cap(
      { fontPx: 11, color: { r: 153, g: 153, b: 153 }, background: W, box: { left: 0, top: 1540, width: 300, height: 14 }, inInitialViewport: false },
      { fontPx: 32, color: { r: 0, g: 0, b: 0 }, background: W, box: { left: 0, top: 100, width: 300, height: 40 }, inInitialViewport: true },
    ));
    open(el);
    const t = el.textContent ?? '';
    expect(el.querySelector('[data-testid="prominence-size"]')?.textContent).toBe('Size: the renewal terms were shown at 11 px, the headline price at 32 px (about one-third the size).');
    expect(t).toContain('Contrast of the page’s styled text and background colours (what is drawn on screen may differ): renewal terms 2.85:1 (not checked against what is drawn, for example because it was off the screen when read), headline price 21:1 (not checked against what is drawn, for example because it was off the screen when read).');
    expect(t).not.toMatch(/(^|[^’s] )contrast: /i); // never plain "contrast"
    expect(t).toContain('the renewal terms were 1,400 px below the headline price');
    expect(t).toContain('Renewal terms: outside the first screen of the page. Headline price: on the first screen of the page.');
    expect(t).toContain('Renewal terms: “Try 7 days free, then $119.88 per year.”'.replace(/[“”]/g, ''));
    expect(t).toContain('This is a measurement, not a judgement.');
    expect(bannedIn(t)).toEqual([]);
    expect(el.querySelector('[data-testid="prominence-components"]')?.textContent).not.toMatch(/score|unfair|deceptive|illegal|\bfair\b|lawful|compliant/i);
  });

  it('hit-tested colours say so, with the limit of the check', async () => {
    const el = await render(cap(
      { fontPx: 11, color: { r: 153, g: 153, b: 153 }, background: W, drawnBackdrop: 'clear' },
      { fontPx: 32, color: { r: 0, g: 0, b: 0 }, background: W, drawnBackdrop: 'not_checked' },
    ));
    open(el);
    const t = el.textContent ?? '';
    expect(t).toContain('renewal terms 2.85:1 (checked against what is drawn at its position), headline price 21:1 (not checked against what is drawn, for example because it was off the screen when read).');
    expect(t).toContain('shadows and click-through layers are not seen');
    expect(bannedIn(t)).toEqual([]);
  });

  it('missing metrics say "not measured", never 0', async () => {
    const el = await render(cap(undefined, { fontPx: 32 }));
    open(el);
    const t = el.textContent ?? '';
    expect(t).toContain('Size: not measured for the renewal terms (mixed sizes, scaled or zoomed text, or a size that could not be read).');
    expect(t).toContain('renewal terms not measured, headline price not measured');
    expect(t).toContain('Renewal terms: not measured. Headline price: not measured.');
    expect(t).not.toContain('0 px');
    expect(t).toContain('background drawn by other elements isn’t seen');
    expect(bannedIn(t)).toEqual([]);
  });

  it('stale capture is labelled', async () => {
    const el = await render(cap({ fontPx: 20 }, { fontPx: 20 }), true);
    open(el);
    expect(el.textContent).toContain('The page changed after these measurements');
    expect(el.textContent).toContain('about the same size');
  });

  it('sizeWords: fractions, percentages, larger', () => {
    expect(sizeWords(0.34)).toBe('about one-third the size');
    expect(sizeWords(0.5)).toBe('about half the size');
    expect(sizeWords(0.41)).toBe('about 41% of the size');
    expect(sizeWords(1)).toBe('about the same size');
    expect(sizeWords(2)).toBe('about 2.0 times the size');
  });

  it('same piece of text: says they were not compared separately', async () => {
    const c = CaptureResultSchema.parse({ ...cap(undefined, undefined), snippets: [
      { evidenceId: 'ev_one', role: 'total', text: 'Due today: $0.00. Try 7 days free, then $119.88 per year.', visibility: 'visible', order: 0 },
      { evidenceId: 'ev_tz', role: 'notice', text: 'Price includes all taxes and fees.', visibility: 'visible', order: 1 },
    ] });
    const el = await render(c);
    open(el);
    const t = el.textContent ?? '';
    expect(el.querySelector('[data-testid="prominence-unavailable"]')?.textContent)
      .toBe('The renewal price and the headline price were in the same piece of text, so they were not compared separately.');
    expect(bannedIn(t)).toEqual([]);
  });
});
