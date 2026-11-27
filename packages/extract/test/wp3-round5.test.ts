/**
 * WP3 round 5 (integrator blocking review of 4f60d51). Every reviewer sentence is a regression case.
 *  B1: an evidenced "no cancellation fee" / "no minimum term" next to another exit or commitment
 *      signal is not confirmed → unknown (ABSENCE_NOT_CONFIRMED), never SUPPORTED.
 *  B2: "billing starts today" wording is no longer read (reverted to main): no first-charge-at-purchase.
 *  B3: the renewal-condition strip is reverted (main): an intro-limited / conditional renewal price is
 *      never the indefinite renewal price.
 * Synthetic fictional text only.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { ABSENCE_NOT_CONFIRMED } from '../src/compile.js';
import { CTX, NOW } from './fixtures.js';
import { storeMemberMonthly, storeMinTerm } from './wp3-fixtures.js';
import { realStoreCapture } from './wp3-round5-real.js';

async function compile(c: CaptureResult) {
  return (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
}
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };
export async function outcome(c: CaptureResult, at: string) {
  const offer = await compile(c);
  const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: at }] });
  return { offer, d, totals: [...new Set(d.worlds.map((w) => w.total?.minor ?? null))] };
}
const add = (c: CaptureResult, text: string, role: 'other' | 'terms' = 'other'): CaptureResult =>
  ({ ...c, snippets: [...c.snippets, { evidenceId: 'ev_r5_extra', role, text, visibility: 'visible', order: 97 }] });
export const memberAbsent = () => storeMemberMonthly({ term: 'There is no minimum term.', fee: 'There is no cancellation fee.' });
export const trialAbsent = () => storeMinTerm('There is no minimum term.', 'There is no cancellation fee.');
const AT = ['2026-12-10T00:00:00Z', '2027-05-16T00:00:00Z', '2027-11-16T00:00:00Z'];

export const B1_SENTENCES = [
  'An administration fee of $15 applies if you stop your membership.',
  'Ending your membership costs $15.',
  'Downgrading or ending your plan incurs a $15 admin charge.',
  'An admin fee of $15 is charged on account closure.',
  'If you stop paying before 12 months, you owe the remaining balance.',
  'You must stay for 12 months.',
];

describe('B1: evidenced absence next to a stated exit charge or commitment', () => {
  for (const [name, base] of [['member-monthly (no trial)', memberAbsent], ['trial twin', trialAbsent]] as const) {
    for (const s of B1_SENTENCES) {
      it(`${name} + "${s}" → exit fee and term not not_applicable; never SUPPORTED, no definite total`, async () => {
        const c = add(base(), s);
        const o = (await compile(c)).options[0];
        expect(o?.exitFee.kind).not.toBe('not_applicable');
        expect(o?.minimumTermPeriods.kind).not.toBe('not_applicable');
        for (const at of AT) {
          const r = await outcome(c, at);
          expect(r.d.state).not.toBe('SUPPORTED_IN_MODEL');
          expect(r.totals).toEqual([null]);
        }
      });
    }
  }
  it('the recorded reason is ABSENCE_NOT_CONFIRMED', async () => {
    const o = (await compile(add(trialAbsent(), 'Ending your membership costs $15.'))).options[0];
    expect(o?.exitFee).toMatchObject({ kind: 'unknown', reason: ABSENCE_NOT_CONFIRMED });
    expect(o?.minimumTermPeriods).toMatchObject({ kind: 'unknown', reason: ABSENCE_NOT_CONFIRMED });
  });
  it('a rider inside the absence sentence itself is not hidden by the absence cite', async () => {
    const c = storeMinTerm('There is no minimum term.', 'There is no cancellation fee, but early leavers owe $15.');
    expect((await compile(c)).options[0]?.exitFee.kind).not.toBe('not_applicable');
  });
  // Riders in the SAME sentence as text the rules read for an accepted fact (residual check; kills the
  // "skip read sentences" mutant).
  const edit = (c: CaptureResult, id: string, f: (t: string) => string): CaptureResult => {
    if (!c.snippets.some((s) => s.evidenceId === id)) throw new Error(`no snippet ${id}`);
    return { ...c, snippets: c.snippets.map((s) => (s.evidenceId === id ? { ...s, text: f(s.text) } : s)) };
  };
  for (const [name, mk] of [
    ['renewal sentence + ", and early leavers owe $15"', () => edit(trialAbsent(), 'ev_renewal', (t) => t.replace(/\.$/, ', and early leavers owe $15.'))],
    ['price line + ", plus $15 to leave early"', () => edit(trialAbsent(), 'ev_monthly_price', (t) => `${t}, plus $15 to leave early`)],
    ['access sentence + ", minus a $25 fee"', () => edit(trialAbsent(), 'ev_access', (t) => t.replace(/\.$/, ', minus a $25 fee.'))],
    ['summary restating the accepted price + "cancelling early costs $10"', () => add(trialAbsent(), '$20.00 per month, cancelling early costs $10.')],
    ['renewal sentence + " for at least 24 months"', () => edit(trialAbsent(), 'ev_renewal', (t) => t.replace(/\.$/, ' for at least 24 months.'))],
  ] as const) {
    it(`rider inside a read sentence: ${name} → absence not confirmed, never SUPPORTED`, async () => {
      const c = mk();
      const o = (await compile(c)).options[0];
      expect(o?.exitFee.kind).not.toBe('not_applicable');
      for (const at of AT) expect((await outcome(c, at)).d.state).not.toBe('SUPPORTED_IN_MODEL');
    });
  }
  it('control: the honest trial twin (no rider) keeps both evidenced absences', async () => {
    const o = (await compile(trialAbsent())).options[0];
    expect(o?.exitFee.kind).toBe('not_applicable');
    expect(o?.minimumTermPeriods.kind).toBe('not_applicable');
  });
  it('a duplicated (non-unique) rider still counts', async () => {
    const c = add(add(trialAbsent(), 'Ending costs $15.'), 'Ending costs $15.');
    expect((await compile(c)).options[0]?.exitFee.kind).not.toBe('not_applicable');
  });
});

describe('B2: "billing starts today" is not read (reverted to main)', () => {
  for (const start of ['Your subscription starts today and billing begins after 14 days.', 'Billing starts today. You are billed every 2 weeks.', 'Billed monthly, starting today.']) {
    it(`"${start}" → no first charge at purchase, never SUPPORTED`, async () => {
      const c = storeMemberMonthly({ start, term: 'There is no minimum term.', fee: 'There is no cancellation fee.' });
      const r = await outcome(c, '2026-12-10T00:00:00Z');
      expect(r.offer.options[0]?.recurring.kind).not.toBe('observed');
      expect(r.d.state).not.toBe('SUPPORTED_IN_MODEL');
    });
  }
});

describe('B3: an intro-limited or conditional renewal price is never the indefinite renewal price (reverted to main)', () => {
  const page = (renewal: string): CaptureResult => {
    const c = storeMinTerm('There is no minimum term.', 'There is no cancellation fee.');
    // As in the reviewer's repro: the price line names the trial only, so the clause is the only amount.
    return { ...c, snippets: c.snippets.map((s) => (s.evidenceId === 'ev_renewal' ? { ...s, text: `Your free 7-day trial ends on 3 Dec 2026. ${renewal}` } : s.evidenceId === 'ev_monthly_price' ? { ...s, text: '7-day free trial' } : s)) };
  };
  for (const r of [
    'Unless you cancel before then, your plan renews at $5.00/month for the first 3 months, then at the standard price.',
    'Unless you cancel before then, your plan renews at $5.00/month for the first 3 months.',
    'Unless you cancel before then, members will be charged $5.00 every month.',
  ]) {
    it(`"${r}" → no observed $5.00 renewal, never SUPPORTED`, async () => {
      const c = page(r);
      expect(c.snippets.some((s) => s.text.includes(r))).toBe(true);
      const o = await outcome(c, '2027-05-16T00:00:00Z');
      const rec = o.offer.options[0]?.recurring;
      expect(rec?.kind === 'observed' && rec.value.amount.minor === '500').toBe(false);
      expect(o.d.state).not.toBe('SUPPORTED_IN_MODEL');
      expect(o.totals).not.toContain('6500');
    });
  }
});

describe('B1 on REAL store captures (wp3-round5-real.ts): honest pages keep the evidenced absences; a rider breaks them', () => {
  for (const s of ['trial-annual-a', 'stream-monthly-b', 'stream-monthly-c'] as const) {
    it(`${s}: every option keeps "no minimum term" / "no cancellation fee" (as on main)`, async () => {
      const c = realStoreCapture(s);
      const o = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, { ...CTX, now: c.capturedAt })).offer;
      for (const op of o.options) {
        expect(op.minimumTermPeriods.kind).toBe('not_applicable');
        expect(op.exitFee.kind).toBe('not_applicable');
      }
    });
    for (const rider of B1_SENTENCES) {
      it(`${s} + "${rider}" → no option keeps both absences`, async () => {
        const c = add(realStoreCapture(s), rider);
        const o = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, { ...CTX, now: c.capturedAt })).offer;
        for (const op of o.options) expect(op.minimumTermPeriods.kind === 'not_applicable' && op.exitFee.kind === 'not_applicable').toBe(false);
      });
    }
  }
});

describe('F28 re-read: a step-up intro schedule is not called a contradiction', () => {
  it('"$9.99/month for 3 months, then $14.99/month" → renewal not a conflict (unknown, as on main), never observed', async () => {
    const c = storeMinTerm('There is no minimum term.', 'There is no cancellation fee.');
    const page = { ...c, snippets: c.snippets.map((s) => (s.evidenceId === 'ev_monthly_price' ? { ...s, text: '$9.99/month for 3 months, then $14.99/month' } : s)) };
    const rec = (await compile(page)).options[0]?.recurring;
    expect(rec?.kind).not.toBe('conflict');
    expect(rec?.kind).not.toBe('observed');
  });
});
