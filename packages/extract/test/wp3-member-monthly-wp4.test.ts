/**
 * F10 (WP3) against WP4's member-monthly-a page text (copied from WP4's message; synthetic,
 * fictional). Oracle: $130 / $180 / $240 when the page's facts are all evidenced.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, NOW } from './fixtures.js';
import { wp4MemberMonthly } from './wp3-fixtures.js';

async function compile(c: CaptureResult) {
  return (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
}
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };
async function totalsAt(at: string, c: CaptureResult) {
  const offer = await compile(c);
  const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: at }] });
  return [...new Set(d.worlds.map((w) => w.total?.minor ?? null))];
}

describe('F10 WP4 member-monthly-a (preset none)', () => {
  it('facts read from the page: $20/month from purchase, due today is that first payment, term 12, fee 1/2, request-effective, access to period end', async () => {
    const o = await compile(wp4MemberMonthly());
    const opt = o.options[0];
    expect(opt?.recurring).toMatchObject({ kind: 'observed', value: { amount: { minor: '2000' }, period: { unit: 'calendar_month', n: 1 }, first: { kind: 'after_purchase', offset: { n: 0 } } } });
    expect(opt?.dueNow.kind).toBe('not_applicable');
    expect(opt?.minimumTermPeriods).toMatchObject({ kind: 'observed', value: 12 });
    expect(opt?.exitFee).toMatchObject({ kind: 'observed', value: { kind: 'remaining_fraction', num: 1, den: 2 } });
    expect(o.cancellation.effectiveOn).toMatchObject({ kind: 'observed', value: 'request' });
    expect(o.cancellation.accessEnd).toMatchObject({ kind: 'observed', value: 'at_period_end' });
  });

  it('the page as sent states no cancellation deadline → cutoff unknown → no total (a deadline is never assumed)', async () => {
    const o = await compile(wp4MemberMonthly());
    expect(o.cancellation.cutoff.kind).toBe('unknown');
    expect(await totalsAt('2026-12-10T00:00:00Z', wp4MemberMonthly())).toEqual([null]);
  });

  const DEADLINE = 'Cancel before your next billing date to avoid the next payment.';
  for (const [label, at, minor] of [
    ['mid-month after 1 paid month → $130', '2026-12-10T00:00:00Z', '13000'],
    ['after 6 paid months → $180', '2027-05-10T00:00:00Z', '18000'],
    ['after 12 paid months → $240', '2027-11-10T00:00:00Z', '24000'],
  ] as const) {
    it(`with an explicit deadline sentence: ${label}`, async () => expect(await totalsAt(at, wp4MemberMonthly({ deadline: DEADLINE }))).toEqual([minor]));
  }

  it('remove-price: renewal amount unknown → no total', async () => {
    expect(await totalsAt('2026-12-10T00:00:00Z', wp4MemberMonthly({ preset: 'remove-price', deadline: DEADLINE }))).toEqual([null]);
  });

  it('change-total: due today $21.99 differs from the first payment → due now not definite, no total (never a guess at the fee)', async () => {
    const o = await compile(wp4MemberMonthly({ preset: 'change-total', deadline: DEADLINE }));
    expect(['conflict', 'unknown']).toContain(o.options[0]?.dueNow.kind);
    expect(await totalsAt('2026-12-10T00:00:00Z', wp4MemberMonthly({ preset: 'change-total', deadline: DEADLINE }))).toEqual([null]);
  });
});
