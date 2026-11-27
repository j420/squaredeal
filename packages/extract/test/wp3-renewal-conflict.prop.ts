/** F28 (WP3) property: adding a conflicting stated renewal amount never makes the renewal more definite. Synthetic. */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { CaptureResult } from '@sd/domain';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX } from './fixtures.js';
import { storeTrial } from './store-fixtures.js';

const RANK: Record<string, number> = { observed: 2, derived: 2, not_applicable: 2, alternatives: 1, conflict: 0, unknown: 0 };
async function annualRecurringKind(c: CaptureResult): Promise<string> {
  const offer = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
  return offer.options.find((o) => o.label === 'Annual')?.recurring.kind ?? 'missing';
}
const addClause = (c: CaptureResult, text: string): CaptureResult => ({
  ...c, snippets: [...c.snippets, { evidenceId: 'ev_extra_clause', role: 'terms', text, visibility: 'visible', order: 999 }],
});
const fmt = (m: number): string => `$${Math.floor(m / 100)}.${String(m % 100).padStart(2, '0')}`;
const TEMPLATES = [
  'Unless you cancel before then, your Annual plan renews automatically: you will be charged AMT every year.',
  'Your Annual plan renews automatically at AMT per year.',
];

describe('F28 conflicting renewal amounts', () => {
  it('an extra clause with a different amount → renewal not observed; never more definite than before', async () => {
    const base = storeTrial();
    const baseKind = await annualRecurringKind(base);
    expect(baseKind).toBe('observed');
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 99999 }), fc.constantFrom(...TEMPLATES), async (m, tpl) => {
      const kind = await annualRecurringKind(addClause(base, tpl.replace('AMT', fmt(m))));
      expect(RANK[kind] ?? -1).toBeLessThanOrEqual(RANK[baseKind] ?? 0);
      if (m !== 11988) expect(kind).not.toBe('observed');
    }), { seed: 20261127, numRuns: 120 });
  }, 600_000);
});
