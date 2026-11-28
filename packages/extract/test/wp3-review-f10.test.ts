/**
 * WP3 review, blocking 1 and 3 (F10): an exit fee or minimum term is definite only in an exact,
 * allowlisted sentence shape. Riders, comparators, extra amounts, audience scope and alternatives
 * keep it unknown or a conflict. Round 4: the definite path is disabled, so accepted shapes are
 * recorded as stated-but-not-checked (unknown) too. Synthetic text.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, NOW } from './fixtures.js';
import { MINTERM_FEE, MINTERM_TERM, storeMemberMonthly, storeMinTerm } from './wp3-fixtures.js';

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
  // Round 4: the definite path is disabled; the accepted shapes are recorded as stated-but-not-checked.
  it('accepted shapes: recorded as stated-but-not-checked, no definite total', async () => {
    expect((await opt(storeMinTerm())).o?.exitFee).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
    expect((await inTermTotal(storeMinTerm())).totals).toEqual([null]);
    expect((await opt(storeMemberMonthly())).o?.exitFee).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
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
  it('clean statements: recorded as stated-but-not-checked', async () => {
    for (const c of [storeMinTerm(), storeMinTerm('Minimum term: 12 months.'), storeMemberMonthly()]) expect((await opt(c)).o?.minimumTermPeriods).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
  });
});

describe('confirmation review (decision 2): scope-wide fail-closed fee guards', () => {
  const extra = (c: CaptureResult, text: string): CaptureResult =>
    ({ ...c, snippets: [...c.snippets, { evidenceId: 'ev_extra_cost', role: 'terms', text, visibility: 'visible', order: 90 }] });
  for (const [name, c] of [
    ['another sentence: "Cancelling during the minimum term also costs $25."', extra(storeMinTerm(), 'Cancelling during the minimum term also costs $25.')],
    ['"In addition, … costs one full month."', extra(storeMinTerm(), 'In addition, cancelling early costs one full month.')],
    ['footnote "* Plus $25."', extra(storeMinTerm(), '* Plus $25.')],
    ['footnote "* Doubled for annual members."', extra(storeMinTerm(), '* Doubled for annual members.')],
    ['a second fee in allowlisted words in the same sentence', storeMinTerm(MINTERM_TERM, 'If you cancel before the minimum term ends, you pay an exit fee of 50% of the remaining monthly charges, you pay the remaining monthly charges.')],
    ['"remaining yearly charges" on a monthly plan', storeMinTerm(MINTERM_TERM, 'If you cancel before the minimum term ends, you pay an exit fee of 50% of the remaining yearly charges.')],
    ['period word missing ("remaining charges")', storeMinTerm(MINTERM_TERM, 'If you cancel before the minimum term ends, you pay an exit fee of 50% of the remaining charges.')],
  ] as const) {
    it(`${name} → exit fee unknown, in-term total unknown, never SUPPORTED`, async () => {
      expect((await opt(c)).o?.exitFee.kind).toBe('unknown');
      const { d, totals } = await inTermTotal(c);
      expect(totals).toEqual([null]);
      expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    });
  }
  it('unparsable fee wording next to "There is no cancellation fee." → unknown, never not_applicable', async () => {
    const c = storeMinTerm(MINTERM_TERM, 'Cancelling early costs a share of what is left. There is no cancellation fee.');
    const { o } = await opt(c);
    expect(o?.exitFee.kind).toBe('unknown');
    expect((await inTermTotal(c)).totals).toEqual([null]);
  });
  it('controls: the plain "There is no cancellation fee." with no fee wording stays not_applicable; honest pages stay observed', async () => {
    // Round 7 (closed absence rule): a stated minimum term sentence is not a reviewed template, so the
    // fee absence next to it is not confirmed; with no term sentence the absence stands.
    expect((await opt(storeMinTerm(MINTERM_TERM, 'There is no cancellation fee.'))).o?.exitFee.kind).toBe('unknown');
    expect((await opt(storeMinTerm('There is no minimum term.', 'There is no cancellation fee.'))).o?.exitFee.kind).toBe('not_applicable');
    expect((await opt(storeMinTerm())).o?.exitFee.kind).toBe('unknown');
    expect((await opt(storeMemberMonthly())).o?.exitFee.kind).toBe('unknown');
  });
});

describe('confirmation review (decision 3): no other term-like signal in scope', () => {
  const extra = (c: CaptureResult, text: string): CaptureResult =>
    ({ ...c, snippets: [...c.snippets, { evidenceId: 'ev_extra_term', role: 'terms', text, visibility: 'visible', order: 91 }] });
  for (const text of ['Annual members commit for at least 24 months.', 'The contract runs for two years.', 'Minimum commitment may be extended to eighteen months.']) {
    it(`"${text}" → minimum term unknown`, async () => {
      expect((await opt(extra(storeMinTerm(), text))).o?.minimumTermPeriods.kind).toBe('unknown');
      expect((await inTermTotal(extra(storeMinTerm(), text))).totals).toEqual([null]);
    });
  }
  it('unrelated sentences: the term is still only stated-but-not-checked', async () => {
    expect((await opt(extra(storeMinTerm(), 'Workouts are available on all devices.'))).o?.minimumTermPeriods).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
  });
});
