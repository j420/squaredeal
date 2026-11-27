/**
 * F10 (WP3) no-trial monthly plan with a minimum term and "cancelling early costs 50% of the
 * remaining monthly charges" — billing starts today. Synthetic stand-in for WP4's member-monthly-a.
 * Oracle: $20 × 1 + 50% × 11 × $20 = $130; $120 + $60 = $180; $240 (term complete, no fee).
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, NOW } from './fixtures.js';
import { storeMemberMonthly } from './wp3-fixtures.js';

async function compile(c: CaptureResult) {
  return (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
}
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };
async function totals(cancelAt: string, c = storeMemberMonthly()) {
  const offer = await compile(c);
  const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: cancelAt }] });
  return { offer, d, totals: [...new Set(d.worlds.map((w) => w.total?.minor ?? null))] };
}

describe('F10 no-trial monthly plan, billing starts today', () => {
  it('facts: renewal $20/month from purchase, due today is that first charge (not a second one), term 12, fee 1/2', async () => {
    const o = (await compile(storeMemberMonthly())).options[0];
    expect(o?.recurring).toMatchObject({ kind: 'observed', value: { amount: { minor: '2000' }, period: { unit: 'calendar_month', n: 1 }, first: { kind: 'after_purchase', offset: { unit: 'calendar_day', n: 0 } } } });
    expect(o?.dueNow.kind).toBe('not_applicable');
    expect(o?.minimumTermPeriods).toMatchObject({ kind: 'observed', value: 12 });
    expect(o?.exitFee).toMatchObject({ kind: 'observed', value: { kind: 'remaining_fraction', num: 1, den: 2 } });
  });

  for (const [label, at, minor] of [
    ['after 1 paid month → $130', '2026-12-10T00:00:00Z', '13000'],
    ['after 6 paid months → $180', '2027-05-10T00:00:00Z', '18000'],
    ['after 12 paid months → $240, no fee', '2027-11-10T00:00:00Z', '24000'],
  ] as const) {
    it(label, async () => expect((await totals(at)).totals).toEqual([minor]));
  }

  it('no "starts today" wording → first charge date unknown → no total (never assumed)', async () => {
    const { offer, totals: t } = await totals('2026-12-10T00:00:00Z', storeMemberMonthly({ start: null }));
    expect(offer.options[0]?.recurring.kind).toBe('unknown');
    expect(t).toEqual([null]);
  });

  it('due today differs from the monthly price → due now is a conflict, never a definite total', async () => {
    const { offer, totals: t } = await totals('2026-12-10T00:00:00Z', storeMemberMonthly({ due: 'Due today $25.00' }));
    expect(offer.options[0]?.dueNow.kind).toBe('conflict');
    expect(t).toEqual([null]);
  });

  it('"cancelling early" fee without a stated minimum term → fee open (unsupported marker), no total', async () => {
    const { offer, totals: t } = await totals('2026-12-10T00:00:00Z', storeMemberMonthly({ term: null }));
    expect(offer.options[0]?.exitFee.kind).toBe('unknown');
    expect(offer.unsupported.some((u) => u.startsWith('exit_fee_trigger_not_modelled'))).toBe(true);
    expect(t).toEqual([null]);
  });

  it('hedged starts-today / early-fee wording is not trusted', async () => {
    expect((await compile(storeMemberMonthly({ start: 'Billing may start today.' }))).options[0]?.recurring.kind).not.toBe('observed');
    expect((await compile(storeMemberMonthly({ fee: 'Cancelling early may cost 50% of the remaining monthly charges.' }))).options[0]?.exitFee.kind).not.toBe('observed');
  });
});
