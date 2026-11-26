/**
 * Exact USD amounts as integer cents (bigint). No binary floats anywhere.
 * A local helper rather than @sd/domain: importing the domain barrel would pull its zod enums,
 * including engine decision-state names, into this public page bundle.
 */
export type Cents = bigint;

export function formatUsd(c: Cents): string {
  if (c < 0n) throw new RangeError('negative amount');
  const s = c.toString().padStart(3, '0');
  const whole = s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `$${whole}.${s.slice(-2)}`;
}

export const sumCents = (xs: readonly Cents[]): Cents => xs.reduce((a, b) => a + b, 0n);
