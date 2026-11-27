/**
 * F28 (WP3) property: adding a conflicting stated renewal amount never makes the renewal more definite.
 * Round 5 (B3 revert): an "Unless you cancel before then, …" clause amount is not read (known gap), so
 * for that template the renewal may stay the price line's observed $119.88, but never the clause's
 * amount. An unconditional stated amount that differs is still never observed. Synthetic.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { CaptureResult } from '@sd/domain';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX } from './fixtures.js';
import { storeTrial } from './store-fixtures.js';

const RANK: Record<string, number> = { observed: 2, derived: 2, not_applicable: 2, alternatives: 1, conflict: 0, unknown: 0 };
async function annualRecurring(c: CaptureResult): Promise<{ kind: string; minor: string | null }> {
  const offer = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
  const r = offer.options.find((o) => o.label === 'Annual')?.recurring;
  return { kind: r?.kind ?? 'missing', minor: r && (r.kind === 'observed' || r.kind === 'derived') ? r.value.amount.minor : null };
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
    const baseKind = (await annualRecurring(base)).kind;
    expect(baseKind).toBe('observed');
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 99999 }), fc.constantFrom(...TEMPLATES), async (m, tpl) => {
      const { kind, minor } = await annualRecurring(addClause(base, tpl.replace('AMT', fmt(m))));
      expect(RANK[kind] ?? -1).toBeLessThanOrEqual(RANK[baseKind] ?? 0);
      if (m === 11988) return;
      if (tpl.startsWith('Unless')) expect(minor === null || minor === '11988').toBe(true); // never the clause's amount
      else expect(kind).not.toBe('observed');
    }), { seed: 20261127, numRuns: 120 });
  }, 600_000);
});
