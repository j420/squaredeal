/**
 * ADR-0010 single neighbour rule (content/hidden-runs.ts): pure, structure-free. Synthetic text only.
 */
import { describe, expect, it } from 'vitest';
import { isTransparentRun, visibleRunsNextToHidden, type SeqRun } from '../src/content/hidden-runs.js';

const v = (text: string): SeqRun => ({ vis: 'visible', text });
const h = (text: string): SeqRun => ({ vis: 'suspicious', text });
const flagged = (seq: SeqRun[]) => [...visibleRunsNextToHidden(seq)].sort((a, b) => a - b);

describe('visibleRunsNextToHidden', () => {
  it('flags the visible runs on both sides of a hidden letter-bearing run', () => {
    expect(flagged([v('Try 7 days free.'), v('Brightline Plus '), h('for the first year only:'), v('then $119.88 per year'), v('Due today: $0.00')])).toEqual([1, 3]);
  });
  it('letter-free runs are transparent, visible or hidden: digits, symbols and footnote marks', () => {
    for (const t of ['.', '*', '¹', '†', '²³', '7', '$119.88', '— ·', ' ']) expect(isTransparentRun(t), t).toBe(true);
    for (const t of ['a', 'é', '日', 'for the first year only']) expect(isTransparentRun(t), t).toBe(false);
    expect(flagged([v('then $119.88 per year'), v('¹'), h('for the first year only.'), v('†'), v('Due today: $0.00')])).toEqual([0, 4]);
    // A hidden run without a letter changes nothing.
    expect(flagged([v('then $119.88 per year'), h('★ ¹ 7'), v('Due today: $0.00')])).toEqual([]);
  });
  it('only the NEAREST letter-bearing neighbour counts; hidden runs in a row flag only the outer visible runs', () => {
    expect(flagged([v('A one'), v('B two'), h('hidden one'), h('hidden two'), v('C three'), v('D four')])).toEqual([1, 4]);
  });
  it('no hidden run → nothing flagged; edges of the page are not hidden', () => {
    expect(flagged([v('A'), v('B'), v('C')])).toEqual([]);
    expect(flagged([h('hidden'), v('first')])).toEqual([0 + 1]);
    expect(flagged([v('last'), h('hidden')])).toEqual([0]);
    expect(flagged([])).toEqual([]);
  });
  it('monotone: hiding one more letter-bearing run never removes a flag from a run that stays visible', () => {
    const base = [v('a1'), v('b2'), h('c3'), v('d4'), v('e5'), v('f6'), v('g7')];
    const before = visibleRunsNextToHidden(base);
    for (let k = 0; k < base.length; k++) {
      if (base[k]!.vis !== 'visible') continue;
      const after = visibleRunsNextToHidden(base.map((r, i) => (i === k ? h(r.text) : r)));
      for (const i of before) if (i !== k) expect(after.has(i), `hide ${k}: lost ${i}`).toBe(true);
    }
  });
});
