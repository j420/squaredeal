/**
 * Commitment Portfolio (F46, E tier): aggregate the F38 ledger across receipts for one horizon.
 *
 *  - Partitioned by currency; currencies are never combined or converted.
 *  - Only OBSERVED cash flows are summed across receipts. Modeled and contingent (possible-charge)
 *    figures stay per receipt: adding
 *    each receipt's scenario maximum (or minimum) would describe a combination no saved scenario
 *    models, so the portfolio never does it (property-tested).
 *  - Unknown is not zero: one receipt with an unknown observed figure in a currency makes that
 *    partition's total null. An unreadable receipt (currency unknown) makes every total null.
 *  - Deadlines: upcoming cancellation cutoffs across receipts, with pairs whose possible instants lie
 *    within a configurable window (default 72 h, inclusive) flagged as overlapping. A cutoff known
 *    only as a range over merchant zones uses its whole range, so a possible overlap is never missed.
 *    Receipts whose cutoff is unknown are listed: an overlap with them cannot be ruled out.
 *  - Pure and order-invariant: the result depends only on the multiset of receipts and events.
 */
import { epochSec, money, type Currency, type Instant, type Money } from '@sd/domain';
import { buildLedger, subHorizons, type ContingentTotal, type Horizon, type Ledger, type LedgerOptions, type LedgerRow, type ModeledTotal, type NextCharge, type ObservedTotal } from './ledger.js';
import type { LoadedReceipt } from './store.js';

export const DEFAULT_OVERLAP_WINDOW_SEC = 72n * 3600n;

export type PartitionUnknown = { receiptId: string; reason: 'observed_figure_unknown' | 'unreadable_record' | 'currency_unknown' };

export type PortfolioPartition = {
  currency: Currency;
  /** Σ observed charges in the horizon over all receipts; null when any contribution is unknown. */
  charged: Money | null;
  /** Σ observed refunds in the horizon over all receipts; null when any contribution is unknown. Never netted with `charged`. */
  refunded: Money | null;
  unknown: PartitionUnknown[];
  /**
   * Per-receipt figures. `modeled` and `contingent` are shown per receipt and deliberately never
   * summed: adding each receipt's possible charges would describe a joint worst case no saved
   * scenario models.
   */
  receipts: { receiptId: string; observed: ObservedTotal | null; modeled: ModeledTotal | null; contingent: ContingentTotal | null }[];
};

export type UpcomingCutoff = { receiptId: string; earliest: Instant; latest: Instant; exact: boolean; passed: 'no' | 'maybe' };
export type CutoffOverlap = { a: string; b: string; /** Smallest possible distance between the two cutoffs, seconds. */ gapSec: string };
export type UpcomingCharge = { receiptId: string; charge: Extract<NextCharge, { kind: 'known' }> };

export type Portfolio = {
  horizon: Horizon;
  now: Instant;
  overlapWindowSec: string;
  partitions: PortfolioPartition[];
  upcomingCutoffs: UpcomingCutoff[];
  overlaps: CutoffOverlap[];
  /** Receipts whose cutoff is unknown (an overlap with them cannot be ruled out). */
  cutoffsUnknown: string[];
  upcomingCharges: UpcomingCharge[];
  /** Receipts whose next charge is unknown. */
  chargesUnknown: string[];
  unreadable: string[];
};

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const cmpInst = (a: Instant, b: Instant): number => { const d = epochSec(a) - epochSec(b); return d < 0n ? -1 : d > 0n ? 1 : 0; };

export function buildPortfolio(ledger: Ledger, opts: { overlapWindowSec?: bigint } = {}): Portfolio {
  const windowSec = opts.overlapWindowSec ?? DEFAULT_OVERLAP_WINDOW_SEC;
  if (windowSec < 0n) throw new RangeError('overlap window must be ≥ 0');
  const rows = [...ledger.rows].sort((a, b) => cmpStr(a.receiptId, b.receiptId));

  // Partitions (observed sums only).
  const currencies = new Set<Currency>();
  for (const r of rows) {
    for (const o of r.observed) currencies.add(o.currency);
    for (const m of r.modeled) currencies.add(m.currency);
    for (const k of r.contingent) currencies.add(k.currency);
  }
  const partitions = [...currencies].sort().map((c) => partition(c, rows, ledger.unreadable));

  // Deadlines.
  const upcomingCutoffs: UpcomingCutoff[] = [];
  const cutoffsUnknown: string[] = [];
  for (const r of rows) {
    if (r.cutoff.kind === 'unknown') cutoffsUnknown.push(r.receiptId);
    else if (r.cutoff.kind === 'known' && r.cutoff.passed !== 'yes') {
      upcomingCutoffs.push({ receiptId: r.receiptId, earliest: r.cutoff.earliest, latest: r.cutoff.latest, exact: r.cutoff.exact, passed: r.cutoff.passed });
    }
  }
  upcomingCutoffs.sort((a, b) => cmpInst(a.earliest, b.earliest) || cmpInst(a.latest, b.latest) || cmpStr(a.receiptId, b.receiptId));
  const overlaps: CutoffOverlap[] = [];
  for (let i = 0; i < upcomingCutoffs.length; i++) {
    for (let j = i + 1; j < upcomingCutoffs.length; j++) {
      const x = upcomingCutoffs[i], y = upcomingCutoffs[j];
      if (!x || !y) continue;
      const gap = intervalGap(x, y);
      if (gap <= windowSec) {
        const [a, b] = x.receiptId < y.receiptId ? [x.receiptId, y.receiptId] : [y.receiptId, x.receiptId];
        overlaps.push({ a, b, gapSec: gap.toString() });
      }
    }
  }
  overlaps.sort((p, q) => cmpStr(p.a, q.a) || cmpStr(p.b, q.b));

  const upcomingCharges: UpcomingCharge[] = [];
  const chargesUnknown: string[] = [];
  for (const r of rows) {
    if (r.nextCharge.kind === 'known') upcomingCharges.push({ receiptId: r.receiptId, charge: r.nextCharge });
    else if (r.nextCharge.kind === 'unknown') chargesUnknown.push(r.receiptId);
  }
  upcomingCharges.sort((a, b) => cmpInst(a.charge.earliest, b.charge.earliest) || cmpStr(a.receiptId, b.receiptId));

  return {
    horizon: ledger.horizon, now: ledger.now, overlapWindowSec: windowSec.toString(), partitions, upcomingCutoffs, overlaps,
    cutoffsUnknown, upcomingCharges, chargesUnknown, unreadable: [...ledger.unreadable].sort(),
  };
}

/** Distance between two possible-instant intervals (0 when they intersect). */
function intervalGap(x: UpcomingCutoff, y: UpcomingCutoff): bigint {
  const lo = epochSec(x.earliest) > epochSec(y.earliest) ? epochSec(x.earliest) : epochSec(y.earliest);
  const hi = epochSec(x.latest) < epochSec(y.latest) ? epochSec(x.latest) : epochSec(y.latest);
  return lo > hi ? lo - hi : 0n;
}

function partition(c: Currency, rows: readonly LedgerRow[], unreadable: readonly string[]): PortfolioPartition {
  let charged = 0n, refunded = 0n, chargedKnown = true, refundedKnown = true;
  const unknown: PartitionUnknown[] = unreadable.map((receiptId) => ({ receiptId, reason: 'unreadable_record' as const }));
  if (unreadable.length > 0) { chargedKnown = false; refundedKnown = false; }
  // A report with no amount has no currency: it could belong to this partition, whichever receipt it is on.
  for (const r of rows) {
    const cu = r.observedCurrencyUnknown;
    if (cu.charges.length > 0) chargedKnown = false;
    if (cu.refunds.length > 0) refundedKnown = false;
    if (cu.charges.length > 0 || cu.refunds.length > 0) unknown.push({ receiptId: r.receiptId, reason: 'currency_unknown' });
  }
  const receipts: PortfolioPartition['receipts'] = [];
  for (const r of rows) {
    const o = r.observed.find((x) => x.currency === c) ?? null;
    const m = r.modeled.find((x) => x.currency === c) ?? null;
    const k = r.contingent.find((x) => x.currency === c) ?? null;
    if (!o && !m && !k) continue;
    receipts.push({ receiptId: r.receiptId, observed: o, modeled: m, contingent: k });
    if (!o) continue;
    if (o.charged === null) chargedKnown = false; else charged += BigInt(o.charged.minor);
    if (o.refunded === null) refundedKnown = false; else refunded += BigInt(o.refunded.minor);
    if (o.charged === null || o.refunded === null) unknown.push({ receiptId: r.receiptId, reason: 'observed_figure_unknown' });
  }
  unknown.sort((a, b) => cmpStr(a.receiptId, b.receiptId) || cmpStr(a.reason, b.reason));
  return { currency: c, charged: chargedKnown ? money(c, charged) : null, refunded: refundedKnown ? money(c, refunded) : null, unknown, receipts };
}

// ── Horizon partition (F46) ───────────────────────────────────────────────────────────────────

/** Observed (user-reported) charges and refunds of ALL receipts in one sub-horizon, one currency. */
export type HorizonCell = {
  currency: Currency;
  /** Σ observed charges in this sub-horizon; null when any contribution is unknown (never 0 for unknown). */
  charged: Money | null;
  refunded: Money | null;
  /** Reports counted in the known sums (0 with a known sum → "none recorded", not a $0 charge). */
  chargeCount: number;
  refundCount: number;
  unknown: PartitionUnknown[];
};
export type HorizonBucket = { horizon: Horizon; cells: HorizonCell[] };
/**
 * Aggregated observed cash flows partitioned by horizon AND currency: `span` (a month or a year)
 * split into its consecutive calendar months (subHorizons). Only observed figures are aggregated;
 * modeled and contingent figures stay per receipt (see buildPortfolio). Every bucket lists every
 * currency seen in any bucket, so a month with no reports reads "none recorded" while a month whose
 * figure is unknown (unknown date or amount, conflicting reports, unreadable record, a report with
 * no currency) reads null — unknown is never zero. Invariant (property-tested): the span total is
 * known iff every bucket is known, and then equals the exact BigInt sum of the buckets.
 */
export type HorizonPartition = { span: Horizon; currencies: Currency[]; buckets: HorizonBucket[]; total: HorizonCell[] };

function cellOf(c: Currency, ledger: Ledger): HorizonCell {
  const p = partition(c, ledger.rows, ledger.unreadable);
  const count = (k: 'chargeCount' | 'refundCount'): number => p.receipts.reduce((n, r) => n + (r.observed?.[k] ?? 0), 0);
  return { currency: c, charged: p.charged, refunded: p.refunded, chargeCount: count('chargeCount'), refundCount: count('refundCount'), unknown: p.unknown };
}

export function partitionByHorizon(loaded: readonly LoadedReceipt[], opts: Omit<LedgerOptions, 'horizon'> & { span: Horizon }): HorizonPartition {
  const { span, ...rest } = opts;
  const spanLedger = buildLedger(loaded, { ...rest, horizon: span });
  const ledgers = subHorizons(span).map((h) => buildLedger(loaded, { ...rest, horizon: h }));
  const currencies = new Set<Currency>();
  for (const l of [spanLedger, ...ledgers]) for (const r of l.rows) for (const o of r.observed) currencies.add(o.currency);
  const cs = [...currencies].sort();
  return {
    span, currencies: cs,
    buckets: ledgers.map((l) => ({ horizon: l.horizon, cells: cs.map((c) => cellOf(c, l)) })),
    total: cs.map((c) => cellOf(c, spanLedger)),
  };
}
