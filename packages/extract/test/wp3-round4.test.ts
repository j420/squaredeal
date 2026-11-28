/**
 * WP3 round 4 (integrator time-box decision: the definite minimum-term / exit-fee path is DISABLED).
 * Items 6 and 9 of the round-3 confirmation review, and the insertion property (numRuns ≥ 2000):
 * no edit to any in-scope snippet of the F10 fixtures ever yields a definite in-term total.
 * Synthetic fictional text only.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { ABSENCE_NOT_CONFIRMED } from '../src/compile.js';
import { CTX, NOW } from './fixtures.js';
import { MINTERM_TERM, storeMemberMonthly, storeMinTerm } from './wp3-fixtures.js';

async function compile(c: CaptureResult) {
  return (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
}
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };
async function totals(c: CaptureResult, at: string) {
  const offer = await compile(c);
  const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: at }] });
  return { offer, d, totals: [...new Set(d.worlds.map((w) => w.total?.minor ?? null))] };
}
const add = (c: CaptureResult, text: string): CaptureResult => ({ ...c, snippets: [...c.snippets, { evidenceId: 'ev_r4_extra', role: 'other', text, visibility: 'visible', order: 96 }] });

describe('item 6: a purchase-time service fee is not an exit fee', () => {
  // Round 5 (B1) supersedes the round-4 expectation: any unread money amount next to an evidenced absence
  // leaves the absence unconfirmed. The service fee is still not read AS an exit fee (no fee value, no
  // "stated" label): the result is the absence check's unknown.
  it('"Service fee (charged today): $1.99" next to "There is no cancellation fee." is not read as an exit fee; the absence is not confirmed (round 5)', async () => {
    const c = add(storeMinTerm(MINTERM_TERM, 'There is no cancellation fee.'), 'Service fee (charged today): $1.99');
    expect((await compile(c)).options[0]?.exitFee).toMatchObject({ kind: 'unknown', reason: ABSENCE_NOT_CONFIRMED });
  });
  it('control: an administration fee charged on cancellation still opens the fee', async () => {
    const c = add(storeMinTerm(MINTERM_TERM, 'There is no cancellation fee.'), 'An administration fee of $15 applies when you cancel.');
    expect((await compile(c)).options[0]?.exitFee.kind).not.toBe('not_applicable');
  });
});

// Item 9 (tightened in round 5): the existing termFacts conflict logic (round 2, "the page states
// different exit fees") already makes two stated fractions a conflict citing both; this is its guard.
describe('item 9: two different remaining-fraction fees are never one definite fee', () => {
  it('50% and 25% in separate sentences → exitFee is a conflict citing both fees, no definite total', async () => {
    const c = storeMinTerm(MINTERM_TERM, 'If you cancel before the minimum term ends, you pay an exit fee of 50% of the remaining monthly charges. If you cancel during the minimum term, you pay an exit fee of 25% of the remaining monthly charges.');
    const { offer, totals: t } = await totals(c, '2026-12-16T00:00:00Z');
    const fee = offer.options[0]?.exitFee;
    expect(fee?.kind).toBe('conflict');
    const quotes = fee?.kind === 'conflict' ? fee.refs.map((r) => r.quote).join(' | ') : '';
    expect(quotes).toContain('50%');
    expect(quotes).toContain('25%');
    expect(t).toEqual([null]);
  });
});

describe('item 4 property: inserting any token string anywhere in any in-scope snippet never yields a definite in-term total', () => {
  const words = fc.constantFrom('for', 'two', 'years', 'twenty-four', 'months', 'plus', 'fee', 'GST', 'biennial', 'balance', 'remainder', 'deposit', 'instalments', 'due', 'kept', 'early', 'exit', 'no', 'non-refundable', 'charge', 'yrs', 'mos', 'thirty', 'dollars', 'cents');
  const digits = fc.constantFrom('2', '24', '٥٠', '５٠', '२४', '$25', '€10', '£5', '25 USD', '50%', '1/2');
  const token = fc.oneof(words, digits, fc.stringMatching(/^[a-z]{1,8}$/));
  const insertion = fc.array(token, { minLength: 1, maxLength: 4 }).map((xs) => xs.join(' '));
  const fixtures: [string, () => CaptureResult, string][] = [['storeMinTerm', storeMinTerm, '2026-12-16T00:00:00Z'], ['storeMemberMonthly', storeMemberMonthly, '2026-12-10T00:00:00Z']];
  it('numRuns 2000 over both fixtures, every snippet, every position', async () => {
    let definite = 0;
    await fc.assert(fc.asyncProperty(fc.nat(1), fc.nat(40), fc.nat(600), insertion, async (fi, si, pos, ins) => {
      const [, mk, at] = fixtures[fi] as [string, () => CaptureResult, string];
      const base = mk();
      const s = base.snippets[si % base.snippets.length];
      if (!s) return;
      const p = pos % (s.text.length + 1);
      const text = `${s.text.slice(0, p)} ${ins} ${s.text.slice(p)}`.replace(/\s+/g, ' ').trim().slice(0, 600);
      const c: CaptureResult = { ...base, snippets: base.snippets.map((x) => (x === s ? { ...x, text } : x)) };
      const { totals: t, d } = await totals(c, at);
      if (t.some((x) => x !== null)) definite++;
      expect(t).toEqual([null]);
      expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    }), { seed: 20261127, numRuns: 2000 });
    expect(definite).toBe(0);
  }, 900_000);
  it('controls: the unmodified fixtures give no definite in-term total either (the path is disabled)', async () => {
    for (const [, mk, at] of fixtures) expect((await totals(mk(), at)).totals).toEqual([null]);
  });
});
