/**
 * My Subscriptions ledger (F38, E tier). A pure, local view over saved receipts and their event
 * logs: per receipt, the next known modeled charge, the cancellation cutoff, and — for one horizon
 * (a calendar month or year in an explicit display zone) — the modeled total next to the observed
 * total, partitioned by currency. No network, no AI, no clock: `now` is passed in.
 *
 * Rules (REVIEW §3, IMPLEMENTATION_PLAN money/time semantics):
 *  - Status and the set of observed events come from deriveStatus (status.ts): duplicates and
 *    out-of-order events collapse there, superseded events are excluded, conflicting reports
 *    support no figure.
 *  - Money is BigInt over integer minor units with an explicit currency. Currencies are never
 *    combined or converted: every total is per currency.
 *  - Unknown is not zero. An observed charge with an unknown amount, an unknown date (its horizon
 *    membership is unknown) or conflicting reports makes that currency's observed total null.
 *  - Modeled figures come only from the saved decision worlds. A stale/unavailable decision, an
 *    incomplete model, a horizon beyond the saved period, or a possible charge with an unknown amount
 *    make the modeled figure unknown. Several worlds give a per-receipt range, never a single value
 *    chosen for the user. Modeled figures are never added across receipts (portfolio.ts).
 *  - Times: the cancellation cutoff uses the earliest instant over every possible merchant zone
 *    when the zone is not evidenced (zone.ts, review H-1). Saved world instants were computed in the
 *    decision zone; without an evidenced zone each is treated as uncertain by ±ZONE_SHIFT_SEC.
 *  - Everything here is what the user saved or reported. Nothing is a merchant-side status.
 */
import { Temporal, epochSec, instantFromEpochSec, money, type Currency, type Instant, type Money, type ReceiptStatusFlag } from '@sd/domain';
import { ReceiptRecordSchema, type ReceiptRecord } from './receipt.js';
import { deriveStatus, type DerivedStatus, type TimelineEntry } from './status.js';
import { computeReminder, reminderInputFromReceipt } from './ics.js';
import { resolveTimeRef } from './zone.js';
import { canonicalJson } from './util.js';
import type { LoadedReceipt, RecordStore } from './store.js';

/**
 * How far a calendar-derived instant can move between the decision's computing zone and the real
 * merchant zone: UTC−12…UTC+14 is 26 h, plus 1 h for daylight-saving transitions.
 */
export const ZONE_SHIFT_SEC = 27n * 3600n;
const EPOCH: Instant = '1970-01-01T00:00:00Z';

// ── Horizons ─────────────────────────────────────────────────────────────────────────────────

export type HorizonKind = 'month' | 'year';
/** Half-open window [start, end) for one calendar month or year in `zone`. */
export type Horizon = { kind: HorizonKind; start: Instant; end: Instant; zone: string; year: number; month: number | null };

const toInstant = (z: Temporal.ZonedDateTime): Instant => z.toInstant().toString({ smallestUnit: 'second' });

/** The calendar month or year containing `now`, in an explicit display zone. */
export function horizonAt(kind: HorizonKind, now: Instant, zone: string): Horizon {
  const z = Temporal.Instant.from(now).toZonedDateTimeISO(zone);
  return horizonOf(kind, z.year, kind === 'month' ? z.month : null, zone);
}

/** The horizon `delta` months/years after `h` (negative = earlier). */
export function shiftHorizon(h: Horizon, delta: number): Horizon {
  if (!Number.isInteger(delta)) throw new RangeError('delta must be an integer');
  if (h.kind === 'year') return horizonOf('year', h.year + delta, null, h.zone);
  const d = Temporal.PlainYearMonth.from({ year: h.year, month: h.month ?? 1 }).add({ months: delta });
  return horizonOf('month', d.year, d.month, h.zone);
}

function horizonOf(kind: HorizonKind, year: number, month: number | null, zone: string): Horizon {
  const first = Temporal.PlainDate.from({ year, month: kind === 'month' ? (month ?? 1) : 1, day: 1 }, { overflow: 'reject' });
  const next = kind === 'month' ? first.add({ months: 1 }) : first.add({ years: 1 });
  return {
    kind, year, month: kind === 'month' ? first.month : null, zone,
    start: toInstant(first.toZonedDateTime({ timeZone: zone })), end: toInstant(next.toZonedDateTime({ timeZone: zone })),
  };
}

// ── Row types ────────────────────────────────────────────────────────────────────────────────

export type NextChargeUnknown =
  | 'no_saved_model' | 'saved_terms_incomplete' | 'saved_scenarios_differ' | 'possible_charge_not_certain' | 'beyond_saved_period';
export type NextCharge =
  /** `at` is the modeled instant; [earliest, latest] widens it when the merchant zone was not evidenced. */
  | { kind: 'known'; at: Instant; earliest: Instant; latest: Instant; exact: boolean; amount: Money }
  /** The saved model has no further charge before `until` (the end of the period the user asked to check). */
  | { kind: 'none_in_saved_period'; until: Instant }
  | { kind: 'unknown'; reason: NextChargeUnknown };

export type CutoffUnknown = 'not_stated' | 'several_readings' | 'conflicting';
export type Cutoff =
  | {
    kind: 'known';
    /** Earliest possible cutoff over every merchant zone (equal to `latest` when exact). Safe for planning. */
    earliest: Instant;
    latest: Instant;
    exact: boolean;
    /** Latest request time that still counts by the saved terms (cutoff − processing − strictness); null if processing is unknown. */
    latestSafeRequest: Instant | null;
    passed: 'no' | 'maybe' | 'yes';
  }
  /** The saved page said there is no cancellation cutoff. */
  | { kind: 'none' }
  | { kind: 'unknown'; reason: CutoffUnknown };

export type ObservedUnknown = 'amount_unknown' | 'date_unknown' | 'conflicting_reports' | 'currency_unknown';
/**
 * Reports with no amount carry no currency either. Their reasons are listed here and they make every
 * currency's figure of this row null (and, in the portfolio, every partition): they could be in any currency.
 */
export type ObservedCurrencyUnknown = { charges: ObservedUnknown[]; refunds: ObservedUnknown[] };
/** Observed charges and refunds inside the horizon, one currency. Never netted (Money is non-negative). */
export type ObservedTotal = {
  currency: Currency;
  charged: Money | null;
  refunded: Money | null;
  chargeCount: number;
  refundCount: number;
  /** Why `charged` or `refunded` is null (sorted, unique). */
  unknown: ObservedUnknown[];
};

export type ModeledUnknown = 'no_saved_model' | 'saved_terms_incomplete' | 'outside_saved_period' | 'possible_charge_amount_unknown';
/** Charges the saved model puts inside the horizon, one currency, for this receipt only. */
export type ModeledTotal =
  | { currency: Currency; kind: 'exact'; amount: Money }
  /** The saved scenarios (or an uncertain instant/possible charge) disagree: lowest and highest. */
  | { currency: Currency; kind: 'range'; lo: Money; hi: Money }
  | { currency: Currency; kind: 'unknown'; reasons: ModeledUnknown[] };

/**
 * The contingent stream of one receipt (F46): charges the saved model names as POSSIBLE inside the
 * horizon (each depends on a term the page left open). Shown per receipt as a range from zero —
 * any of them may not happen — and never added across receipts or into a joint maximum.
 * `complete: false` means other saved terms were unclear too, so `hi` is not an upper limit.
 */
export type ContingentTotal =
  | { currency: Currency; kind: 'range'; lo: Money; hi: Money; /** Most possible charges in one saved scenario. */ count: number; complete: boolean }
  | { currency: Currency; kind: 'unknown'; reasons: ModeledUnknown[] };

export type LedgerRow = {
  receiptId: string;
  /** Untrusted display text chosen by the user. */
  merchantLabel: string;
  planLabel: string;
  currency: Currency;
  purchaseAt: Instant;
  flags: ReceiptStatusFlag[];
  /** Reports in the user's own log (labelled for display as reports, never as merchant status). */
  reported: { cancelRequest: boolean; cancelConfirmationSeen: boolean };
  nextCharge: NextCharge;
  cutoff: Cutoff;
  observed: ObservedTotal[];
  observedCurrencyUnknown: ObservedCurrencyUnknown;
  modeled: ModeledTotal[];
  /** Possible (contingent) charges in the horizon, per currency; per receipt only. */
  contingent: ContingentTotal[];
};

export type Ledger = {
  horizon: Horizon;
  now: Instant;
  rows: LedgerRow[];
  /** Receipt ids that could not be read or disagree with another copy: their figures are unknown. */
  unreadable: string[];
};

// ── Per-receipt derivations ──────────────────────────────────────────────────────────────────

const det = <T>(f: { kind: string; value?: T }): boolean => f.kind === 'observed' || f.kind === 'derived';
const noModel = (r: ReceiptRecord): boolean => r.decision.worlds.length === 0 || r.decision.state === 'STALE' || r.decision.state === 'UNAVAILABLE';
const shiftOf = (r: ReceiptRecord): bigint => (r.decision.zoneEvidenced ? 0n : ZONE_SHIFT_SEC);

/** The next non-zero modeled charge after `now`, agreed by every saved scenario; otherwise unknown with the reason. */
export function nextKnownCharge(r: ReceiptRecord, now: Instant): NextCharge {
  if (noModel(r)) return { kind: 'unknown', reason: 'no_saved_model' };
  if (!r.decision.coverageComplete) return { kind: 'unknown', reason: 'saved_terms_incomplete' };
  const nowS = epochSec(now), endS = epochSec(r.intent.horizonEnd), shift = shiftOf(r);
  if (nowS >= endS) return { kind: 'unknown', reason: 'beyond_saved_period' };
  type W = { at: bigint; amount: Money } | 'none' | 'uncertain' | 'mixed';
  const perWorld: W[] = r.decision.worlds.map((w) => {
    // A $0 line (e.g. "$0.00 due today" at purchase) is not a charge: the next charge is the first non-zero one.
    const future = w.cashflows.filter((c) => c.kind !== 'refund' && BigInt(c.amount.minor) > 0n && epochSec(c.at) + shift > nowS);
    let first: bigint | null = null;
    for (const c of future) { const t = epochSec(c.at); if (first === null || t < first) first = t; }
    // A possible (uncertain) charge that could come first means the next charge is not known.
    if (w.uncertainCharges.some((u) => epochSec(u.at) + shift > nowS && (first === null || epochSec(u.at) - shift <= first + shift))) return 'uncertain';
    if (first === null) return 'none';
    // Review WP5: inside the zone allowance the earliest charge may already have happened, so neither it
    // nor the one after it is known to be next.
    if (first - shift <= nowS) return 'uncertain';
    const at = first;
    const same = future.filter((c) => epochSec(c.at) === at);
    const cur = same[0]?.amount.currency;
    if (!cur || same.some((c) => c.amount.currency !== cur)) return 'mixed';
    return { at, amount: money(cur, same.reduce((s, c) => s + BigInt(c.amount.minor), 0n)) };
  });
  if (perWorld.includes('uncertain')) return { kind: 'unknown', reason: 'possible_charge_not_certain' };
  if (perWorld.every((w) => w === 'none')) return { kind: 'none_in_saved_period', until: r.intent.horizonEnd };
  const [w0] = perWorld;
  if (typeof w0 !== 'object' || !perWorld.every((w) => typeof w === 'object' && w.at === w0.at && w.amount.currency === w0.amount.currency && w.amount.minor === w0.amount.minor)) {
    return { kind: 'unknown', reason: 'saved_scenarios_differ' };
  }
  return { kind: 'known', at: instantFromEpochSec(w0.at), earliest: instantFromEpochSec(w0.at - shift), latest: instantFromEpochSec(w0.at + shift), exact: shift === 0n, amount: w0.amount };
}

/** Cancellation cutoff from the saved facts (earliest over all zones when the zone is not evidenced). */
export function cancellationCutoff(r: ReceiptRecord, now: Instant): Cutoff {
  const f = r.cancellation.cutoff;
  if (f.kind === 'not_applicable') return { kind: 'none' };
  if (f.kind === 'alternatives') return { kind: 'unknown', reason: 'several_readings' };
  if (f.kind === 'conflict') return { kind: 'unknown', reason: 'conflicting' };
  if (!det(f) || !('value' in f)) return { kind: 'unknown', reason: 'not_stated' };
  const b = resolveTimeRef(f.value, r.purchaseAt, r.decision.zone, r.decision.zoneEvidenced);
  // Same arithmetic as the calendar reminder with no buffer; the epoch dtstamp only disables its "already passed" check.
  const req = computeReminder(reminderInputFromReceipt(r, { bufferSec: '0', dtstamp: EPOCH }));
  const nowS = epochSec(now);
  const passed = nowS >= epochSec(b.latest) ? 'yes' : nowS < epochSec(b.earliest) ? 'no' : 'maybe';
  return { kind: 'known', earliest: b.earliest, latest: b.latest, exact: b.exact, latestSafeRequest: req.ok ? req.at : null, passed };
}

const inWindow = (t: bigint, h: Horizon): boolean => t >= epochSec(h.start) && t < epochSec(h.end);

/** In-effect charge/refund entries: not superseded (conflicting versions are included, flagged). */
function moneyEntries(d: DerivedStatus): TimelineEntry[] {
  return [...d.timeline, ...d.timeUnknown].filter((e) => (e.event.eventType === 'CHARGE_OBSERVED' || e.event.eventType === 'REFUND_OBSERVED') && e.supersededBy === null);
}

/** Observed totals inside the horizon, per currency. The receipt's own currency is always listed. */
export function observedInHorizon(r: ReceiptRecord, d: DerivedStatus, h: Horizon): { totals: ObservedTotal[]; currencyUnknown: ObservedCurrencyUnknown } {
  type Acc = { charged: bigint; refunded: bigint; nc: number; nr: number; unkC: Set<ObservedUnknown>; unkR: Set<ObservedUnknown> };
  const acc = new Map<Currency, Acc>();
  const get = (c: Currency): Acc => {
    let a = acc.get(c);
    if (!a) { a = { charged: 0n, refunded: 0n, nc: 0, nr: 0, unkC: new Set(), unkR: new Set() }; acc.set(c, a); }
    return a;
  };
  get(r.currency);
  const anyC = new Set<ObservedUnknown>(), anyR = new Set<ObservedUnknown>();
  for (const entry of moneyEntries(d)) {
    const e = entry.event;
    const isCharge = e.eventType === 'CHARGE_OBSERVED';
    const t = e.occurredAt === null ? null : epochSec(e.occurredAt);
    if (t !== null && !inWindow(t, h)) continue; // known to be outside the horizon
    if (e.amount === null) {
      // No amount → no currency: never assumed to be the receipt's currency.
      (isCharge ? anyC : anyR).add(entry.conflict ? 'conflicting_reports' : 'amount_unknown');
      continue;
    }
    const a = get(e.amount.currency);
    const unk = isCharge ? a.unkC : a.unkR;
    if (entry.conflict) { unk.add('conflicting_reports'); continue; }
    if (t === null) { unk.add('date_unknown'); continue; }
    if (isCharge) { a.charged += BigInt(e.amount.minor); a.nc += 1; } else { a.refunded += BigInt(e.amount.minor); a.nr += 1; }
  }
  for (const a of acc.values()) {
    if (anyC.size > 0) for (const u of ['currency_unknown' as const, ...anyC]) a.unkC.add(u);
    if (anyR.size > 0) for (const u of ['currency_unknown' as const, ...anyR]) a.unkR.add(u);
  }
  const totals = [...acc.entries()].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).map(([c, a]) => ({
    currency: c,
    charged: a.unkC.size > 0 ? null : money(c, a.charged),
    refunded: a.unkR.size > 0 ? null : money(c, a.refunded),
    chargeCount: a.nc, refundCount: a.nr,
    unknown: [...new Set([...a.unkC, ...a.unkR])].sort(),
  }));
  return { totals, currencyUnknown: { charges: [...anyC].sort(), refunds: [...anyR].sort() } };
}

/** Modeled charges (charges + fees) inside the horizon, per currency, as an exact value or a range over the saved scenarios. */
export function modeledInHorizon(r: ReceiptRecord, h: Horizon): ModeledTotal[] {
  const unknown = (reasons: ModeledUnknown[]): ModeledTotal[] => [{ currency: r.currency, kind: 'unknown', reasons }];
  if (noModel(r)) return unknown(['no_saved_model']);
  if (!r.decision.coverageComplete) return unknown(['saved_terms_incomplete']);
  const hs = epochSec(h.start), he = epochSec(h.end), shift = shiftOf(r);
  // The saved model covers [purchase, horizonEnd); a window reaching past it is not covered.
  if (he > epochSec(r.intent.horizonEnd)) return unknown(['outside_saved_period']);
  const certainIn = (t: bigint): boolean => t - shift >= hs && t + shift < he;
  const possiblyIn = (t: bigint): boolean => t + shift >= hs && t - shift < he;
  const currencies = new Set<Currency>([r.currency]);
  type WorldSums = Map<Currency, { lo: bigint; hi: bigint }>;
  const worlds: WorldSums[] = [];
  for (const w of r.decision.worlds) {
    const sums: WorldSums = new Map();
    const add = (c: Currency, lo: bigint, hi: bigint): void => {
      currencies.add(c);
      const s = sums.get(c) ?? { lo: 0n, hi: 0n };
      sums.set(c, { lo: s.lo + lo, hi: s.hi + hi });
    };
    for (const c of w.cashflows) {
      if (c.kind === 'refund') continue;
      const t = epochSec(c.at), m = BigInt(c.amount.minor);
      if (certainIn(t)) add(c.amount.currency, m, m);
      else if (possiblyIn(t)) add(c.amount.currency, 0n, m);
    }
    for (const u of w.uncertainCharges) {
      if (!possiblyIn(epochSec(u.at))) continue;
      if (u.amount === null) return unknown(['possible_charge_amount_unknown']);
      add(u.amount.currency, 0n, BigInt(u.amount.minor));
    }
    worlds.push(sums);
  }
  return [...currencies].sort().map((c): ModeledTotal => {
    let lo: bigint | null = null, hi: bigint | null = null;
    for (const s of worlds) {
      const v = s.get(c) ?? { lo: 0n, hi: 0n };
      if (lo === null || v.lo < lo) lo = v.lo;
      if (hi === null || v.hi > hi) hi = v.hi;
    }
    const l = lo ?? 0n, u = hi ?? 0n;
    return l === u ? { currency: c, kind: 'exact', amount: money(c, l) } : { currency: c, kind: 'range', lo: money(c, l), hi: money(c, u) };
  });
}

/** Possible charges the saved model names inside the horizon, per currency, as a range from zero (per receipt only). */
export function contingentInHorizon(r: ReceiptRecord, h: Horizon): ContingentTotal[] {
  const unknown = (reasons: ModeledUnknown[]): ContingentTotal[] => [{ currency: r.currency, kind: 'unknown', reasons }];
  if (noModel(r)) return unknown(['no_saved_model']);
  const hs = epochSec(h.start), he = epochSec(h.end), shift = shiftOf(r);
  if (he > epochSec(r.intent.horizonEnd)) return unknown(['outside_saved_period']);
  const possiblyIn = (t: bigint): boolean => t + shift >= hs && t - shift < he;
  const best = new Map<Currency, { hi: bigint; count: number }>([[r.currency, { hi: 0n, count: 0 }]]);
  for (const w of r.decision.worlds) {
    const sums = new Map<Currency, { hi: bigint; count: number }>();
    for (const u of w.uncertainCharges) {
      if (!possiblyIn(epochSec(u.at))) continue;
      if (u.amount === null) return unknown(['possible_charge_amount_unknown']);
      const s = sums.get(u.amount.currency) ?? { hi: 0n, count: 0 };
      sums.set(u.amount.currency, { hi: s.hi + BigInt(u.amount.minor), count: s.count + 1 });
    }
    for (const [c, s] of sums) {
      const b = best.get(c) ?? { hi: 0n, count: 0 };
      best.set(c, { hi: s.hi > b.hi ? s.hi : b.hi, count: Math.max(s.count, b.count) });
    }
  }
  const complete = r.decision.coverageComplete;
  return [...best.entries()].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
    .map(([c, b]): ContingentTotal => ({ currency: c, kind: 'range', lo: money(c, 0n), hi: money(c, b.hi), count: b.count, complete }));
}

export function ledgerRow(loaded: LoadedReceipt, opts: { now: Instant; horizon: Horizon; mode?: 'real' | 'demo' }): LedgerRow {
  const r = loaded.receipt;
  const d = deriveStatus(loaded.events, { receipt: r, mode: opts.mode ?? 'real' });
  const observed = observedInHorizon(r, d, opts.horizon);
  const active = (t: string): boolean => [...d.timeline, ...d.timeUnknown].some((e) => e.event.eventType === t && e.supersededBy === null && !e.conflict);
  return {
    receiptId: r.receiptId, merchantLabel: r.merchantLabel, planLabel: r.planLabel, currency: r.currency, purchaseAt: r.purchaseAt,
    flags: d.flags,
    reported: { cancelRequest: active('CANCEL_REQUEST_OBSERVED'), cancelConfirmationSeen: active('CANCEL_EFFECTIVE_OBSERVED') },
    nextCharge: nextKnownCharge(r, opts.now),
    cutoff: cancellationCutoff(r, opts.now),
    observed: observed.totals,
    observedCurrencyUnknown: observed.currencyUnknown,
    modeled: modeledInHorizon(r, opts.horizon),
    contingent: contingentInHorizon(r, opts.horizon),
  };
}

export type LedgerOptions = { now: Instant; horizon: Horizon; mode?: 'real' | 'demo'; unreadable?: readonly string[] };

/**
 * Build the ledger from loaded receipts. Order-invariant: copies of one receipt merge their event
 * logs (deriveStatus dedupes); copies whose saved receipt differs are reported as unreadable rather
 * than guessed between. Stored data is untrusted: receipts are re-validated.
 */
export function buildLedger(loaded: readonly LoadedReceipt[], opts: LedgerOptions): Ledger {
  const unreadable = new Set(opts.unreadable ?? []);
  const groups = new Map<string, { text: string; receipt: ReceiptRecord; events: unknown[] } | 'conflict'>();
  for (const l of loaded) {
    const p = ReceiptRecordSchema.safeParse(l.receipt);
    if (!p.success) {
      const id = (l.receipt as { receiptId?: unknown } | null)?.receiptId;
      if (typeof id === 'string') unreadable.add(id);
      continue;
    }
    const id = p.data.receiptId, text = canonicalJson(p.data);
    const g = groups.get(id);
    if (g === undefined) groups.set(id, { text, receipt: p.data, events: [...l.events] });
    else if (g !== 'conflict' && g.text === text) g.events.push(...l.events);
    else groups.set(id, 'conflict');
  }
  const rows: LedgerRow[] = [];
  for (const [id, g] of groups) {
    if (g === 'conflict' || unreadable.has(id)) { unreadable.add(id); continue; }
    rows.push(ledgerRow({ receipt: g.receipt, events: g.events as LoadedReceipt['events'], evidence: [] }, opts));
  }
  rows.sort((a, b) => (a.receiptId < b.receiptId ? -1 : a.receiptId > b.receiptId ? 1 : 0));
  return { horizon: opts.horizon, now: opts.now, rows, unreadable: [...unreadable].sort() };
}

/** Load every receipt from a store; a receipt that fails to load (decrypt/verify/schema) is listed as unreadable. */
export async function loadAllReceipts(store: RecordStore): Promise<{ loaded: LoadedReceipt[]; unreadable: string[]; mode: 'real' | 'demo' }> {
  const ids = await store.listReceiptIds();
  const loaded: LoadedReceipt[] = [];
  const unreadable: string[] = [];
  for (const id of ids) {
    try { loaded.push(await store.loadReceipt(id)); } catch { unreadable.push(id); }
  }
  return { loaded, unreadable, mode: store.mode };
}

/** (Re)load every receipt from a store and build the ledger. A receipt that fails to load is listed as unreadable. */
export async function loadLedger(store: RecordStore, opts: Omit<LedgerOptions, 'mode' | 'unreadable'>): Promise<Ledger> {
  const { loaded, unreadable, mode } = await loadAllReceipts(store);
  return buildLedger(loaded, { ...opts, mode, unreadable });
}

/**
 * The consecutive sub-horizons that partition `h` (F46 horizon partition): the 12 calendar months of
 * a year, in the same zone, or the month itself. Half-open and contiguous: each starts where the
 * previous ends, the first starts at h.start and the last ends at h.end.
 */
export function subHorizons(h: Horizon): Horizon[] {
  if (h.kind === 'month') return [h];
  return Array.from({ length: 12 }, (_, i) => horizonOf('month', h.year, i + 1, h.zone));
}

/** Rows that involve `currency` (saved currency, or any observed/modeled figure in it). */
export function filterLedgerRows(rows: readonly LedgerRow[], f: { currency?: Currency | null }): LedgerRow[] {
  const c = f.currency ?? null;
  if (c === null) return [...rows];
  return rows.filter((r) => r.currency === c || r.observed.some((o) => o.currency === c) || r.modeled.some((m) => m.currency === c) || r.contingent.some((m) => m.currency === c));
}
