// @vitest-environment jsdom
/**
 * F41 measured-only Prominence panel card. REAL: @sd/extract rules → compileOffer → prominence.
 * Synthetic fictional captures with hand-set metrics (jsdom has no layout); expected copy lives here.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult, type LocalCapability, type Offer, type SnippetMetrics } from '@sd/domain';
import { compileOffer, rulesClaims } from '@sd/extract';
import { CONTRAST_LABEL, FAMILY_LEAD, PICTURE_NOT_BUILT, PICTURE_UNAVAILABLE, PROMINENCE_SUMMARY, Prominence, WEIGHT_LEAD, sizeSentence, sizeWords, weightWords } from '../src/panel/Prominence.js';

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

async function render(c: CaptureResult, stale = false, pictureCapability?: () => Promise<LocalCapability>): Promise<HTMLElement> {
  const { offer } = await compileOffer(rulesClaims(c)!, c, { now: NOW, merchantKey: 'fictional-store', zone: 'UTC' });
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<Prominence capture={c} offer={offer as Offer} stale={stale} pictureCapability={pictureCapability} />));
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
    expect(el.querySelector('[data-testid="prominence-size"]')?.textContent).toBe('Text size the page’s styles set: the renewal terms are about one-third the size of the headline price. Technical detail: CSS font size 11 px for the renewal terms, 32 px for the headline price.');
    // Plain lead first; the CSS/px/WCAG terms only in the short technical notes.
    expect(el.querySelector('[data-testid="prominence-size"]')?.textContent?.startsWith('Text size the page’s styles set: ')).toBe(true);
    expect(t).toContain('a widely used accessibility guideline asks for at least 4.5:1 for normal-size text (WCAG 2, level AA).');
    expect(t).toContain('Technical note: sizes are CSS font sizes and distances are CSS pixels (px)');
    expect(t).toContain(`${CONTRAST_LABEL}: renewal terms 2.84:1, headline price 21:1.`); // #999 on white = 2.846…, truncated
    // Every contrast figure carries the declared-style label; no "checked against what is drawn" claim anywhere.
    expect(t.split(/\d:1/).length - 1).toBe(2 + 1); // two figures + the WCAG reference
    expect(t).not.toMatch(/checked against what is drawn|hit-test/i);
    expect(t).toContain('the renewal terms were 1,400 px below the headline price');
    expect(t).toContain('Renewal terms: outside the first screen of the page. Headline price: on the first screen of the page.');
    expect(t).toContain('Renewal terms: “Try 7 days free, then $119.88 per year.”'.replace(/[“”]/g, ''));
    expect(t).toContain('This is a measurement, not a judgement.');
    expect(bannedIn(t)).toEqual([]);
    expect(el.querySelector('[data-testid="prominence-components"]')?.textContent).not.toMatch(/score|unfair|deceptive|illegal|\bfair\b|lawful|compliant/i);
  });

  it('missing metrics say "not measured", never 0', async () => {
    const el = await render(cap(undefined, { fontPx: 32 }));
    open(el);
    const t = el.textContent ?? '';
    expect(t).toContain('Text size the page’s styles set: not measured for the renewal terms (mixed sizes, scaled or zoomed text, adjusted web fonts, or a size that could not be read).');
    expect(t).toContain('renewal terms not measured, headline price not measured');
    expect(t).toContain('Renewal terms: not measured. Headline price: not measured.');
    expect(t).not.toContain('0 px');
    expect(t).toContain('Not measured means the page’s styles alone could not say which colours are drawn there');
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
    expect(sizeSentence(1)).toBe('the renewal terms are about the same size as the headline price');
    expect(sizeSentence(0.34)).toBe('the renewal terms are about one-third the size of the headline price');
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

  it('opacity below 1 is reported in declared-style words, never as what is drawn', async () => {
    const el = await render(cap({ fontPx: 11, opacity: 0.4 }, { fontPx: 32, opacity: 1 }));
    open(el);
    const t = el.textContent ?? '';
    expect(t).toContain('The page’s styles set the renewal terms to 40% opacity (not included in the contrast figure).');
    expect(t).not.toContain('headline price to');
    expect(t).not.toMatch(/drawn at/i);
    expect(bannedIn(t)).toEqual([]);
  });
});

describe('F41 declared font weight and family rows', () => {
  it('reports both weights and the family list as their own rows; the size row is unchanged by weight', async () => {
    const el = await render(cap(
      { fontPx: 20, fontWeight: 300, fontFamily: '"Fictional Sans", sans-serif' },
      { fontPx: 20, fontWeight: 700, fontFamily: '"Fictional Sans", sans-serif' },
    ));
    open(el);
    expect(el.querySelector('[data-testid="prominence-size"]')?.textContent).toBe('Text size the page’s styles set: the renewal terms are about the same size as the headline price. Technical detail: CSS font size 20 px for the renewal terms, 20 px for the headline price.');
    expect(el.querySelector('[data-testid="prominence-weight"]')?.textContent).toBe(`${WEIGHT_LEAD}: renewal terms 300 (light), headline price 700 (bold). It is not part of the size figure above; what is drawn may differ (not checked).`);
    expect(el.querySelector('[data-testid="prominence-family"]')?.textContent).toBe(`${FAMILY_LEAD}: the same list for both, "Fictional Sans", sans-serif. Which of these fonts this device actually drew was not checked; fonts of the same CSS size can look larger or smaller.`);
    expect(bannedIn(el.textContent ?? '')).toEqual([]);
  });

  it('different family lists are both quoted; a missing weight says "not measured", never 0 or 400', async () => {
    const el = await render(cap({ fontPx: 20, fontFamily: 'Georgia, serif' }, { fontPx: 20, fontWeight: 400, fontFamily: 'Arial, sans-serif' }));
    open(el);
    const w = el.querySelector('[data-testid="prominence-weight"]')?.textContent ?? '';
    expect(w).toContain(`${WEIGHT_LEAD}: not measured for the renewal terms (`);
    expect(w).not.toMatch(/\b400\b|\b0\b/);
    expect(el.querySelector('[data-testid="prominence-family"]')?.textContent).toContain('renewal terms Georgia, serif, headline price Arial, sans-serif.'); // each list inside its own <q>
  });

  it('weightWords: CSS keyword names for the standard weights, the number alone otherwise', () => {
    expect(weightWords(400)).toBe('400 (normal)');
    expect(weightWords(700)).toBe('700 (bold)');
    expect(weightWords(450)).toBe('450');
  });
});

describe('F41 picture check availability (CI fake probe; the N6 verdict is NOT built)', () => {
  const measured = { fontPx: 11, fontWeight: 300, color: { r: 153, g: 153, b: 153 }, background: W } as const;
  const headline = { fontPx: 32, fontWeight: 700, color: { r: 0, g: 0, b: 0 }, background: W } as const;
  async function openWith(probe: (() => Promise<LocalCapability>) | undefined): Promise<{ rows: string; picture: string; calls: number }> {
    let calls = 0;
    const counted = probe ? () => { calls++; return probe(); } : undefined;
    const el = await render(cap(measured, headline), false, counted);
    expect(calls).toBe(0); // nothing probed until the user opens the card
    open(el);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const out = { rows: el.querySelector('[data-testid="prominence-components"]')?.outerHTML ?? '', picture: el.querySelector('[data-testid="prominence-picture"]')?.textContent ?? '', calls };
    act(() => root?.unmount()); host?.remove(); root = null; host = null;
    return out;
  }

  it('unavailable / api_missing / error / rejected / no probe → "unavailable on this device"; measured rows byte-identical', async () => {
    const states: ((() => Promise<LocalCapability>) | undefined)[] = [
      async () => ({ state: 'unavailable' }), async () => ({ state: 'api_missing' }), async () => ({ state: 'error', message: 'NotSupportedError' }),
      () => Promise.reject(new Error('boom')), undefined,
    ];
    const results: { rows: string; picture: string; calls: number }[] = [];
    for (const p of states) results.push(await openWith(p));
    for (const r of results) {
      expect(r.picture).toBe(`${PICTURE_UNAVAILABLE}. Only the measurements above are shown.`);
      expect(r.rows).toBe(results[0]!.rows);
      expect(r.rows).toContain('prominence-weight');
    }
    expect(results.slice(0, 4).every((r) => r.calls === 1)).toBe(true);
  });

  it('downloadable / downloading → "not part of this version" (never "unavailable on this device", which would be untrue); rows identical', async () => {
    const u = await openWith(async () => ({ state: 'unavailable' }));
    for (const st of ['downloadable', 'downloading'] as const) {
      const r = await openWith(async () => ({ state: st }));
      expect(r.picture).toBe(`${PICTURE_NOT_BUILT}. Only the measurements above are shown.`);
      expect(r.picture).not.toContain(PICTURE_UNAVAILABLE);
      expect(r.rows).toBe(u.rows);
      expect(r.calls).toBe(1);
    }
  });

  it('available → says the picture check is not part of this version (never a verdict); rows identical to unavailable', async () => {
    const a = await openWith(async () => ({ state: 'available' }));
    const u = await openWith(async () => ({ state: 'unavailable' }));
    expect(a.picture).toBe(`${PICTURE_NOT_BUILT}. Only the measurements above are shown.`);
    expect(a.rows).toBe(u.rows);
    expect(a.picture).not.toMatch(/prominent|visible|hard to see|clear/i);
  });
});
