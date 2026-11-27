/**
 * F10 minimum term + "X% of the remaining charges" exit fee from page text (WP3). Synthetic
 * fictional store-shaped capture (proposed store scenario id: trial-minterm-fee). Oracle answers
 * live here only.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, NOW } from './fixtures.js';
import { MINTERM_TERM, storeMinTerm } from './wp3-fixtures.js';

async function compile(c: CaptureResult) {
  const rules = validateProposal(rulesExtract(c), c).proposal;
  return (await compileOffer(mergeRulesAndModel(rules, null), c, CTX)).offer;
}
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };
const totalAt = async (cancelAt: string, c = storeMinTerm()) => {
  const offer = await compile(c);
  const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: cancelAt }] });
  return { offer, d };
};

describe('F10 extraction: stated minimum term and remaining-charges exit fee', () => {
  // WP3 round 4 (integrator decision): the definite term/fee path is disabled. What the rules read is
  // recorded as stated-but-not-checked (unknown), so no total rests on it.
  it('term and fee are read but recorded as stated-but-not-checked (unknown), never observed', async () => {
    const o = (await compile(storeMinTerm())).options[0];
    expect(o?.minimumTermPeriods).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
    expect(o?.exitFee).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
  });

  for (const at of ['2026-12-16T00:00:00Z', '2027-05-16T00:00:00Z', '2027-11-16T00:00:00Z']) {
    it(`exit requested ${at}: no definite total ("Depends"), never SUPPORTED`, async () => {
      const { d } = await totalAt(at);
      expect(d.worlds.every((w) => w.total === null)).toBe(true);
      expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    });
  }

  it('fee without a stated minimum term: trigger unknown → total unknown, never $0 fee', async () => {
    const { offer, d } = await totalAt('2026-12-16T00:00:00Z', storeMinTerm(null));
    expect(offer.options[0]?.minimumTermPeriods.kind).toBe('unknown');
    for (const w of d.worlds) expect(w.total).toBeNull();
    expect(d.state).toBe('UNRESOLVED');
  });

  it('fee tied to another trigger ("if you cancel in the first year") stays unknown', async () => {
    const { offer, d } = await totalAt('2026-12-16T00:00:00Z', storeMinTerm(MINTERM_TERM, 'If you cancel in the first year, you pay an exit fee of 50% of the remaining monthly charges.'));
    expect(offer.options[0]?.exitFee.kind).toBe('unknown');
    for (const w of d.worlds) expect(w.total).toBeNull();
  });

  for (const fee of [
    'If you cancel before the minimum term ends, you may pay an exit fee of 50% of the remaining monthly charges.',
    'If you cancel before the minimum term ends, you pay an exit fee of up to 50% of the remaining monthly charges.',
    'For business customers, if you cancel before the minimum term ends, you pay an exit fee of 50% of the remaining monthly charges.',
  ]) {
    it(`hedged / scoped fee wording is not trusted: "${fee.slice(0, 60)}…"`, async () => {
      const offer = await compile(storeMinTerm(MINTERM_TERM, fee));
      expect(offer.options[0]?.exitFee.kind).not.toBe('observed');
    });
  }

  it('different terms on the page → conflict; a term next to "no minimum term" → conflict', async () => {
    const two = storeMinTerm(`${MINTERM_TERM} The Monthly plan has a 6-month minimum term.`);
    expect((await compile(two)).options[0]?.minimumTermPeriods.kind).toBe('conflict');
    const both = storeMinTerm(`${MINTERM_TERM} There is no minimum term.`);
    expect((await compile(both)).options[0]?.minimumTermPeriods.kind).toBe('conflict');
  });

  it('honest negatives: no term/fee wording → unchanged unknown; "no minimum term" → not applicable', async () => {
    const none = await compile(storeMinTerm(null, null));
    expect(none.options[0]?.minimumTermPeriods.kind).toBe('unknown');
    expect(none.options[0]?.exitFee.kind).toBe('unknown');
    const na = await compile(storeMinTerm('There is no minimum term.', null));
    expect(na.options[0]?.minimumTermPeriods.kind).toBe('not_applicable');
  });
});
