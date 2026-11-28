/** F10 property (WP3): an unknown minimum-term trigger never yields a number. Synthetic wording grammar. */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, NOW } from './fixtures.js';
import { storeMinTerm } from './wp3-fixtures.js';

const TIED = ['If you cancel before the minimum term ends', 'If you cancel during the minimum term', 'When you cancel within your minimum term'];
const UNTIED = ['If you cancel early', 'If you cancel in the first year', 'If you leave', 'On cancellation'];
const HEDGES = ['', '', 'may ', 'could '];
const termArb = fc.oneof(
  fc.constant<string | null>(null),
  fc.integer({ min: 1, max: 24 }).map((n) => `The Monthly plan has a ${n}-month minimum term.`),
  fc.integer({ min: 1, max: 24 }).map((n) => `Minimum term: ${n} months.`),
  fc.constant('There is no minimum term.'),
);
const feeArb = fc.record({ tied: fc.boolean(), i: fc.nat(3), hedge: fc.constantFrom(...HEDGES), pct: fc.integer({ min: 1, max: 100 }) })
  .map(({ tied, i, hedge, pct }) => `${(tied ? TIED : UNTIED)[i % (tied ? TIED.length : UNTIED.length)]}, you ${hedge}pay an exit fee of ${pct}% of the remaining monthly charges.`);
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };

describe('F10 unknown trigger never yields a number', () => {
  it('fee observed only when tied to the minimum term and unhedged; otherwise an in-term exit has no total', async () => {
    await fc.assert(fc.asyncProperty(termArb, fc.option(feeArb, { nil: null }), async (term, fee) => {
      const c = storeMinTerm(term, fee);
      const rules = validateProposal(rulesExtract(c), c).proposal;
      const offer = (await compileOffer(mergeRulesAndModel(rules, null), c, CTX)).offer;
      const o = offer.options[0];
      if (!o) throw new Error('no option');
      if (o.exitFee.kind === 'observed') {
        expect(fee).not.toBeNull();
        expect(TIED.some((t) => fee?.startsWith(t))).toBe(true);
        expect(/\b(?:may|could)\b/.test(fee ?? '')).toBe(false);
      }
      if (o.minimumTermPeriods.kind === 'observed') expect(term).toMatch(/minimum term/i);
      // An exit inside any stated term (1 paid month) with a fee whose trigger or term is not evidenced has no total.
      const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: o.id, addOnIds: [], purchaseAt: NOW, cancelRequestAt: '2026-12-16T00:00:00Z' }] });
      const feeOpen = fee !== null && o.exitFee.kind !== 'observed';
      const termOpen = o.minimumTermPeriods.kind !== 'observed' && o.minimumTermPeriods.kind !== 'not_applicable';
      if (feeOpen || termOpen) for (const w of d.worlds) expect(w.total).toBeNull();
      if (o.minimumTermPeriods.kind === 'not_applicable' && o.exitFee.kind === 'observed') {
        // A fee next to "no minimum term": the engine keeps it a range / unknown, never a definite total from the fee.
        expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
      }
    }), { seed: 20261127, numRuns: 200 });
  }, 600_000);
});
