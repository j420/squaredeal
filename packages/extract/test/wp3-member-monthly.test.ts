/**
 * F10 (WP3) no-trial monthly plan with a minimum term and "cancelling early costs 50% of the
 * remaining monthly charges". Synthetic stand-in for WP4's member-monthly-a.
 * Round 4: term and fee are stated-but-not-checked. Round 5 (integrator B2): "billing starts today"
 * wording is no longer read (main's behaviour), so the first charge date is unknown. No definite total.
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

describe('F10 no-trial monthly plan (billing-start wording not read)', () => {
  it('B2 revert: "Billed monthly, starting today." does not set the first charge (recurring unknown); term and fee stated-but-not-checked', async () => {
    const o = (await compile(storeMemberMonthly())).options[0];
    expect(o?.recurring).toMatchObject({ kind: 'unknown', reason: 'first renewal date not evidenced' });
    expect(o?.dueNow.kind).not.toBe('not_applicable');
    expect(o?.minimumTermPeriods).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
    expect(o?.exitFee).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
  });

  for (const at of ['2026-12-10T00:00:00Z', '2027-05-10T00:00:00Z', '2027-11-10T00:00:00Z']) {
    it(`request ${at}: no definite total ("Depends")`, async () => expect((await totals(at)).totals).toEqual([null]));
  }

  it('no "starts today" wording → first charge date unknown → no total (never assumed)', async () => {
    const { offer, totals: t } = await totals('2026-12-10T00:00:00Z', storeMemberMonthly({ start: null }));
    expect(offer.options[0]?.recurring.kind).toBe('unknown');
    expect(t).toEqual([null]);
  });

  it('due today differs from the monthly price → never a definite total, never SUPPORTED', async () => {
    const { d, totals: t } = await totals('2026-12-10T00:00:00Z', storeMemberMonthly({ due: 'Due today $25.00' }));
    expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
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
