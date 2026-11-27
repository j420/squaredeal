/**
 * WP3 review, blocking 1 and 3 (F10): an exit fee or minimum term is definite only in an exact,
 * allowlisted sentence shape. Riders, comparators, extra amounts, audience scope and alternatives
 * keep it unknown or a conflict. Honest controls keep the accepted shapes observed. Synthetic text.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, NOW } from './fixtures.js';
import { MINTERM_FEE, MINTERM_TERM, storeMinTerm, wp4MemberMonthly } from './wp3-fixtures.js';

async function opt(c: CaptureResult) {
  const offer = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
  return { offer, o: offer.options[0] };
}
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };
const inTermTotal = async (c: CaptureResult) => {
  const { offer } = await opt(c);
  const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: '2026-12-16T00:00:00Z' }] });
  return { d, totals: [...new Set(d.worlds.map((w) => w.total?.minor ?? null))] };
};

describe('blocking 1: an exit fee sentence with any rider is never a definite remaining-fraction fee', () => {
  const base = MINTERM_FEE.replace(/\.$/, '');
  for (const fee of [
    `${base}, or $50, whichever is greater.`,
    `${base}, plus a $25 fee.`,
    `${base}, with a minimum fee of $30.`,
    `${base}, plus applicable taxes.`,
    `${base}; an administration fee of $15 also applies.`,
    `${base} or two monthly payments, whichever is less.`,
    `${base}. An administration fee of $15 applies to every cancellation.`,
  ]) {
    it(`"${fee.slice(base.length)}" → fee not observed, no definite in-term total, never SUPPORTED`, async () => {
      const { o } = await opt(storeMinTerm(MINTERM_TERM, fee));
      expect(o?.exitFee.kind).not.toBe('observed');
      const { d, totals } = await inTermTotal(storeMinTerm(MINTERM_TERM, fee));
      expect(totals).toEqual([null]);
      expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    });
  }
  it('control: the exact accepted shapes stay observed ($130 after one paid month)', async () => {
    expect((await opt(storeMinTerm())).o?.exitFee).toMatchObject({ kind: 'observed', value: { kind: 'remaining_fraction', num: 1, den: 2 } });
    expect((await inTermTotal(storeMinTerm())).totals).toEqual(['13000']);
    expect((await opt(wp4MemberMonthly())).o?.exitFee).toMatchObject({ kind: 'observed', value: { num: 1, den: 2 } });
  });
});

describe('blocking 3: a minimum term is never definite from audience-scoped or alternative text', () => {
  for (const term of [
    'New customers have a 12-month minimum term.',
    'Students have a minimum term of 12 months.',
    'The Monthly plan has a 24-month minimum term or a 12-month minimum term.',
    'With this promotion, the Monthly plan has a 12-month minimum term.',
    'The Monthly plan currently has a 12-month minimum term.',
    'We reserve the right to set a 12-month minimum term.',
  ]) {
    it(`"${term}" → term not observed, no definite in-term total`, async () => {
      const { o } = await opt(storeMinTerm(term));
      expect(o?.minimumTermPeriods.kind).not.toBe('observed');
      expect((await inTermTotal(storeMinTerm(term))).totals).toEqual([null]);
    });
  }
  it('a scoped term next to a clean one with a different value → conflict/unknown, never the clean value alone', async () => {
    const { o } = await opt(storeMinTerm(`${MINTERM_TERM} New customers have a 24-month minimum term.`));
    expect(o?.minimumTermPeriods.kind).not.toBe('observed');
  });
  it('control: clean statements (and a price line restating the same term) stay observed', async () => {
    expect((await opt(storeMinTerm())).o?.minimumTermPeriods).toMatchObject({ kind: 'observed', value: 12 });
    expect((await opt(storeMinTerm('Minimum term: 12 months.'))).o?.minimumTermPeriods).toMatchObject({ kind: 'observed', value: 12 });
    expect((await opt(wp4MemberMonthly())).o?.minimumTermPeriods).toMatchObject({ kind: 'observed', value: 12 });
  });
});
