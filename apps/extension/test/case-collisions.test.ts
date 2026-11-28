/** Windows/macOS build guard: no two tracked paths or modules may differ only by letter case. */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped .mjs helper
import { caseCollisions } from '../../../scripts/check-case-collisions.mjs';

describe('case-insensitive filesystem guard', () => {
  it('flags a module pair that differs only by case, and paths equal ignoring case', () => {
    expect(caseCollisions(['a/Invoice.tsx', 'a/invoice.ts'])).toEqual([['a/Invoice.tsx', 'a/invoice.ts']]);
    expect(caseCollisions(['a/X.css', 'a/x.css'])).toEqual([['a/X.css', 'a/x.css']]);
  });
  it('allows the same base with different file types or the same case', () => {
    expect(caseCollisions(['a/page.html', 'a/page.ts', 'a/style.css', 'a/x.ts', 'a/x.test.ts'])).toEqual([]);
  });
  it('the repository has none', () => {
    const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
    expect(caseCollisions(files)).toEqual([]);
  });
});
