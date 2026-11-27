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

// ── open-vocabulary modifiers across field kinds (review round 2) ───────────────────────────
// Words and phrases deliberately chosen OUTSIDE any vocabulary in view-model.ts: each one narrows,
// scopes, qualifies or contradicts the base statement. A base quote that is restated with any of
// them added (before or after) must be withheld.
const OPEN_VOCAB = [
  'for a year', 'single payment', 'paid once', 'intro price', 'for members', 'with code SAVE', '(sale)', 'each user', '*',
  'for new customers', 'for a limited time', 'launch offer', 'twice', 'in arrears', 'if eligible', 'or later', 'except students',
  'while supplies last', 'subject to approval', 'in selected regions', 'excluding weekends', 'via phone only', 'at our discretion',
  'for premium members', 'when available', 'sometimes', 'usually', 'typically', 'in most cases', 'then free', 'plus extras',
  'expires soon', 'renewable', 'one payment only', 'promo', 'gift', 'for students', 'members only',
];
type Base = { name: string; quote: string; build: (q: string) => Offer; key: string };
const abs = { kind: 'absolute' as const, at: '2026-12-03T12:00:00Z' };
const optWith = (over: Parameters<typeof option>[1]) => offer({ options: [option('p', over)] });
const cancWith = (c: Partial<Offer['cancellation']>): Offer => { const o = offer({ options: [option('p')] }); return { ...o, cancellation: { ...o.cancellation, ...c } }; };
const naRef = (quote: string) => ({ kind: 'not_applicable' as const, refs: [{ evidenceId: 'ev_checkout', quote }] });
const BASES: Base[] = [
  { name: 'renewal', quote: 'then $119.88/year', key: 'option:p.recurring', build: (q) => optWith({ recurring: obs({ amount: money('USD', 11988n), period: { unit: 'calendar_year', n: 1 }, first: abs }, q) }) },
  { name: 'renewal auto', quote: 'renews automatically at $9.99/month', key: 'option:p.recurring', build: (q) => optWith({ recurring: obs({ amount: money('USD', 999n), period: { unit: 'calendar_month', n: 1 }, first: abs }, q) }) },
  { name: 'due now', quote: 'Due today: $9.99', key: 'option:p.dueNow', build: (q) => optWith({ dueNow: obs(money('USD', 999n), q) }) },
  { name: 'exit fee', quote: 'cancellation fee $25.00', key: 'option:p.exitFee', build: (q) => optWith({ exitFee: obs({ kind: 'fixed' as const, amount: money('USD', 2500n) }, q) }) },
  { name: 'renewal n/a', quote: 'Does not renew', key: 'option:p.recurring', build: (q) => optWith({ recurring: naRef(q) }) },
  { name: 'exit fee n/a', quote: 'There is no cancellation fee', key: 'option:p.exitFee', build: (q) => optWith({ exitFee: naRef(q) }) },
  { name: 'fixed n/a', quote: 'There are no other charges', key: 'option:p.fixedCharges', build: (q) => optWith({ fixedCharges: naRef(q) }) },
  { name: 'min term n/a', quote: 'There is no minimum term', key: 'option:p.minimumTermPeriods', build: (q) => optWith({ minimumTermPeriods: naRef(q) }) },
  { name: 'fees n/a', quote: 'Prices include taxes and delivery', key: 'option:p.extraFees', build: (q) => optWith({ extraFees: naRef(q) }) },
  { name: 'processing', quote: 'Cancellation requests are processed within 72 hours', key: 'cancellation.processing', build: (q) => cancWith({ processing: obs({ maxSec: '259200', maxClosed: true }, q) }) },
  { name: 'deadline', quote: 'cancel by 3 Dec 2026, 12:00 UTC', key: 'cancellation.cutoff', build: (q) => cancWith({ cutoff: obs(abs, q) }) },
  { name: 'effective request', quote: 'Cancellation takes effect at the time we receive your request', key: 'cancellation.effectiveOn', build: (q) => cancWith({ effectiveOn: obs<'request' | 'completion'>('request', q) }) },
  { name: 'effective completion', quote: 'Cancellation takes effect when processing is complete', key: 'cancellation.effectiveOn', build: (q) => cancWith({ effectiveOn: obs<'request' | 'completion'>('completion', q) }) },
  { name: 'access period end', quote: 'You keep access until the end of your trial or billing period', key: 'cancellation.accessEnd', build: (q) => cancWith({ accessEnd: obs<'on_request' | 'on_completion' | 'at_period_end'>('at_period_end', q) }) },
  { name: 'inclusivity', quote: 'cancel before your trial ends', key: 'cancellation.inclusivity', build: (q) => cancWith({ inclusivity: obs<'before' | 'at_or_before'>('before', q) }) },
];
const restated = (b: Base, q: string): string | null => plainLanguageView(b.build(q)).find((x) => x.key === b.key)?.paraphrase ?? null;

describe('F30 property: open-vocabulary modifiers on every field kind are never restated', () => {
  it('each base quote is restated as is (control)', () => {
    for (const b of BASES) expect(restated(b, b.quote), b.name).not.toBeNull();
  });
  it('any base quote with an open-vocabulary modifier (prefix, suffix, comma or parentheses) is withheld', () => {
    fc.assert(fc.property(fc.constantFrom(...BASES), fc.constantFrom(...OPEN_VOCAB), fc.nat(3), fc.subarray(OPEN_VOCAB, { maxLength: 2 }), (b, m, pos, more) => {
      const mod = [m, ...more].join(' ');
      const q = [`${b.quote} ${mod}`, `${mod} ${b.quote}`, `${b.quote}, ${mod}`, `${b.quote} (${mod})`][pos] ?? b.quote;
      expect(restated(b, q), `${b.name}: ${q}`).toBeNull();
    }), { numRuns: 3000, seed: 30_31 });
  });
});

// ── option labels and n/a extra fees (review round 3) ───────────────────────────────────────
// ("Monthly" is left out: it reads as a period, so in a yearly quote it is a conflicting figure, correctly withheld.)
const PLAN_WORDS = ['Annual', 'Basic', 'Standard', 'Premium', 'Pro', 'Starter'];
const LABEL_SCOPES = ['family', 'individual', 'unless upgraded', '(members only)', 'cancel anytime', 'for students', 'billed later', 'first box', 'gift', 'pay once', 'intro offer', 'limited edition', 'trial', 'no commitment'];
const labelledOffer = (label: string, over: Parameters<typeof option>[1]) => offer({ options: [option('p', { label, ...over })] });
const LABEL_BASES: { quote: string; key: string; over: (q: string) => Parameters<typeof option>[1] }[] = [
  { quote: 'then $119.88/year', key: 'option:p.recurring', over: (q) => ({ recurring: obs({ amount: money('USD', 11988n), period: { unit: 'calendar_year', n: 1 }, first: abs }, q) }) },
  { quote: 'Due today: $9.99', key: 'option:p.dueNow', over: (q) => ({ dueNow: obs(money('USD', 999n), q) }) },
  { quote: 'There is no cancellation fee', key: 'option:p.exitFee', over: (q) => ({ exitFee: naRef(q) }) },
];

describe('F30 property: option labels never exempt scope or condition words', () => {
  it('a label with a scope/condition word, echoed in the quote, is withheld; plan-name-only labels are exempt', () => {
    fc.assert(fc.property(fc.constantFrom(...LABEL_BASES), fc.subarray(PLAN_WORDS, { minLength: 1, maxLength: 2 }), fc.constantFrom(...LABEL_SCOPES), fc.boolean(), (b, plan, scope, before) => {
      const label = before ? `${scope} ${plan.join(' ')}` : `${plan.join(' ')} ${scope}`;
      const bad = plainLanguageView(labelledOffer(label, b.over(`${label}: ${b.quote}`))).find((x) => x.key === b.key)?.paraphrase ?? null;
      expect(bad, `${label}: ${b.quote}`).toBeNull();
      const okLabel = plan.join(' ');
      const ok = plainLanguageView(labelledOffer(okLabel, b.over(`${okLabel}: ${b.quote}`))).find((x) => x.key === b.key)?.paraphrase ?? null;
      expect(ok, `${okLabel}: ${b.quote}`).not.toBeNull();
    }), { numRuns: 1000, seed: 30_32 });
  });
});

describe('F30 property: n/a extra fees names exactly the included items the quote names', () => {
  const ITEMS = { tax: ['tax', 'taxes', 'VAT'], shipping: ['shipping'], delivery: ['delivery'], fees: ['fees'] } as const;
  type Item = keyof typeof ITEMS;
  it('tax-only, delivery-only, shipping-only, fees and combinations', () => {
    fc.assert(fc.property(fc.subarray(Object.keys(ITEMS) as Item[], { minLength: 1 }), fc.nat(), fc.nat(2), (items, k, tpl) => {
      const words = items.map((it, i) => ITEMS[it][(k + i) % ITEMS[it].length] ?? it);
      const list = words.length === 1 ? words[0] ?? '' : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`;
      const quote = [`Prices include ${list}`, `${list} included`, `All prices include ${list}`][tpl] ?? '';
      const para = plainLanguageView(offer({ options: [option('p', { extraFees: naRef(quote) })] })).find((x) => x.key === 'option:p.extraFees')?.paraphrase ?? null;
      expect(para, quote).not.toBeNull();
      if (para === null) return;
      // Independent oracle: each item noun appears iff the quote named it; never "other".
      for (const it of Object.keys(ITEMS) as Item[]) expect(para.toLowerCase().includes(it), `${quote} → ${para}`).toBe(items.includes(it));
      expect(para).not.toMatch(/other/i);
    }), { numRuns: 1000, seed: 30_33 });
  });
});

describe('F30 property: n/a extra fees, include-sentence vs other-sentence placement (round 4)', () => {
  const NOUNS = ['tax', 'shipping', 'delivery', 'fees', 'delivery fee', 'shipping fee'] as const;
  const naFees = (quote: string) => plainLanguageView(offer({ options: [option('p', { extraFees: naRef(quote) })] })).find((x) => x.key === 'option:p.extraFees')?.paraphrase ?? null;
  it('an item named outside an include-sentence, or with a negation/plus/extra inside it, is never restated', () => {
    fc.assert(fc.property(fc.subarray([...NOUNS], { minLength: 1, maxLength: 2 }), fc.subarray([...NOUNS], { minLength: 1, maxLength: 2 }), fc.nat(4), (inc, other, form) => {
      const list = (xs: readonly string[]) => xs.join(' and ');
      const quote = [
        `Prices include ${list(inc)}. ${list(other)}`,                // second sentence names items without "include"
        `${list(inc)} and ${list(other)}`,                            // no include-sentence at all
        `Prices include ${list(inc)}, not ${list(other)}`,            // negation in the include-sentence
        `Prices include ${list(inc)} plus ${list(other)}`,            // "plus"
        `Prices include ${list(inc)}; ${list(other)} extra`,          // second sentence, "extra"
      ][form] ?? '';
      expect(naFees(quote), quote).toBeNull();
    }), { numRuns: 1000, seed: 30_34 });
  });
  it('"delivery fee" / "shipping fee" in an include-sentence names that item only, never generic fees', () => {
    for (const n of ['delivery', 'shipping'] as const) {
      const p = naFees(`Price includes the ${n} fee`);
      expect(p).toBe(`${n === 'delivery' ? 'Delivery' : 'Shipping'} is included in the shown price.`);
    }
  });
});
