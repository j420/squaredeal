/**
 * ADR-0010 v3.1 pure helpers: generated `content` text (pseudo-elements) and the legacy clip rect.
 * Synthetic values only; no page.
 */
import { describe, expect, it } from 'vitest';
import { countsAsHiddenText } from '@sd/domain';
import { clipRectOf, pseudoContentText } from '../src/content/coverage-pure.js';

describe('pseudoContentText', () => {
  const attrs: Record<string, string> = { 'data-note': 'for the first year only.' };
  const of = (c: string) => pseudoContentText(c, (n) => attrs[n] ?? null);
  it('strings, attr() and counters render text; none/normal/url/quotes render none', () => {
    expect(of('"for the first year only."')).toBe('for the first year only.');
    expect(of("'a' \"b\"")).toBe('a b');
    expect(of('attr(data-note)')).toBe('for the first year only.');
    expect(of('counter(item) ". "')).toBe('1 .');
    expect(of('none')).toBe('');
    expect(of('normal')).toBe('');
    expect(of('url("/x.png")')).toBe('');
    expect(of('url("/x.png") "Note"')).toBe('Note');
    expect(of('linear-gradient(rgb(0, 0, 0), rgb(1, 1, 1))')).toBe('');
    expect(of('open-quote')).toBe('');
  });
  it('what counts: words and digits (a counter renders one); icon glyphs and the allowlisted "(selected)" do not', () => {
    expect(countsAsHiddenText(of('"for the first year only."'))).toBe(true);
    expect(countsAsHiddenText(of('counter(item) ". "'))).toBe(true);
    expect(countsAsHiddenText(of('"→"'))).toBe(false);
    expect(countsAsHiddenText(of('""'))).toBe(false); // icon font private-use glyph
    expect(countsAsHiddenText(of('" (selected)"'))).toBe(false);
    expect(countsAsHiddenText(of('" (selected) monthly"'))).toBe(true);
  });
});

describe('pseudoContentText: open-quote / close-quote resolve through the computed quotes (v3.2)', () => {
  it('quote strings render; typographic quotes carry no word; auto/none add nothing', () => {
    expect(pseudoContentText('open-quote', () => null, '"for the first year only." ""')).toBe('for the first year only.');
    expect(countsAsHiddenText(pseudoContentText('close-quote', () => null, '"«" "for the first year only."'))).toBe(true);
    expect(countsAsHiddenText(pseudoContentText('open-quote', () => null, '"\u201C" "\u201D"'))).toBe(false);
    expect(pseudoContentText('open-quote', () => null, 'auto')).toBe('');
    expect(pseudoContentText('no-open-quote', () => null, '"for the first year only." ""')).toBe('');
    expect(pseudoContentText('"x"', () => null, '"for the first year only." ""')).toBe('x'); // no quote keyword → quotes unused
  });
});

describe('clipRectOf (legacy clip on absolutely positioned boxes)', () => {
  const box = { left: 10, top: 20, width: 300, height: 30 };
  it('px offsets from the border box; auto is the box edge', () => {
    expect(clipRectOf('rect(1px, 1px, 1px, 1px)', box)).toEqual({ left: 11, top: 21, right: 11, bottom: 21 });
    expect(clipRectOf('rect(0px, 1px, 1px, 0px)', box)).toEqual({ left: 10, top: 20, right: 11, bottom: 21 });
    expect(clipRectOf('rect(auto, auto, auto, auto)', box)).toEqual({ left: 10, top: 20, right: 310, bottom: 50 });
    expect(clipRectOf('rect(0px 600px 60px 0px)', box)).toEqual({ left: 10, top: 20, right: 610, bottom: 80 });
  });
  it('anything that is not a px rect fails closed (null → suspicious)', () => {
    for (const bad of ['rect(1em, 1em, 1em, 1em)', 'rect(1px, 1px, 1px)', 'inset(1px)', 'rect(1%, 1px, 1px, 1px)', 'garbage']) expect(clipRectOf(bad, box), bad).toBeNull();
  });
});
