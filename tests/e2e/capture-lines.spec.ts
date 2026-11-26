/**
 * SP-1 line grouping (real Chromium, real TEST build content script, fictional fixture page): a flex/grid
 * row whose items compute to display:block is captured as ONE snippet "label: value", so a total line
 * ("Due today $4.00") keeps its label and amount together. Negative cases keep the per-item snippets.
 */
import { test, expect } from '@playwright/test';
import { CaptureResultSchema } from '@sd/domain';
import { launch, teardown, openFixture, capture, type Env, type CaptureResultLike } from '../fixtures/pages/_support/env.js';

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

const byText = (r: CaptureResultLike, t: string) => r.snippets.find((s) => s.text === t);

test('flex/grid rows of short items are one snippet; column, wrapped, long, linked, paragraph and label rows are not', async () => {
  const r = await capture(e, (await openFixture(e, 'line-rows.html')).tabId);
  expect(CaptureResultSchema.safeParse(r).success).toBe(true);
  // Merged rows, with the role decided from the whole line.
  expect(byText(r, 'Due today: $4.00')?.role).toBe('total');
  expect(byText(r, 'Basic: $4.00 today')?.role).toBe('price');
  expect(byText(r, 'Grid label: $2.50')?.role).toBe('price');
  for (const t of ['Due today', '$4.00', '$4.00 today', 'Grid label', '$2.50']) expect(byText(r, t), t).toBeUndefined();
  // Attribution: a row inside a one-control plan card carries that control's id.
  const [basic, plus] = r.controls;
  const ownerOf = (t: string) => r.snippets.filter((s) => s.text === t).map((s) => s.controlId);
  expect(ownerOf('Price: $4.00/month')).toEqual([basic?.controlId]);
  expect(ownerOf('Price: $8.00/month')).toEqual([plus?.controlId]);
  expect(byText(r, 'Due today: $4.00')?.controlId).toBeUndefined();
  // Not lines: stacked (column) flex, a row that wraps onto two lines, an item over 80 chars, a link item,
  // a paragraph item, and a <label> (labels keep their own rules).
  for (const t of ['Stacked label', '$7.00', 'Wrapped item one', 'Wrapped item two', 'Short label', 'Read the', 'Paragraph-like', 'never a line item', 'Gift wrap', '$3.00'])
    expect(byText(r, t)?.visibility, t).toBe('visible');
  // A suspicious item (contrast < 2:1) is never merged into a visible line: each item stays its own snippet.
  expect(byText(r, 'Shown fee')?.visibility).toBe('visible');
  expect(byText(r, '$1.00 hidden fee')?.visibility).toBe('suspicious');
  expect(r.snippets.some((s) => s.text.includes('Shown fee') && s.text.includes('$1.00'))).toBe(false);
});

test('line grouping is deterministic: the same page gives the same snippets, ids and revision', async () => {
  const a = await capture(e, (await openFixture(e, 'line-rows.html')).tabId);
  const b = await capture(e, (await openFixture(e, 'line-rows.html')).tabId);
  expect(b.revision).toBe(a.revision);
  expect(b.snippets).toEqual(a.snippets);
});
