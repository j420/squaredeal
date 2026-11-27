/** F10 (WP3) property: an in-term exit on the no-trial plan has a total only when start, term and a tied fee are all evidenced. Synthetic. */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, NOW } from './fixtures.js';
import { storeMemberMonthly } from './wp3-fixtures.js';

const START = [null, 'Billed monthly, starting today.', 'Your first monthly payment is taken today.', 'Billing may start today.', 'Billed monthly, starting next week.'];
const TERM = [null, 'The Monthly membership has a 12-month minimum term.', 'Minimum term: 6 months.'];
const FEE = [null, 'Cancelling early costs 50% of the remaining monthly charges.', 'Cancelling early could cost 50% of the remaining monthly charges.', 'If you cancel before the minimum term ends, you pay an exit fee of 25% of the remaining monthly charges.'];
const DUE = [null, 'Due today $20.00', 'Due today $0.00'];
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };

describe('F10 no-trial schedule never assumed', () => {
  it('a known total for an in-term exit requires evidenced start-today wording, a due-today line equal to the price, a term and an unhedged tied fee', async () => {
    await fc.assert(fc.asyncProperty(fc.constantFrom(...START), fc.constantFrom(...TERM), fc.constantFrom(...FEE), fc.constantFrom(...DUE), async (start, term, fee, due) => {
      const c = storeMemberMonthly({ start, term, fee, due });
      const offer = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
      const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: '2026-12-10T00:00:00Z' }] });
      const known = d.worlds.length > 0 && d.worlds.every((w) => w.total !== null);
      const evidenced = (start === START[1] || start === START[2]) && due === 'Due today $20.00' && term !== null && fee !== null && !/\bcould\b/.test(fee);
      if (known) expect(evidenced).toBe(true);
      if (start === null || start === START[3] || start === START[4]) expect(offer.options[0]?.recurring.kind).not.toBe('observed');
    }), { seed: 20261127, numRuns: 150 });
  }, 600_000);
});
