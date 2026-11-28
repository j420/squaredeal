/**
 * WP3 confirmation review round 3 (integrator STOP RULE): residual-token check. Each repro adds text the
 * term/fee rules do not read; the fee and term must then be unknown and no in-term total definite.
 * Round 4: the definite path is now disabled, so these stay regression tests (never definite). Synthetic.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, NOW } from './fixtures.js';
import { MINTERM_TERM, storeMemberMonthly, storeMinTerm } from './wp3-fixtures.js';

async function compile(c: CaptureResult) {
  return (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
}
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };
async function check(c: CaptureResult, at: string) {
  const offer = await compile(c);
  const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: at }] });
  return { offer, d, totals: [...new Set(d.worlds.map((w) => w.total?.minor ?? null))] };
}
const edit = (c: CaptureResult, id: string, f: (t: string) => string): CaptureResult => {
  if (!c.snippets.some((s) => s.evidenceId === id)) throw new Error(`no snippet ${id}`);
  return { ...c, snippets: c.snippets.map((s) => (s.evidenceId === id ? { ...s, text: f(s.text) } : s)) };
};
const add = (c: CaptureResult, text: string): CaptureResult => ({ ...c, snippets: [...c.snippets, { evidenceId: 'ev_r3_extra', role: 'terms', text, visibility: 'visible', order: 95 }] });
const TRIAL_AT = '2026-12-16T00:00:00Z';
const MEMBER_AT = '2026-12-10T00:00:00Z';

/** Each repro: [name, capture, request time]. */
export const ROUND3_REPROS: [string, () => CaptureResult, string][] = [
  ['1a renewal sentence + "; cancelling early costs $10."', () => edit(storeMinTerm(), 'ev_renewal', (t) => t.replace(/\.$/, '; cancelling early costs $10.')), TRIAL_AT],
  ['1b access sentence "…billing period, minus a $25 fee."', () => edit(storeMinTerm(), 'ev_access', (t) => t.replace(/\.$/, ', minus a $25 fee.')), TRIAL_AT],
  ['1c effective sentence "…, and early leavers owe twenty-five dollars."', () => edit(storeMinTerm(), 'ev_effective', (t) => t.replace(/\.$/, ', and early leavers owe twenty-five dollars.')), TRIAL_AT],
  ['1d deadline "…avoid the next charge; cancelling early costs $25."', () => edit(storeMemberMonthly(), 'ev_deadline', (t) => t.replace(/\.$/, '; cancelling early costs $25.')), MEMBER_AT],
  ['1e summary "Then $20.00 per month, next payment …, early exit $25"', () => add(storeMemberMonthly(), 'Then $20.00 per month, next payment 26 Dec 2026, early exit $25'), MEMBER_AT],
  ['1f extra text in the fee\'s own snippet', () => edit(storeMemberMonthly(), 'ev_fee', (t) => `${t} Early leavers also owe $25.`), MEMBER_AT],
  ['2a "The Monthly plan requires a 24-month subscription."', () => add(storeMinTerm(), 'The Monthly plan requires a 24-month subscription.'), TRIAL_AT],
  ['2b renewal "… for a minimum of 24 months."', () => edit(storeMinTerm(), 'ev_renewal', (t) => t.replace(/\.$/, ' for a minimum of 24 months.')), TRIAL_AT],
  ['2c renewal "… until 24 months have passed."', () => edit(storeMinTerm(), 'ev_renewal', (t) => t.replace(/\.$/, ' until 24 months have passed.')), TRIAL_AT],
  ['2d billing clause "… for at least 24 months."', () => edit(storeMemberMonthly(), 'ev_start', (t) => t.replace(/\.$/, ' for at least 24 months.')), MEMBER_AT],
  ['3a Arabic-Indic digits "٥٠%"', () => add(storeMinTerm(), 'Early leavers are refunded ٥٠% less.'), TRIAL_AT],
  ['3b full-width / mixed digits "５٠%"', () => add(storeMinTerm(), 'Early leavers are refunded ５٠% less.'), TRIAL_AT],
  ['3c number words "thirty dollars"', () => add(storeMinTerm(), 'Early leavers are asked for thirty dollars.'), TRIAL_AT],
  ['3d cost verb "billed an extra"', () => add(storeMinTerm(), 'Early leavers are billed an extra month.'), TRIAL_AT],
  ['3e cost verb "forfeit"', () => add(storeMinTerm(), 'Early leavers forfeit the deposit.'), TRIAL_AT],
  ['3f number word above twelve "seventeen"', () => add(storeMinTerm(), 'Seventeen more charges may follow.'), TRIAL_AT],
];

describe('round 3 residual rule: every repro → fee and term unknown, no definite in-term total', () => {
  for (const [name, mk, at] of ROUND3_REPROS) {
    it(name, async () => {
      const { offer, d, totals } = await check(mk(), at);
      const o = offer.options[0];
      expect(o?.exitFee.kind).not.toBe('observed');
      expect(o?.minimumTermPeriods.kind).not.toBe('observed');
      expect(totals).toEqual([null]);
      expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
    });
  }
});

// Round 4 (integrator decision): the definite path is disabled, so honest pages are "Depends" too.
describe('round 4: honest pages record term and fee as stated-but-not-checked, no definite total', () => {
  for (const [name, mk, at] of [['storeMinTerm', storeMinTerm, TRIAL_AT], ['storeMemberMonthly', storeMemberMonthly, MEMBER_AT]] as const) {
    it(name, async () => {
      const { offer, totals } = await check(mk(), at);
      expect(offer.options[0]?.exitFee).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
      expect(offer.options[0]?.minimumTermPeriods).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/^stated on the page but not checked/) as string });
      expect(totals).toEqual([null]);
    });
  }
});

describe('integrator item 6: guards that had no regression test', () => {
  it('fraction-once: "…50% of the remaining monthly charges is 50%" → fee not observed', async () => {
    const c = storeMinTerm(MINTERM_TERM, 'If you cancel before the minimum term ends, you pay an exit fee of 50% of the remaining monthly charges is 50%.');
    expect((await compile(c)).options[0]?.exitFee.kind).not.toBe('observed');
    expect((await check(c, TRIAL_AT)).totals).toEqual([null]);
  });
  it('feeResidualOk on the "Cancelling early costs …" path: a second fee in allowlisted words → fee not observed', async () => {
    const c = storeMemberMonthly({ fee: 'Cancelling early costs 50% of the remaining monthly charges, you pay the remaining monthly charges.' });
    expect((await compile(c)).options[0]?.exitFee.kind).not.toBe('observed');
    expect((await check(c, MEMBER_AT)).totals).toEqual([null]);
  });
});
