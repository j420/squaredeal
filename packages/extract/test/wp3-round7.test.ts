/**
 * WP3 round 7 (integrator blocking review of df128a6, B1): the "read quote" residual logic of rule (b)
 * is deleted. Every visible in-scope sentence must be (a) the absence sentence itself, (b') a whole
 * sentence matching a closed template with every slot bound to an accepted value, or (c) an exact
 * reviewed benign entry. A rule citing a sentence no longer makes it count. Synthetic fictional text.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult } from '@sd/domain';
import { evaluate, planExits } from '../../engine/src/index.js';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { ABSENCE_NOT_CONFIRMED, isRestatement, type AcceptedValues } from '../src/compile.js';
import { CTX, NOW } from './fixtures.js';
import { storeMinTerm } from './wp3-fixtures.js';
import { realStoreCapture } from './wp3-round5-real.js';

async function compile(c: CaptureResult) {
  return (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX)).offer;
}
const intent = { id: 'i', revision: 'r', currency: 'USD' as const, horizonEnd: '2028-01-01T00:00:00Z', recurrencePolicy: 'recurring_ok' as const, explicitlyConfirmed: true as const, confirmedAt: NOW };
const AT = ['2026-11-30T00:00:00Z', '2026-12-10T00:00:00Z', '2027-05-16T00:00:00Z', '2027-11-16T00:00:00Z'];
const trialAbsent = () => storeMinTerm('There is no minimum term.', 'There is no cancellation fee.');
const edit = (c: CaptureResult, id: string, text: string): CaptureResult => {
  if (!c.snippets.some((s) => s.evidenceId === id)) throw new Error(`no snippet ${id}`);
  return { ...c, snippets: c.snippets.map((s) => (s.evidenceId === id ? { ...s, text } : s)) };
};
const addPrice = (c: CaptureResult, text: string): CaptureResult =>
  ({ ...c, snippets: [...c.snippets, { evidenceId: 'ev_r7_price', role: 'price', text, visibility: 'visible', order: 3 }] });

/** The 9 reviewer repros: exit riders INSIDE sentences the rules cite (price and cancellation cites). */
export const ROUND7_REPROS: [string, () => CaptureResult][] = [
  ['price cite: "Early exit $20.00/month until month 12"', () => addPrice(trialAbsent(), 'Early exit $20.00/month until month 12')],
  ['price cite: "Leave early and you still pay $20.00/month until the year ends"', () => addPrice(trialAbsent(), 'Leave early and you still pay $20.00/month until the year ends')],
  ['price cite: "Cancel early: $20.00/month for each remaining month"', () => addPrice(trialAbsent(), 'Cancel early: $20.00/month for each remaining month')],
  ['price cite: "Bei Kündigung $20.00/month"', () => addPrice(trialAbsent(), 'Bei Kündigung $20.00/month')],
  ['price line edited: "7-day free trial then early exit billed in full, then $20.00/month"', () => edit(trialAbsent(), 'ev_monthly_price', '7-day free trial then early exit billed in full, then $20.00/month')],
  ['access cite: "Access remains until you pay $25 and the term ends."', () => edit(trialAbsent(), 'ev_access', 'Access remains until you pay $25 and the term ends.')],
  ['access cite: "… billing period plus pay the remaining months."', () => edit(trialAbsent(), 'ev_access', 'You keep access until the end of your trial or billing period plus pay the remaining months.')],
  ['effective cite: "… receive your request plus the rest owed."', () => edit(trialAbsent(), 'ev_effective', 'Cancellation takes effect at the time we receive your request plus the rest owed.')],
  ['access cite: "Bei Kündigung access continues until the end of your billing period."', () => edit(trialAbsent(), 'ev_access', 'Bei Kündigung access continues until the end of your billing period.')],
];

describe('round 7: riders inside cited sentences never confirm the absence (trial base)', () => {
  for (const [name, mk] of ROUND7_REPROS) {
    it(`${name} → absence not confirmed, never SUPPORTED, totals null`, async () => {
      const c = mk();
      const offer = await compile(c);
      const o = offer.options[0];
      expect(o?.exitFee.kind === 'not_applicable' && o.minimumTermPeriods.kind === 'not_applicable').toBe(false);
      for (const at of AT) {
        const d = evaluate({ offer, intent, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: at }] });
        expect(d.state).not.toBe('SUPPORTED_IN_MODEL');
        expect([...new Set(d.worlds.map((w) => w.total?.minor ?? null))]).toEqual([null]);
      }
    });
  }
  it('control: the unmodified trial base keeps both absences (so every case above is a real change)', async () => {
    const o = (await compile(trialAbsent())).options[0];
    expect([o?.minimumTermPeriods.kind, o?.exitFee.kind]).toEqual(['not_applicable', 'not_applicable']);
  });
});

describe('round 7: a price restatement under a cancellation / fees heading never counts', () => {
  const withHeading = (heading: string): CaptureResult => {
    const c = trialAbsent();
    return { ...c, snippets: [...c.snippets, { evidenceId: 'ev_r7_h', role: 'heading', text: heading, visibility: 'visible', order: 95 }, { evidenceId: 'ev_r7_line', role: 'terms', text: '$20.00 per month', visibility: 'visible', order: 96 }] };
  };
  it('"$20.00 per month" under "Cancellation" → absence not confirmed', async () => {
    expect((await compile(withHeading('Cancellation'))).options[0]?.exitFee).toMatchObject({ kind: 'unknown', reason: ABSENCE_NOT_CONFIRMED });
  });
  it('"$20.00 per month" under "Charges and fees" → absence not confirmed', async () => {
    expect((await compile(withHeading('Charges and fees'))).options[0]?.exitFee.kind).toBe('unknown');
  });
  it('control: the same line under "Order summary" → the absence stands', async () => {
    expect((await compile(withHeading('Order summary'))).options[0]?.exitFee.kind).toBe('not_applicable');
  });
  it('isRestatement: money templates are refused when allowMoney is false; others are not', () => {
    const acc: AcceptedValues = { plans: [{ label: 'Monthly', minor: '2000', unit: 'month' }], processingHours: new Set([72]), dueNow: new Set(), addOnsAll: [], addOns: [], trialDays: new Set([7]), instantsMin: new Set(), instantsDay: new Set(), labels: ['Monthly'] };
    expect(isRestatement('$20.00 per month', acc, true)).toBe(true);
    expect(isRestatement('$20.00 per month', acc, false)).toBe(false);
    expect(isRestatement('Cancellation requests are processed within 72 hours.', acc, false)).toBe(true);
  });
});

describe('round 7: template bindings (each test fails if its binding is removed)', () => {
  const D = Math.floor(Date.UTC(2026, 11, 3, 12) / 60_000);
  const acc: AcceptedValues = {
    plans: [{ label: 'Basic', minor: '799', unit: 'month' }], processingHours: new Set([72]), dueNow: new Set(['0']),
    addOnsAll: [{ label: 'Add Offline downloads — $1.99/month', minor: '199' }], addOns: [{ label: 'Add Offline downloads — $1.99/month', minor: '199' }],
    trialDays: new Set([7]), instantsMin: new Set([D, Math.floor(Date.UTC(2027, 0, 3, 12) / 60_000)]), instantsDay: new Set([Math.floor(D / 1440)]), labels: ['Basic'],
  };
  it('price list: every item must be an accepted price (wrong plan amount, wrong add-on amount, unknown item → refused)', () => {
    expect(isRestatement('Prices are in US dollars (USD): Basic $7.99 per month; Offline downloads $1.99 per month.', acc)).toBe(true);
    expect(isRestatement('Prices are in US dollars (USD): Basic $9.99 per month; Offline downloads $1.99 per month.', acc)).toBe(false);
    expect(isRestatement('Prices are in US dollars (USD): Basic $7.99 per month; Offline downloads $2.99 per month.', acc)).toBe(false);
    expect(isRestatement('Prices are in US dollars (USD): Basic $7.99 per month; Early exit $1.99 per month.', acc)).toBe(false);
  });
  it('renewal sentence: both dates must be accepted instants (wrong first date, wrong next date → refused)', () => {
    const ok = 'Unless you cancel before then, your Basic plan renews automatically: you will be charged $7.99 on Thu 3 Dec 2026, 12:00 UTC and every month after that (next: Sun 3 Jan 2027, 12:00 UTC).';
    expect(isRestatement(ok, acc)).toBe(true);
    expect(isRestatement(ok.replace('Thu 3 Dec 2026, 12:00', 'Fri 4 Dec 2026, 12:00'), acc)).toBe(false);
    expect(isRestatement(ok.replace('Sun 3 Jan 2027, 12:00', 'Wed 3 Feb 2027, 12:00'), acc)).toBe(false);
    expect(isRestatement(ok.replace('Thu 3 Dec 2026', 'Fri 3 Dec 2026'), acc)).toBe(false); // weekday checked
  });
  it('processing wording: the number must be the accepted bound', () => {
    expect(isRestatement('Cancellation requests may take up to 72 hours to process.', acc)).toBe(true);
    expect(isRestatement('Cancellation requests may take up to 96 hours to process.', acc)).toBe(false);
  });
});

describe('round 7: clarification order restored to main except the option-price tie', () => {
  it('storeMinTerm without the due line and the renewal clause, budget $50: verify asks the cutoff first (main order); planExits asks due now first (main order)', async () => {
    const base = storeMinTerm();
    const c = { ...base, snippets: base.snippets.filter((s) => s.evidenceId !== 'ev_due' && s.evidenceId !== 'ev_renewal') };
    const offer = await compile(c);
    const i = { ...intent, recurrencePolicy: 'no_renewal_charge' as const, maxTotal: { currency: 'USD' as const, minor: '5000' } };
    const d = evaluate({ offer, intent: i, now: NOW, plans: [{ optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: NOW, cancelRequestAt: '2026-11-30T00:00:00Z' }] });
    expect(d.clarifications.map((x) => x.field)).toEqual(['cancellation.cutoff', 'option:plan_monthly.dueNow', 'option:plan_monthly.minimumTermPeriods']);
    expect(planExits({ offer, intent: i, now: NOW }).clarifications.map((x) => x.field)).toEqual(['option:plan_monthly.dueNow', 'cancellation.cutoff', 'option:plan_monthly.minimumTermPeriods']);
  });
});

describe('round 7: add-on text and labels are checked too (holes found by the round-7 property)', () => {
  const real = () => realStoreCapture('stream-monthly-b');
  const keeps = async (c: CaptureResult) => {
    const o = (await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, { ...CTX, now: c.capturedAt })).offer;
    return o.options.some((x) => x.minimumTermPeriods.kind === 'not_applicable' && x.exitFee.kind === 'not_applicable');
  };
  const byText = (c: CaptureResult, from: string, to: string): CaptureResult => {
    if (!c.snippets.some((s) => s.text === from)) throw new Error(`no snippet "${from}"`);
    return { ...c, snippets: c.snippets.map((s) => (s.text === from ? { ...s, text: to } : s)) };
  };
  it('control: the real stream-monthly-b capture keeps both absences', async () => expect(await keeps(real())).toBe(true));
  it('a rider in the add-on group heading ("Extras: leaving early costs $15.") → not kept', async () => {
    expect(await keeps(byText(real(), 'Extras', 'Extras: leaving early costs $15.'))).toBe(false);
  });
  it('a rider inside the add-on label ("Add Offline downloads — $1.99/month, early exit $15") → not kept', async () => {
    expect(await keeps(byText(real(), 'Add Offline downloads — $1.99/month', 'Add Offline downloads — $1.99/month, early exit $15'))).toBe(false);
  });
  it('a rider prefixed to the add-on label ("The the Add Offline downloads — $1.99/month") → not kept', async () => {
    expect(await keeps(byText(real(), 'Add Offline downloads — $1.99/month', 'The the Add Offline downloads — $1.99/month'))).toBe(false);
  });
});
