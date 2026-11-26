/**
 * Exact money. Amounts are non-negative integer minor units (ADR / REVIEW §3.4);
 * direction lives in CashFlow.kind, never in the sign. Never uses binary floats.
 */
import { z } from 'zod';

/** Supported ISO 4217 currencies and their minor-unit scale. Unknown currency fails closed. */
export const CURRENCY_SCALE = { USD: 2, EUR: 2, GBP: 2, INR: 2, JPY: 0 } as const;
export type Currency = keyof typeof CURRENCY_SCALE;
export const CurrencySchema = z.enum(Object.keys(CURRENCY_SCALE) as [Currency, ...Currency[]]);

export const MINOR_RE = /^(0|[1-9][0-9]{0,15})$/; // ≤ 10^16 minor units: overflow guard
export const MoneySchema = z.strictObject({ currency: CurrencySchema, minor: z.string().regex(MINOR_RE) });
export type Money = z.infer<typeof MoneySchema>;

export class CurrencyMismatchError extends Error {
  constructor(a: Currency, b: Currency) { super(`currency mismatch: ${a} vs ${b}`); this.name = 'CurrencyMismatchError'; }
}

export function money(currency: Currency, minor: bigint | string): Money {
  const s = typeof minor === 'bigint' ? minor.toString() : minor;
  if (!MINOR_RE.test(s)) throw new RangeError(`invalid minor amount: ${s}`);
  return { currency, minor: s };
}
export const minorOf = (m: Money): bigint => BigInt(m.minor);
function same(a: Money, b: Money): void { if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency); }
export function addMoney(a: Money, b: Money): Money { same(a, b); return money(a.currency, minorOf(a) + minorOf(b)); }
export function cmpMoney(a: Money, b: Money): -1 | 0 | 1 { same(a, b); const d = minorOf(a) - minorOf(b); return d < 0n ? -1 : d > 0n ? 1 : 0; }
export const zero = (c: Currency): Money => money(c, 0n);
export function mulMoney(a: Money, k: bigint): Money { if (k < 0n) throw new RangeError('negative multiplier'); return money(a.currency, minorOf(a) * k); }

export type Rounding = 'half_up' | 'floor' | 'ceil';
/** a * num / den with explicit rounding. Used for remaining-fraction exit fees. */
export function fractionOf(a: Money, num: bigint, den: bigint, rounding: Rounding): Money {
  if (den <= 0n || num < 0n) throw new RangeError('invalid fraction');
  const n = minorOf(a) * num;
  const q = n / den, r = n % den;
  let out = q;
  if (r !== 0n) { if (rounding === 'ceil') out = q + 1n; else if (rounding === 'half_up' && r * 2n >= den) out = q + 1n; }
  return money(a.currency, out);
}

/** Display only. Never parse this back. */
export function formatMoney(m: Money): string {
  const scale = CURRENCY_SCALE[m.currency];
  const v = minorOf(m);
  const sym = m.currency === 'USD' ? '$' : m.currency + ' ';
  const group = (d: string): string => d.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (scale === 0) return `${sym}${group(v.toString())}`;
  const s = v.toString().padStart(scale + 1, '0');
  return `${sym}${group(s.slice(0, -scale))}.${s.slice(-scale)}`;
}

/**
 * Strict en-US amount parser for rendered text ("$9.99", "$1,299.00", "USD 29.99").
 * Rejects ambiguous forms: grouping without decimals ("1,299"), wrong decimal count,
 * other locales' separators. Returns null instead of guessing.
 */
export function parseAmountEnUS(text: string, currency: Currency): Money | null {
  const scale = CURRENCY_SCALE[currency];
  const t = text.trim().replace(/^(US\$|\$|USD\s?)/, '').trim();
  const grouped = /^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/;
  const plain = /^\d+(\.\d+)?$/;
  if (!grouped.test(t) && !plain.test(t)) return null;
  const [intPart = '', frac] = t.split('.');
  if (grouped.test(t) && frac === undefined) return null; // "1,299": ambiguous across locales
  if (frac !== undefined && frac.length !== scale) return null;
  if (scale > 0 && frac === undefined && intPart.length > 1 && intPart.startsWith('0')) return null;
  const digits = intPart.replace(/,/g, '') + (frac ?? '0'.repeat(scale));
  const normalized = digits.replace(/^0+(?=\d)/, '');
  return MINOR_RE.test(normalized) ? money(currency, normalized) : null;
}
