/**
 * WP3 round 6 (integrator blocking review of 3f5e006, B1 final): the evidenced-absence check is a
 * CLOSED rule (compile.ts absenceConfirmed): every visible in-scope sentence must be (a) the absence
 * sentence itself, (b) read for a determinate fact with only neutral words left (or a closed
 * restatement template bound to accepted values), or (c) an exact reviewed benign sentence.
 * Every reviewer sentence is a regression case on the trial base and the member base. Synthetic.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { evaluate } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { ABSENCE_NOT_CONFIRMED, NEUTRAL_WORDS, absenceConfirmed, isRestatement, type AcceptedValues } from '../src/compile.js';
import { BENIGN_SENTENCES } from '../src/absence-allowlist.js';
import { CTX, NOW } from './fixtures.js';
import { storeMemberMonthly, storeMinTerm } from './wp3-fixtures.js';
import { realStoreCapture } from './wp3-round5-real.js';

async function compile(c: CaptureResult) {
  return (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
}
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };
async function outcome(c: CaptureResult, at: string) {
  const offer = await compile(c);
  const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: at }] });
  return { offer, d, totals: [...new Set(d.worlds.map((w) => w.total?.minor ?? null))] };
}
const add = (c: CaptureResult, text: string): CaptureResult =>
  ({ ...c, snippets: [...c.snippets, { evidenceId: 'ev_r6_extra', role: 'other', text, visibility: 'visible', order: 97 }] });
const edit = (c: CaptureResult, id: string, f: (t: string) => string): CaptureResult => {
  if (!c.snippets.some((s) => s.evidenceId === id)) throw new Error(`no snippet ${id}`);
  return { ...c, snippets: c.snippets.map((s) => (s.evidenceId === id ? { ...s, text: f(s.text) } : s)) };
};
const trialAbsent = () => storeMinTerm('There is no minimum term.', 'There is no cancellation fee.');
const memberAbsent = () => storeMemberMonthly({ term: 'There is no minimum term.', fee: 'There is no cancellation fee.' });
const AT = ['2026-11-30T00:00:00Z', '2026-12-10T00:00:00Z', '2027-05-16T00:00:00Z', '2027-11-16T00:00:00Z'];

export const ROUND6_SENTENCES = [
  // restating the accepted amount as an exit charge
  'Walk away sooner and we take another $20.00.', 'Go before December and we take $20.00 again.', 'Going before the anniversary? We take $20.00.',
  // weak money words whose context sits in the neighbouring sentence
  'Leaving early? That is a fee.', 'Leaving early? Pay the rest.', 'Going ahead of time is charged in full.',
  // words outside any list
  'Any outstanding amount is due.', 'You settle the rest when you go.', 'The remainder is invoiced.', 'Unpaid months are collected.',
  'This is a tie-in.', 'You are tied in.', 'Early termination applies.', 'Leaving is not free.', 'Early exit: Rs 499.',
  'Des frais de résiliation de 15 € s’appliquent.', 'Bei Kündigung fallen Gebühren an.', 'Se cobra una comisión por cancelación.',
];

describe('round 6: every reviewer sentence leaves the absence unconfirmed (trial base and member base)', () => {
  for (const [name, base] of [['trial base', trialAbsent], ['member base', memberAbsent]] as const) {
    for (const s of ROUND6_SENTENCES) {
      it(`${name} + "${s}" → never SUPPORTED, totals null`, async () => {
        const c = add(base(), s);
        const o = (await compile(c)).options[0];
        expect(o?.exitFee.kind === 'not_applicable' && o.minimumTermPeriods.kind === 'not_applicable').toBe(false);
        for (const at of AT) {
          const r = await outcome(c, at);
          expect(r.d.state).not.toBe('SUPPORTED_IN_MODEL');
          expect(r.totals).toEqual([null]);
        }
      });
    }
  }
  for (const [name, mk] of [
    ['access sentence + ", but you pay for the rest of the plan."', () => edit(trialAbsent(), 'ev_access', (t) => t.replace(/\.$/, ', but you pay for the rest of the plan.'))],
    ['effective sentence + "; any unpaid amount is billed."', () => edit(trialAbsent(), 'ev_effective', (t) => t.replace(/\.$/, '; any unpaid amount is billed.'))],
  ] as const) {
    it(`rider inside a read sentence: ${name} → never SUPPORTED, totals null`, async () => {
      for (const at of AT) {
        const r = await outcome(mk(), at);
        expect(r.d.state).not.toBe('SUPPORTED_IN_MODEL');
        expect(r.totals).toEqual([null]);
      }
    });
  }
  it('the recorded reason is ABSENCE_NOT_CONFIRMED', async () => {
    const o = (await compile(add(trialAbsent(), 'Leaving is not free.'))).options[0];
    expect(o?.exitFee).toMatchObject({ kind: 'unknown', reason: ABSENCE_NOT_CONFIRMED });
  });
  it('controls: the honest trial twin and the three real store captures keep their absences', async () => {
    expect((await compile(trialAbsent())).options[0]?.exitFee.kind).toBe('not_applicable');
    for (const s of ['trial-annual-a', 'stream-monthly-b', 'stream-monthly-c'] as const) {
      const c = realStoreCapture(s);
      const o = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, { ...CTX, now: c.capturedAt })).offer;
      for (const op of o.options) expect([op.minimumTermPeriods.kind, op.exitFee.kind]).toEqual(['not_applicable', 'not_applicable']);
    }
  });
});

describe('round 6: closed restatement templates bind every slot to an accepted value', () => {
  const acc: AcceptedValues = {
    plans: [{ label: 'Monthly', minor: '2000', unit: 'month' }], dueNow: new Set(['0']), addOnsAll: [], addOns: [], trialDays: new Set([7]),
    instantsMin: new Set([Math.floor(Date.UTC(2026, 11, 3) / 60_000)]), instantsDay: new Set([Math.floor(Date.UTC(2026, 11, 3) / 86_400_000)]), labels: ['Monthly'],
  };
  it.each([
    ['Monthly: $20.00/month', true], ['$20.00 per month', true], ['$20.00 per month, first charge 3 Dec 2026', true], ['Start with a 7-day free trial.', true],
    ['Monthly: $25.00/month', false], ['$20.00 per year', false], ['$20.00 per month, first charge 4 Dec 2026', false], ['Start with a 14-day free trial.', false],
    ['$20.00 per month, plus fees', false], ['Annual: $20.00/month', false], ['Fri 3 Dec 2026', false],
  ])('"%s" → %s', (t, want) => expect(isRestatement(t, acc)).toBe(want));
});

describe('round 6 mutation guards: the closed rule depends on BOTH the neutral check and the exact allowlist match', () => {
  const acc: AcceptedValues = { plans: [], dueNow: new Set(), addOnsAll: [], addOns: [], trialDays: new Set(), instantsMin: new Set(), instantsDay: new Set(), labels: [] };
  const norm = 'You keep access until the end of your trial or billing period, but you pay for the rest of the plan.';
  const read = new Map([['ev', ['You keep access until the end of your trial or billing period']]]);
  it('(b) rider after a read quote: rejected with the real neutral list; accepted if the neutral check is disabled (mutant)', () => {
    expect(absenceConfirmed([{ evidenceId: 'ev', norm }], read, [], acc, BENIGN_SENTENCES, NEUTRAL_WORDS)).toBe(false);
    expect(absenceConfirmed([{ evidenceId: 'ev', norm }], read, [], acc, BENIGN_SENTENCES, { has: () => true })).toBe(true);
  });
  it('(c) a sentence that only starts like a benign entry: rejected by the exact match; accepted by a prefix-match mutant', () => {
    const t = 'Fictional demo store — no real payments, no real accounts, but leaving early costs $15.';
    const prefix = { has: (x: string) => [...BENIGN_SENTENCES].some((b) => x.startsWith(b.slice(0, 30))) };
    expect(absenceConfirmed([{ evidenceId: 'ev2', norm: t }], new Map(), [], acc, BENIGN_SENTENCES)).toBe(false);
    expect(absenceConfirmed([{ evidenceId: 'ev2', norm: t }], new Map(), [], acc, prefix)).toBe(true);
  });
  it('(a) the absence sentence counts only exactly: with a rider it is not the absence sentence', () => {
    const abs = [{ evidenceId: 'ev3', quote: 'There is no cancellation fee' }];
    expect(absenceConfirmed([{ evidenceId: 'ev3', norm: 'There is no cancellation fee.' }], new Map(), abs, acc, BENIGN_SENTENCES)).toBe(true);
    expect(absenceConfirmed([{ evidenceId: 'ev3', norm: 'There is no cancellation fee, except when you leave early.' }], new Map(), abs, acc, BENIGN_SENTENCES)).toBe(false);
  });
});

describe('round 6: add-on and order-total restatements (trial G) are bound to accepted values', () => {
  const acc: AcceptedValues = {
    plans: [], dueNow: new Set(['0', '499']), addOnsAll: [{ label: 'Add Priority Support — $4.99/month', minor: '499' }], addOns: [],
    trialDays: new Set(), instantsMin: new Set(), instantsDay: new Set(), labels: [],
  };
  it.each([
    ['Due today: $4.99', true], ['Priority Support: $4.99 today', true],
    ['Due today: $5.99', false], ['Priority Support: $5.99 today', false], ['Exit support: $4.99 today', false], ['Priority Support: $4.99 today and on exit', false],
  ])('"%s" → %s', (t, want) => expect(isRestatement(t, acc)).toBe(want));
});
