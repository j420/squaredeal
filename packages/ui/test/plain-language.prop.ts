/**
 * F30 property: over generated offers, a restatement's numbers and periods always equal the typed
 * fact's, or the restatement is not shown. Quotes are rendered by an independent test-only
 * renderer from "quote facts" that either equal the typed fact or differ from it in exactly one
 * way (amount, currency, period, count, an added "+ tax", or a double negative). Synthetic only.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { formatMoney, money, type Currency, type Duration, type Offer } from '@sd/domain';
import { fmtPeriod, plainLanguageView } from '../src/index.js';
import { obs, offer, option } from '../../engine/test/fixtures.js';

type Per = { unit: 'calendar_day' | 'calendar_month' | 'calendar_year'; n: number };
type QF = { currency: Currency; minor: number; period: Per; count: number };
const SCALE: Record<Currency, number> = { USD: 2, EUR: 2, GBP: 2, INR: 2, JPY: 0 };
const PERIODS: Per[] = [
  { unit: 'calendar_day', n: 1 }, { unit: 'calendar_day', n: 7 }, { unit: 'calendar_day', n: 14 },
  { unit: 'calendar_month', n: 1 }, { unit: 'calendar_month', n: 3 }, { unit: 'calendar_year', n: 1 },
];
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/** Independent renderer (not the UI's formatter): several surface forms per value. */
function amountText(c: Currency, minor: number, form: number): string {
  const s = SCALE[c];
  const whole = Math.floor(minor / 10 ** s);
  const frac = s === 0 ? '' : `.${String(minor % 10 ** s).padStart(s, '0')}`;
  const grouped = form % 2 === 1 ? whole.toLocaleString('en-US') : String(whole);
  const sym: Record<Currency, string> = { USD: '$', EUR: '€', GBP: '£', INR: '₹', JPY: '¥' };
  return form >= 2 ? `${c} ${grouped}${frac}` : `${sym[c]}${grouped}${frac}`;
}
function periodText(p: Per, form: number): string {
  const word = p.unit === 'calendar_day' ? 'day' : p.unit === 'calendar_month' ? 'month' : 'year';
  if (p.n === 1) return [`/${word}`, ` per ${word}`, ` every ${word}`, ` each ${word}`][form % 4] ?? '';
  if (p.unit === 'calendar_day' && p.n % 7 === 0) {
    const w = p.n / 7;
    return [w === 1 ? ' every week' : ` every ${w} weeks`, ` every ${p.n} days`, w === 1 ? ' weekly' : ` every ${WORDS[w] ?? w} weeks`, ` every ${p.n} days`][form % 4] ?? '';
  }
  return [` every ${p.n} ${word}s`, ` every ${WORDS[p.n] ?? p.n} ${word}s`][form % 2] ?? '';
}
const countText = (n: number, form: number): string => (form % 2 === 0 ? String(n) : WORDS[n] ?? String(n));

const qfArb = fc.record({
  currency: fc.constantFrom<Currency>('USD', 'EUR', 'GBP', 'JPY'),
  minor: fc.integer({ min: 0, max: 9_999_999 }),
  period: fc.constantFrom(...PERIODS),
  count: fc.integer({ min: 1, max: 12 }),
});
type Change = 'none' | 'amount' | 'currency' | 'period' | 'count' | 'tax' | 'double_negation';
const changeArb = fc.constantFrom<Change>('none', 'none', 'amount', 'currency', 'period', 'count', 'tax', 'double_negation');

function perturb(f: QF, c: Change, k: number): QF {
  switch (c) {
    case 'amount': return { ...f, minor: f.minor + 1 + (k % 500) };
    case 'currency': { const all: Currency[] = ['USD', 'EUR', 'GBP', 'JPY']; return { ...f, currency: all.filter((x) => x !== f.currency)[k % 3] ?? 'USD' }; }
    case 'period': { const o = PERIODS.filter((p) => p.unit !== f.period.unit || p.n !== f.period.n); return { ...f, period: o[k % o.length] ?? f.period }; }
    case 'count': return { ...f, count: f.count === 12 ? 11 : f.count + 1 };
    default: return f;
  }
}

const dur = (p: Per): Duration => ({ unit: p.unit, n: p.n }) as Duration;
const KEY = { recurring: 'option:p.recurring', fixedCharges: 'option:p.fixedCharges' } as const;

function build(kind: 'recurring' | 'fixedCharges', fact: QF, quote: string): Offer {
  const amount = money(fact.currency, BigInt(fact.minor));
  const first = { kind: 'after_purchase' as const, offset: dur(fact.period) };
  const o = kind === 'recurring'
    ? option('p', { recurring: obs({ amount, period: dur(fact.period), first }, quote) })
    : option('p', { fixedCharges: obs({ amount, count: fact.count, period: dur(fact.period), first }, quote) });
  return offer({ options: [o] });
}

function quoteFor(kind: 'recurring' | 'fixedCharges', q: QF, change: Change, form: number): string {
  const amt = amountText(q.currency, q.minor, form % 4);
  const tax = change === 'tax' ? ' + tax' : '';
  const neg = change === 'double_negation' ? 'This is not a non-renewing plan: ' : '';
  return kind === 'recurring'
    ? `${neg}then ${amt}${tax}${periodText(q.period, form >> 2)}`
    : `${neg}${countText(q.count, form >> 3)} further boxes at ${amt}${tax} each,${periodText(q.period, form >> 2)}`;
}

describe('F30 property: a shown restatement states exactly the fact; otherwise it is not shown', () => {
  it('generated offers (recurring and fixed series; matching and singly-perturbed quotes)', () => {
    let shown = 0;
    fc.assert(fc.property(fc.constantFrom<'recurring' | 'fixedCharges'>('recurring', 'fixedCharges'), qfArb, changeArb, fc.nat(), fc.nat(31), (kind, fact, change, k, form) => {
      const q = perturb(fact, change, k);
      const quote = quoteFor(kind, q, change, form);
      const it = plainLanguageView(build(kind, fact, quote)).find((x) => x.key === KEY[kind]);
      expect(it).toBeDefined();
      const para = it?.paraphrase ?? null;
      // The quote is always preserved unchanged.
      expect(it?.quotes.map((r) => r.quote)).toEqual([quote]);
      // A recurrence has no count, so a count change is not a difference for it.
      const differs = change !== 'none' && !(kind === 'recurring' && change === 'count');
      if (!differs) {
        // Every value the renderer can state is read exactly, so a matching quote is restated.
        expect(para, quote).not.toBeNull();
      } else {
        expect(para, `${change}: ${quote}`).toBeNull();
      }
      if (para !== null) {
        shown++;
        // Independent check of the restatement against the typed fact (domain formatter, not the tokenizer).
        const amt = formatMoney(money(fact.currency, BigInt(fact.minor)));
        const per = fmtPeriod(dur(fact.period));
        expect(para).toContain(amt);
        expect(para).toContain(per);
        let rest = para.replace(amt, ' ').replace(per, ' ');
        if (kind === 'fixedCharges') {
          expect(para.startsWith(`${fact.count} more `)).toBe(true);
          rest = rest.replace(`${fact.count} more `, ' ');
        }
        expect(rest, para).not.toMatch(/\d/); // no other number
        expect(rest, para).not.toMatch(/\b(day|week|month|year)s?\b/); // no other period word
      }
    }), { numRuns: 1000, seed: 30_30 });
    expect(shown).toBeGreaterThan(0);
  });
});
