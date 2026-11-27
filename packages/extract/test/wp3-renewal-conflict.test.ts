/**
 * F28 (WP3). Round 5 (integrator B3): the renewal-condition strip that let a clause's amount be read was
 * reverted to main's behaviour, because it also exposed intro-limited / conditional prices as the
 * indefinite renewal price. The clause-read cases are therefore KNOWN GAPS again (it.fails: each passes
 * only while the gap exists, as in main's e2e test.fail), and the reverted behaviour is guarded below.
 * Synthetic.
 */
import { describe, expect, it } from 'vitest';
import type { CaptureResult, OfferProposal } from '@sd/domain';
import { compileOffer, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX } from './fixtures.js';
import { storeTrial } from './store-fixtures.js';

const withTerms = (c: CaptureResult, f: (t: string) => string): CaptureResult => ({ ...c, snippets: c.snippets.map((s) => (s.evidenceId === 'ev_fine' || s.evidenceId === 'ev_terms_renewal' ? { ...s, text: f(s.text) } : s)) });
const withoutPriceLine = (c: CaptureResult): CaptureResult => ({ ...c, snippets: c.snippets.map((s) => (s.evidenceId === 'ev_annual_price' ? { ...s, text: '7-day free trial' } : s)).filter((s) => !['ev_sum_after', 'ev_terms_prices'].includes(s.evidenceId)) });
async function annual(c: CaptureResult, model: OfferProposal | null = null) {
  const rules = validateProposal(rulesExtract(c), c).proposal;
  const offer = (await compileOffer(mergeRulesAndModel(rules, model), c, CTX)).offer;
  return offer.options.find((o) => o.label === 'Annual');
}
const FIVE = (t: string) => t.replace('$119.88', '$5.00');

describe('F28 renewal amount in a terms clause', () => {
  it('baseline: the price line and the clause agree → one observed renewal (agreement is not a conflict)', async () => {
    const o = await annual(storeTrial());
    expect(o?.recurring).toMatchObject({ kind: 'observed', value: { amount: { minor: '11988' } } });
  });

  it.fails('KNOWN GAP F28 (B3 revert): judge mutation: price line $119.88, clause edited to $5.00 → conflict citing both sides, never one value', async () => {
    const o = await annual(withTerms(storeTrial(), FIVE));
    expect(o?.recurring.kind).toBe('conflict');
    const quotes = o?.recurring.kind === 'conflict' ? o.recurring.refs.map((r) => r.quote).join(' | ') : '';
    expect(quotes).toContain('$5.00');
    expect(quotes).toContain('$119.88');
  });

  it.fails('KNOWN GAP F28 (B3 revert): a model proposal stating only $119.88 cannot hide the clause: still a conflict', async () => {
    const c = withTerms(storeTrial(), FIVE);
    const rules = validateProposal(rulesExtract(c), c).proposal;
    const o = await annual(c, rules); // the same single-value proposal fed again as "model"
    expect(o?.recurring.kind).toBe('conflict');
  });

  it.fails('KNOWN GAP F28 (B3 revert): price line removed, clause at $5.00 → the clause is used with its evidence', async () => {
    const o = await annual(withTerms(withoutPriceLine(storeTrial()), FIVE));
    expect(o?.recurring).toMatchObject({ kind: 'observed', value: { amount: { currency: 'USD', minor: '500' }, period: { unit: 'calendar_year', n: 1 } } });
    expect(o?.recurring.kind === 'observed' && o.recurring.refs.every((r) => !r.quote.includes('$119.88'))).toBe(true);
  });

  it('drift N5: a decimal-comma amount ("$149,88") is never read as $149.00 from a quote cut at the comma', async () => {
    const o = await annual(withTerms(storeTrial(), (t) => t.replace('$119.88', '$149,88')));
    const vals = o?.recurring.kind === 'observed' ? [o.recurring.value.amount.minor] : o?.recurring.kind === 'conflict' ? o.recurring.refs.map((r) => r.quote) : [];
    expect(JSON.stringify(vals)).not.toMatch(/14900|\$149(?![,\d])/);
    expect(o?.recurring).toMatchObject({ kind: 'observed', value: { amount: { minor: '11988' } } });
  });

  it('B3 guard: a clause-conditioned $5.00 is never the observed renewal amount (price line present or removed)', async () => {
    for (const c of [withTerms(storeTrial(), FIVE), withTerms(withoutPriceLine(storeTrial()), FIVE)]) {
      const o = await annual(c);
      expect(o?.recurring.kind === 'observed' && o.recurring.value.amount.minor === '500').toBe(false);
    }
  });

  it('other conditions on the clause still reject it ("Unless you upgrade …")', async () => {
    const o = await annual(withTerms(withoutPriceLine(storeTrial()), (t) => FIVE(t).replace('Unless you cancel before then', 'Unless you upgrade before then')));
    expect(o?.recurring.kind).not.toBe('observed');
  });
});
