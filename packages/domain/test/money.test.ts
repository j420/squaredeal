import { describe, it, expect } from 'vitest';
import { money, addMoney, cmpMoney, fractionOf, formatMoney, parseAmountEnUS, CurrencyMismatchError, MoneySchema } from '../src/index.js';

describe('money', () => {
  it('adds exactly in minor units (oracle A: 999+2999+2999=6997)', () => {
    const t = [money('USD', 999n), money('USD', 2999n), money('USD', 2999n)].reduce(addMoney);
    expect(t).toEqual({ currency: 'USD', minor: '6997' });
    expect(formatMoney(t)).toBe('$69.97');
  });
  it('refuses cross-currency arithmetic', () => {
    expect(() => addMoney(money('USD', 1n), money('EUR', 1n))).toThrow(CurrencyMismatchError);
    expect(() => cmpMoney(money('USD', 1n), money('INR', 1n))).toThrow(CurrencyMismatchError);
  });
  it('rejects negative, fractional, float-ish and oversized minor strings', () => {
    for (const bad of ['-1', '1.5', '01', '1e3', '99999999999999999', '']) expect(MoneySchema.safeParse({ currency: 'USD', minor: bad }).success).toBe(false);
    expect(MoneySchema.safeParse({ currency: 'XYZ', minor: '1' }).success).toBe(false);
  });
  it('fraction with explicit rounding', () => {
    expect(fractionOf(money('USD', 2000n), 1n, 2n, 'floor').minor).toBe('1000');
    expect(fractionOf(money('USD', 999n), 1n, 2n, 'floor').minor).toBe('499');
    expect(fractionOf(money('USD', 999n), 1n, 2n, 'half_up').minor).toBe('500');
    expect(fractionOf(money('USD', 999n), 1n, 2n, 'ceil').minor).toBe('500');
  });
  it('parses unambiguous en-US amounts and abstains on ambiguous ones', () => {
    expect(parseAmountEnUS('$9.99', 'USD')).toEqual(money('USD', 999n));
    expect(parseAmountEnUS('$1,299.00', 'USD')).toEqual(money('USD', 129900n));
    expect(parseAmountEnUS('USD 119.88', 'USD')).toEqual(money('USD', 11988n));
    expect(parseAmountEnUS('$0.00', 'USD')).toEqual(money('USD', 0n));
    expect(parseAmountEnUS('1,299', 'USD')).toBeNull();
    expect(parseAmountEnUS('1.299,00', 'USD')).toBeNull();
    expect(parseAmountEnUS('$9.9', 'USD')).toBeNull();
    expect(parseAmountEnUS('free', 'USD')).toBeNull();
    expect(parseAmountEnUS('', 'USD')).toBeNull();
  });
  it('formats JPY (scale 0) and INR', () => {
    expect(formatMoney(money('JPY', 1200n))).toBe('JPY 1,200');
    expect(formatMoney(money('INR', 5n))).toBe('INR 0.05');
  });
});
