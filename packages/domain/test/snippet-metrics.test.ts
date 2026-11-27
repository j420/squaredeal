/** F41 Snippet.metrics contract: optional, strict, bounded; absence (not 0) means "not measured". */
import { describe, expect, it } from 'vitest';
import { CaptureResultSchema, MAX_METRIC_COORD_PX, MAX_METRIC_FONT_PX, SnippetMetricsSchema, SnippetSchema } from '../src/index.js';

const BASE = { evidenceId: 'ev_0123456789abcdef0123', role: 'terms', text: 'Then $119.88 per year.', visibility: 'visible', order: 3 } as const;
const FULL = {
  fontPx: 11, color: { r: 153, g: 153, b: 153 }, background: { r: 255, g: 255, b: 255 }, opacity: 1,
  box: { left: 0, top: 1540, width: 300, height: 14 }, inInitialViewport: false,
} as const;

describe('SnippetMetricsSchema', () => {
  it('a snippet without metrics is still valid (pre-F41 captures)', () => {
    expect(SnippetSchema.parse(BASE)).toEqual(BASE);
  });
  it('accepts full metrics, and any subset including empty', () => {
    expect(SnippetSchema.parse({ ...BASE, metrics: FULL }).metrics).toEqual(FULL);
    expect(SnippetMetricsSchema.parse({})).toEqual({});
    expect(SnippetMetricsSchema.parse({ fontPx: 32 })).toEqual({ fontPx: 32 });
    expect(SnippetMetricsSchema.parse({ fontWeight: 700, fontFamily: '"Fictional Sans", sans-serif' })).toEqual({ fontWeight: 700, fontFamily: '"Fictional Sans", sans-serif' });
  });
  it.each([
    ['extra key (score)', { ...FULL, score: 3 }],
    ['extra key (url)', { ...FULL, url: 'https://x.test/' }],
    ['font 0 (unknown must be absent, not 0)', { fontPx: 0 }],
    ['negative font', { fontPx: -1 }],
    ['font too large', { fontPx: MAX_METRIC_FONT_PX + 1 }],
    ['font NaN', { fontPx: Number.NaN }],
    ['font Infinity', { fontPx: Number.POSITIVE_INFINITY }],
    ['colour channel > 255', { color: { r: 256, g: 0, b: 0 } }],
    ['colour channel fractional', { color: { r: 1.5, g: 0, b: 0 } }],
    ['colour with alpha', { color: { r: 0, g: 0, b: 0, a: 1 } }],
    ['colour as CSS string', { color: 'rgb(0,0,0)' }],
    ['opacity > 1', { opacity: 1.2 }],
    ['opacity < 0', { opacity: -0.1 }],
    ['box width 0', { box: { left: 0, top: 0, width: 0, height: 10 } }],
    ['box fractional', { box: { left: 0.5, top: 0, width: 10, height: 10 } }],
    ['box beyond bound', { box: { left: 0, top: MAX_METRIC_COORD_PX + 1, width: 10, height: 10 } }],
    ['box extra key', { box: { left: 0, top: 0, width: 10, height: 10, selector: '#x' } }],
    ['viewport not boolean', { inInitialViewport: 'yes' }],
    ['weight 0 (unknown must be absent)', { fontWeight: 0 }],
    ['weight > 1000', { fontWeight: 1001 }],
    ['weight fractional', { fontWeight: 450.5 }],
    ['weight keyword', { fontWeight: 'bold' }],
    ['family empty', { fontFamily: '' }],
    ['family too long', { fontFamily: 'F'.repeat(201) }],
    ['family with control character', { fontFamily: 'Arial\u0000' }],
    ['family non-ASCII', { fontFamily: 'Ünïcode' }],
  ])('rejects %s', (_n, m) => {
    expect(SnippetSchema.safeParse({ ...BASE, metrics: m }).success).toBe(false);
  });
  it('a capture result carries metrics through validation', () => {
    const r = CaptureResultSchema.parse({
      type: 'sd.captureResult', requestId: 'req_abcdef12', sanitizedUrl: 'https://store.example.test/checkout', revision: `sha256:${'a'.repeat(64)}`,
      capturedAt: '2026-11-26T00:00:00Z', language: 'en', title: 'Fictional', snippets: [{ ...BASE, metrics: FULL }], controls: [],
      coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
    });
    expect(r.snippets[0]?.metrics).toEqual(FULL);
  });
});
