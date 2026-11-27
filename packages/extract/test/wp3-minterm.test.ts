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
  it('facts are observed with exact cites', async () => {
    const offer = await compile(storeMinTerm());
    const o = offer.options[0];
    expect(o?.minimumTermPeriods).toMatchObject({ kind: 'observed', value: 12, refs: [{ evidenceId: 'ev_term', quote: MINTERM_TERM.replace(/\.$/, '') }] });
    expect(o?.exitFee).toMatchObject({ kind: 'observed', value: { kind: 'remaining_fraction', num: 1, den: 2 } });
    expect(o?.exitFee.kind === 'observed' ? o.exitFee.refs[0]?.evidenceId : null).toBe('ev_fee');
  });

  for (const [label, at, minor] of [
    ['after 1 paid month: $20 + 50% × 11 × $20 = $130', '2026-12-16T00:00:00Z', '13000'],
    ['after 6 paid months: $120 + 50% × 6 × $20 = $180', '2027-05-16T00:00:00Z', '18000'],
    ['after 12 paid months: $240, no fee', '2027-11-16T00:00:00Z', '24000'],
  ] as const) {
    it(`exit ${label}`, async () => {
      const { d } = await totalAt(at);
      const totals = [...new Set(d.worlds.map((w) => w.total?.minor ?? null))];
      expect(totals).toEqual([minor]);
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
