/**
 * F30 property: over generated offers, a restatement's numbers and periods always equal the typed
 * fact's, or the restatement is not shown.
 *
 * Quotes come from a test-only grammar: a clean renderer (several surface forms per value), then
 * optionally (a) a single-value perturbation (amount, currency, period, count, "+ tax", double
 * negative) and/or (b) a meaning-changing modifier from a separate grammar (term length, intro
 * window, range, per-unit price, foreign-dollar prefix, delay, condition).
 *
 * Oracle (independent of the generator's labels and of the tokenizer): the finite set of every
 * string the clean renderer can produce for the typed fact. A quote in that set must be restated;
 * a quote outside it must be withheld. A shown restatement is checked against the domain formatter,
 * and says "automatically" only if the quote does. Synthetic only.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { formatMoney, money, type Currency, type Duration, type Offer } from '@sd/domain';
import { fmtPeriod, plainLanguageView } from '../src/index.js';
import { obs, offer, option } from '../../engine/test/fixtures.js';

type Kind = 'recurring' | 'fixedCharges';
type Per = { unit: 'calendar_day' | 'calendar_month' | 'calendar_year'; n: number };
type QF = { currency: Currency; minor: number; period: Per; count: number };
const SCALE: Record<Currency, number> = { USD: 2, EUR: 2, GBP: 2, INR: 2, JPY: 0 };
const SYM: Record<Currency, string> = { USD: '$', EUR: '€', GBP: '£', INR: '₹', JPY: '¥' };
const PERIODS: Per[] = [
  { unit: 'calendar_day', n: 1 }, { unit: 'calendar_day', n: 7 }, { unit: 'calendar_day', n: 14 },
  { unit: 'calendar_month', n: 1 }, { unit: 'calendar_month', n: 3 }, { unit: 'calendar_year', n: 1 },
];
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const AMOUNT_FORMS = 4, PERIOD_FORMS = 4, COUNT_FORMS = 2, LEADS = 2;

// ── clean grammar ─────────────────────────────────────────────────────────────────────────────
function digitsOf(c: Currency, minor: number, grouped: boolean): string {
  const s = SCALE[c];
  const whole = Math.floor(minor / 10 ** s);
  const frac = s === 0 ? '' : `.${String(minor % 10 ** s).padStart(s, '0')}`;
  return `${grouped ? whole.toLocaleString('en-US') : String(whole)}${frac}`;
}
const amountText = (c: Currency, minor: number, form: number): string =>
  (form >= 2 ? `${c} ` : SYM[c]) + digitsOf(c, minor, form % 2 === 1);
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
const LEAD = ['then ', 'renews automatically at '];

type Parts = { lead: string; count: string; amount: string; tax: string; per: string; neg: string };
function partsOf(kind: Kind, q: QF, af: number, pf: number, cf: number, lf: number): Parts {
  return { lead: kind === 'recurring' ? LEAD[lf % LEADS] ?? '' : '', count: countText(q.count, cf), amount: amountText(q.currency, q.minor, af), tax: '', per: periodText(q.period, pf), neg: '' };
}
const join = (kind: Kind, p: Parts): string => (kind === 'recurring'
  ? `${p.neg}${p.lead}${p.amount}${p.tax}${p.per}`
  : `${p.neg}${p.count} further boxes at ${p.amount}${p.tax} each,${p.per}`);

/** Independent oracle: every string the clean grammar can produce for this fact. */
function cleanSet(kind: Kind, f: QF): Set<string> {
  const out = new Set<string>();
  for (let af = 0; af < AMOUNT_FORMS; af++) for (let pf = 0; pf < PERIOD_FORMS; pf++) for (let cf = 0; cf < COUNT_FORMS; cf++) for (let lf = 0; lf < LEADS; lf++) {
    out.add(join(kind, partsOf(kind, f, af, pf, cf, lf)));
  }
  return out;
}

// ── perturbations (one value changed) ─────────────────────────────────────────────────────────
type Change = 'none' | 'amount' | 'currency' | 'period' | 'count' | 'tax' | 'double_negation';
function perturb(f: QF, c: Change, k: number): QF {
  switch (c) {
    case 'amount': return { ...f, minor: f.minor + 1 + (k % 500) };
    case 'currency': { const all: Currency[] = ['USD', 'EUR', 'GBP', 'JPY']; return { ...f, currency: all.filter((x) => x !== f.currency)[k % 3] ?? 'USD' }; }
    case 'period': { const o = PERIODS.filter((p) => p.unit !== f.period.unit || p.n !== f.period.n); return { ...f, period: o[k % o.length] ?? f.period }; }
    case 'count': return { ...f, count: f.count === 12 ? 11 : f.count + 1 };
    default: return f;
  }
}

// ── modifier grammar (meaning-changing additions) ─────────────────────────────────────────────
type Modifier = (p: Parts, q: QF, k: number) => Parts;
const UNITS = ['days', 'weeks', 'months', 'years'];
const MODIFIERS: Record<string, Modifier> = {
  term: (p, _q, k) => ({ ...p, per: `${p.per} for ${2 + (k % 5)} ${UNITS[k % 4] ?? 'years'}` }),
  intro: (p, _q, k) => ({ ...p, per: `${p.per} for the first ${2 + (k % 5)} ${UNITS[k % 4] ?? 'months'}` }),
  introSingular: (p, _q, k) => ({ ...p, per: `${p.per}, first ${['month', 'year', 'week'][k % 3] ?? 'year'} only` }),
  range: (p, q, k) => ({ ...p, amount: `${p.amount}${['-', '–', ' to '][k % 3] ?? '-'}${digitsOf(q.currency, q.minor + 100 + (k % 900), false)}` }),
  perUnit: (p, _q, k) => ({ ...p, per: `${[' per user', '/seat', ' per person', ' per device'][k % 4] ?? ''}${p.per}` }),
  foreignDollar: (p, q, k) => ({ ...p, amount: `${['A', 'CA', 'C', 'HK', 'NZ', 'S', 'NT'][k % 7] ?? 'A'}$${digitsOf(q.currency, q.minor, false)}` }),
  delay: (p, _q, k) => ({ ...p, per: `${p.per}${[` billed in ${2 + (k % 20)} days`, ` charged on day ${2 + (k % 20)}`, ` starting ${2 + (k % 5)} months later`][k % 3] ?? ''}` }),
  condition: (p, _q, k) => ({ ...p, per: `${p.per}${[' unless you switch plans', ' only if you pay yearly', ' except for students', ' after the trial ends', ' until you cancel or upgrade', ', manual renewal'][k % 6] ?? ''}` }),
};
const MOD_NAMES = ['', ...Object.keys(MODIFIERS)];

function quoteFor(kind: Kind, fact: QF, change: Change, mod: string, k: number, forms: number): string {
  const q = perturb(fact, change, k);
  let p = partsOf(kind, q, forms % AMOUNT_FORMS, (forms >> 2) % PERIOD_FORMS, (forms >> 4) % COUNT_FORMS, (forms >> 5) % LEADS);
  if (change === 'tax') p = { ...p, tax: ' + tax' };
  if (change === 'double_negation') p = { ...p, neg: 'This is not a non-renewing plan: ' };
  const m = MODIFIERS[mod];
  if (m) p = m(p, q, k);
  return join(kind, p);
}

const dur = (p: Per): Duration => ({ unit: p.unit, n: p.n }) as Duration;
const KEY = { recurring: 'option:p.recurring', fixedCharges: 'option:p.fixedCharges' } as const;
function build(kind: Kind, fact: QF, quote: string): Offer {
  const amount = money(fact.currency, BigInt(fact.minor));
  const first = { kind: 'after_purchase' as const, offset: dur(fact.period) };
  const o = kind === 'recurring'
    ? option('p', { recurring: obs({ amount, period: dur(fact.period), first }, quote) })
    : option('p', { fixedCharges: obs({ amount, count: fact.count, period: dur(fact.period), first }, quote) });
  return offer({ options: [o] });
}

const qfArb = fc.record({
  currency: fc.constantFrom<Currency>('USD', 'EUR', 'GBP', 'JPY'),
  minor: fc.integer({ min: 0, max: 9_999_999 }),
  period: fc.constantFrom(...PERIODS),
  count: fc.integer({ min: 1, max: 12 }),
});
const changeArb = fc.constantFrom<Change>('none', 'none', 'none', 'amount', 'currency', 'period', 'count', 'tax', 'double_negation');
const modArb = fc.constantFrom(...MOD_NAMES, '', '');

describe('F30 property: a shown restatement states exactly the fact; otherwise it is not shown', () => {
  it('generated offers: clean, singly-perturbed and modifier-extended quotes (independent oracle)', () => {
    let shown = 0, withheld = 0;
    fc.assert(fc.property(fc.constantFrom<Kind>('recurring', 'fixedCharges'), qfArb, changeArb, modArb, fc.nat(), fc.nat(63), (kind, fact, change, mod, k, forms) => {
      const quote = quoteFor(kind, fact, change, mod, k, forms);
      const it = plainLanguageView(build(kind, fact, quote)).find((x) => x.key === KEY[kind]);
      expect(it).toBeDefined();
      expect(it?.quotes.map((r) => r.quote)).toEqual([quote]); // the quote is preserved unchanged
      const para = it?.paraphrase ?? null;
      const states = cleanSet(kind, fact).has(quote);
      if (!states) { expect(para, quote).toBeNull(); withheld++; return; }
      expect(para, quote).not.toBeNull();
      if (para === null) return;
      shown++;
      // Independent check of the restatement against the typed fact (domain formatter, not the tokenizer).
      const amt = formatMoney(money(fact.currency, BigInt(fact.minor)));
      const per = fmtPeriod(dur(fact.period));
      expect(para).toContain(amt);
      expect(para).toContain(per);
      if (/automatic/i.test(para)) expect(quote).toMatch(/automatic/i);
      let rest = para.replace(amt, ' ').replace(per, ' ');
      if (kind === 'fixedCharges') {
        expect(para.startsWith(`${fact.count} more `)).toBe(true);
        rest = rest.replace(`${fact.count} more `, ' ');
      }
      expect(rest, para).not.toMatch(/\d/); // no other number
      expect(rest, para).not.toMatch(/\b(day|week|month|year)s?\b/); // no other period word
    }), { numRuns: 3000, seed: 30_30 });
    expect(shown).toBeGreaterThan(0);
    expect(withheld).toBeGreaterThan(0);
  });

  it('every modifier, applied to an otherwise clean quote, withholds the restatement', () => {
    const fact: QF = { currency: 'USD', minor: 11988, period: { unit: 'calendar_year', n: 1 }, count: 2 };
    for (const kind of ['recurring', 'fixedCharges'] as const) {
      for (const mod of Object.keys(MODIFIERS)) {
        for (let k = 0; k < 42; k++) {
          const quote = quoteFor(kind, fact, 'none', mod, k, k);
          expect(cleanSet(kind, fact).has(quote)).toBe(false);
          expect(plainLanguageView(build(kind, fact, quote)).find((x) => x.key === KEY[kind])?.paraphrase ?? null, `${mod}: ${quote}`).toBeNull();
        }
      }
    }
  });
});
