/**
 * Fictional invoice simulation (F43). Page CONTENT only, like scenarios.ts and account-flow.ts:
 * what a fictional merchant's invoice shows. It holds no evaluation outcome or grading label.
 *
 * Money is integer cents (bigint). The tax line is computed here from the stated rate with the
 * stated rounding (half up to the cent), so the page never shows an amount it did not compute
 * exactly. Dates come from the demo clock (UTC).
 *
 * URL fragment: #v=invoice&t=<YYYY-MM-DDTHH:MMZ>. Nothing in it leaves the browser.
 */
import { addMonths, currentClockMs, formatUtc, parseClock, toUrlValue } from './clock';
import { formatUsd, sumCents, type Cents } from './money';

export const INVOICE_MERCHANT = 'Fictional Stream Box';

export interface InvoiceLine { label: string; detail: string; cents: Cents }
export interface Invoice {
  number: string;
  issued: string;
  periodStart: string;
  periodEnd: string;
  lines: readonly InvoiceLine[];
  subtotal: Cents;
  /** Tax rate in basis points (1/100 of a percent), e.g. 825 = 8.25%. */
  taxBasisPoints: bigint;
  tax: Cents;
  total: Cents;
  paidWith: string;
  notes: readonly string[];
}

/**
 * Exact rate × amount in cents, rounded half up to the whole cent (amounts are never negative here).
 * bp = basis points: cents × bp / 10 000, rounded half up.
 */
export function taxHalfUp(cents: Cents, bp: bigint): Cents {
  if (cents < 0n || bp < 0n) throw new RangeError('negative amount or rate');
  return (cents * bp * 2n + 10_000n) / 20_000n;
}

/** "8.25%" from basis points, exact. */
export function formatRate(bp: bigint): string {
  const whole = bp / 100n, frac = bp % 100n;
  return frac === 0n ? `${whole}%` : `${whole}.${frac.toString().padStart(2, '0').replace(/0$/, '')}%`;
}

const LINES: readonly InvoiceLine[] = [
  { label: 'Stream Box Monthly', detail: 'Plan, 1 month', cents: 999n },
  { label: 'HD streaming', detail: 'Add-on, 1 month', cents: 200n },
];
const TAX_BP = 825n;

/** The invoice for the billing month that starts at the demo clock time. */
export function invoiceFor(clockMs: number): Invoice {
  const subtotal = sumCents(LINES.map((l) => l.cents));
  const tax = taxHalfUp(subtotal, TAX_BP);
  return {
    number: 'FSB-DEMO-0001',
    issued: formatUtc(clockMs),
    periodStart: formatUtc(clockMs),
    periodEnd: formatUtc(addMonths(clockMs, 1)),
    lines: LINES,
    subtotal,
    taxBasisPoints: TAX_BP,
    tax,
    total: subtotal + tax,
    paidWith: 'Demo card (no real card exists)',
    notes: [
      `Sales tax is ${formatRate(TAX_BP)} of the subtotal, rounded half up to the cent.`,
      'Prices are in US dollars (USD). All times and dates are in UTC.',
      'This is a fictional invoice on a demo page. No real products, payments or accounts exist.',
    ],
  };
}

export const money = formatUsd;

export const isInvoiceHash = (hash: string): boolean => new URLSearchParams(hash.replace(/^#/, '')).get('v') === 'invoice';

export interface InvoiceHash { clockMs: number; problems: string[] }
/** A link without a clock value starts at the current time (rounded down to the minute). */
export function parseInvoiceHash(hash: string, nowMs: number): InvoiceHash {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const t = p.get('t');
  if (t === null) return { clockMs: currentClockMs(nowMs), problems: [] };
  const ms = parseClock(t);
  return ms === null ? { clockMs: currentClockMs(nowMs), problems: ['clock'] } : { clockMs: ms, problems: [] };
}
export const toInvoiceHash = (clockMs: number): string => `#${new URLSearchParams({ v: 'invoice', t: toUrlValue(clockMs) }).toString()}`;
