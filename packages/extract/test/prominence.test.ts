/**
 * F41 measured-only prominence comparison (packages/extract/src/prominence.ts). Pure. Synthetic,
 * fictional snippets; expected values live here only. WCAG reference values: black on white 21:1,
 * white on white 1:1, #777777 on white ≈ 4.48:1, #999999 on white ≈ 2.85:1, #767676 on white ≈ 4.54:1.
 */
import { describe, expect, it } from 'vitest';
import { SnippetSchema, type Snippet, type SnippetMetrics } from '@sd/domain';
import { compareProminence, compileOffer, prominencePair, relativeLuminance, rulesClaims, trunc2, wcagContrast } from '../src/index.js';
import { CTX, honestTrial, missingRenewalPrice } from './fixtures.js';

const WHITE = { r: 255, g: 255, b: 255 }, BLACK = { r: 0, g: 0, b: 0 };
const grey = (v: number) => ({ r: v, g: v, b: v });
const sn = (id: string, text: string, metrics?: SnippetMetrics, visibility: Snippet['visibility'] = 'visible'): Snippet =>
  SnippetSchema.parse({ evidenceId: `ev_${id}`, role: 'price', text, visibility, order: 0, ...(metrics ? { metrics } : {}) });
const head = sn('head', 'Due today: $0.00', { fontPx: 32, color: BLACK, background: WHITE, opacity: 1, box: { left: 0, top: 100, width: 300, height: 40 }, inInitialViewport: true });
const fine = sn('fine', 'Then $119.88 per year.', { fontPx: 11, color: grey(153), background: WHITE, opacity: 1, box: { left: 0, top: 1540, width: 300, height: 14 }, inInitialViewport: false });

describe('WCAG contrast maths', () => {
  it.each([
    [BLACK, WHITE, 21], [WHITE, BLACK, 21], [WHITE, WHITE, 1], [grey(119), WHITE, 4.48], [grey(153), WHITE, 2.85], [grey(118), WHITE, 4.54],
    [{ r: 255, g: 0, b: 0 }, WHITE, 4], [{ r: 0, g: 0, b: 255 }, WHITE, 8.59],
  ])('%o on %o ≈ %d:1', (a, b, want) => {
    expect(Math.round(wcagContrast(a, b) * 100) / 100).toBe(want);
  });
  it('relative luminance endpoints and sRGB linear segment', () => {
    expect(relativeLuminance(BLACK)).toBe(0);
    expect(relativeLuminance(WHITE)).toBeCloseTo(1, 12);
    expect(relativeLuminance(grey(10))).toBeCloseTo((10 / 255) / 12.92, 12); // below the 0.04045 knee
  });
});

describe('compareProminence', () => {
  it('reports each component for buried renewal text: size ratio, contrast, distance, first screen', () => {
    const r = compareProminence([head, fine], 'ev_head', 'ev_fine');
    expect(r).toEqual({
      ok: true,
      headline: { evidenceId: 'ev_head', quote: 'Due today: $0.00', visibility: 'visible', fontPx: 32, fontWeight: null, fontFamily: null, contrast: 21, opacity: 1, inInitialViewport: 'yes' },
      subordinate: { evidenceId: 'ev_fine', quote: 'Then $119.88 per year.', visibility: 'visible', fontPx: 11, fontWeight: null, fontFamily: null, contrast: 2.84, opacity: 1, inInitialViewport: 'no' }, // 2.846… truncated
      size: { kind: 'known', headlinePx: 32, subordinatePx: 11, ratio: 0.34 },
      weight: { kind: 'unknown', missing: ['headline', 'subordinate'] },
      family: { kind: 'unknown', missing: ['headline', 'subordinate'] },
      distance: { kind: 'known', px: 1400, direction: 'below' },
    });
  });

  it('equal prominence (honest control): ratio 1, same contrast, adjacent', () => {
    const a = sn('a', 'Due today: $0.00', { fontPx: 24, color: BLACK, background: WHITE, box: { left: 0, top: 100, width: 300, height: 30 }, inInitialViewport: true });
    const b = sn('b', 'Then $119.88 per year.', { fontPx: 24, color: BLACK, background: WHITE, box: { left: 0, top: 140, width: 300, height: 30 }, inInitialViewport: true });
    const r = compareProminence([a, b], 'ev_a', 'ev_b');
    expect(r.ok && r.size).toEqual({ kind: 'known', headlinePx: 24, subordinatePx: 24, ratio: 1 });
    expect(r.ok && [r.headline.contrast, r.subordinate.contrast]).toEqual([21, 21]);
    expect(r.ok && r.distance).toEqual({ kind: 'known', px: 10, direction: 'below' });
  });

  it('declared font weight and family are their own components and never change the size ratio', () => {
    const a = sn('a', 'Due today: $0.00', { fontPx: 20, fontWeight: 700, fontFamily: '"Fictional Sans", sans-serif' });
    const b = sn('b', 'Then $119.88 per year.', { fontPx: 20, fontWeight: 300, fontFamily: '"Fictional Sans", sans-serif' });
    const r = compareProminence([a, b], 'ev_a', 'ev_b');
    expect(r.ok && r.size).toEqual({ kind: 'known', headlinePx: 20, subordinatePx: 20, ratio: 1 }); // weight never folded in
    expect(r.ok && r.weight).toEqual({ kind: 'known', headline: 700, subordinate: 300 });
    expect(r.ok && r.family).toEqual({ kind: 'known', same: true, headline: '"Fictional Sans", sans-serif', subordinate: '"Fictional Sans", sans-serif' });
    const c = sn('c', 'Then $119.88 per year.', { fontPx: 20, fontFamily: 'Georgia, serif' });
    const r2 = compareProminence([a, c], 'ev_a', 'ev_c');
    expect(r2.ok && r2.weight).toEqual({ kind: 'unknown', missing: ['subordinate'] });
    expect(r2.ok && r2.family).toMatchObject({ kind: 'known', same: false });
    expect(JSON.stringify(r2)).not.toMatch(/score|grade|verdict|bold(er)?|lighter/i);
  });

  it('above and overlapping positions', () => {
    const up = sn('up', 'x', { box: { left: 0, top: 0, width: 10, height: 20 } });
    const over = sn('ov', 'y', { box: { left: 0, top: 110, width: 10, height: 10 } });
    expect(compareProminence([head, up], 'ev_head', 'ev_up')).toMatchObject({ distance: { kind: 'known', px: 80, direction: 'above' } });
    expect(compareProminence([head, over], 'ev_head', 'ev_ov')).toMatchObject({ distance: { kind: 'known', px: 0, direction: 'overlapping' } });
  });

  it('every missing metric is an explicit unknown, never 0 or a default', () => {
    const bare = sn('bare', 'Then $119.88 per year.');
    const r = compareProminence([head, bare], 'ev_head', 'ev_bare');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.size).toEqual({ kind: 'unknown', missing: ['subordinate'] });
    expect(r.distance).toEqual({ kind: 'unknown', missing: ['subordinate'] });
    expect(r.subordinate).toMatchObject({ fontPx: null, contrast: null, opacity: null, inInitialViewport: 'unknown' });
    const both = compareProminence([sn('p', 'a'), sn('q', 'b')], 'ev_p', 'ev_q');
    expect(both).toMatchObject({ size: { kind: 'unknown', missing: ['headline', 'subordinate'] }, distance: { kind: 'unknown', missing: ['headline', 'subordinate'] } });
    // Colour without a background (image behind the text): contrast unknown.
    const noBg = sn('nb', 'c', { fontPx: 12, color: BLACK });
    expect(compareProminence([head, noBg], 'ev_head', 'ev_nb')).toMatchObject({ subordinate: { contrast: null, fontPx: 12 } });
  });

  it('carries the capture visibility verdict through', () => {
    const sus = sn('sus', 'Then $119.88 per year.', { fontPx: 11 }, 'suspicious');
    expect(compareProminence([head, sus], 'ev_head', 'ev_sus')).toMatchObject({ subordinate: { visibility: 'suspicious' } });
  });

  it('refuses missing or identical evidence', () => {
    expect(compareProminence([head], 'ev_head', 'ev_nope')).toEqual({ ok: false, reason: 'missing_evidence' });
    expect(compareProminence([head], 'ev_head', 'ev_head')).toEqual({ ok: false, reason: 'same_evidence' });
  });

  it('has NO single score, grade or verdict anywhere in the result', () => {
    const keys: string[] = [];
    const walk = (v: unknown): void => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.push(k); walk(x); } };
    walk(compareProminence([head, fine], 'ev_head', 'ev_fine'));
    expect(keys.filter((k) => /score|grade|fair|verdict|rating|pass|fail|compliant|legal/i.test(k))).toEqual([]);
  });

  it('is deterministic and does not mutate its input', () => {
    const input = [head, fine];
    const before = JSON.stringify(input);
    expect(compareProminence(input, 'ev_head', 'ev_fine')).toEqual(compareProminence(input, 'ev_head', 'ev_fine'));
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe('prominencePair (from a compiled offer)', () => {
  it('honest trial: headline = amount due today, subordinate = renewal price evidence', async () => {
    const c = honestTrial();
    const { offer } = await compileOffer(rulesClaims(c)!, c, CTX);
    expect(prominencePair(offer)).toEqual({ ok: true, headlineId: 'ev_total', subordinateId: 'ev_price' });
  });
  it('no renewal price evidenced → no pair (nothing is compared)', async () => {
    const c = missingRenewalPrice();
    const { offer } = await compileOffer(rulesClaims(c)!, c, CTX);
    const p = prominencePair(offer);
    expect(p.ok).toBe(false);
  });


  it('contrast is TRUNCATED to 2 dp: (0,123,200) on white is 4.4995…, shown as 4.49, never as the 4.5:1 reference', () => {
    const c = { r: 0, g: 123, b: 200 };
    const raw = wcagContrast(c, WHITE);
    expect(raw).toBeGreaterThan(4.499);
    expect(raw).toBeLessThan(4.5);
    expect(trunc2(raw)).toBe(4.49);
    const a = sn('a', 'x', { color: c, background: WHITE });
    expect(compareProminence([head, a], 'ev_head', 'ev_a')).toMatchObject({ subordinate: { contrast: 4.49 }, headline: { contrast: 21 } });
    expect([trunc2(21), trunc2(1), trunc2(12.6302)]).toEqual([21, 1, 12.63]);
  });

  it('truncation has no epsilon: the reviewer\'s boundary pairs stay strictly below the 4.5 and 3 references', () => {
    const h = (x: string) => ({ r: Number.parseInt(x.slice(1, 3), 16), g: Number.parseInt(x.slice(3, 5), 16), b: Number.parseInt(x.slice(5, 7), 16) });
    for (const [a, b, ref] of [['#9ed9dc', '#294dc7', 4.5], ['#b58e88', '#524c09', 3], ['#01a4e9', '#621819', 4.5]] as const) {
      const raw = wcagContrast(h(a), h(b));
      if (raw < ref) expect(trunc2(raw), `${a} on ${b} = ${raw}`).toBeLessThan(ref);
      expect(trunc2(raw)).toBeLessThanOrEqual(raw);
    }
    expect(wcagContrast(h('#9ed9dc'), h('#294dc7'))).toBeLessThan(4.5);
    expect(wcagContrast(h('#b58e88'), h('#524c09'))).toBeLessThan(3);
    expect(trunc2(4.5 - 1e-12)).toBe(4.49);
    expect(trunc2(3 - 1e-12)).toBe(2.99);
  });
});
