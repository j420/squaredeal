/**
 * Reconciliation (F18, F16/F34 narrow; REVIEW §3.12, IMPLEMENTATION_PLAN §6.7 case D).
 *
 * An observed charge is *consistent* with the saved model iff some modeled cashflow (in some saved
 * engine world) has the same currency AND the exact amount AND the plan scope matches AND the time
 * windows overlap. The modeled window is the modeled instant's calendar day (receipt zone), widened
 * only by an *evidenced* posting delay. Result is the pair (modelConsistency, intentConsistency),
 * never merged into one score.
 *
 * Fail-closed choices: currency is never converted (mismatch → unresolved); unknown plan, unknown
 * date, unknown posting delay, model unknowns or out-of-horizon observations → unresolved. A
 * discrepancy is only a *candidate*: the saved model does not explain the charge. It is never proof
 * of wrongdoing, and model-derived results are not merchant guarantees or legal advice.
 */
import {
  Temporal, addDuration, epochSec, nthOccurrence, timePointInterval,
  type Duration, type EvidenceRef, type Fact, type Instant, type Money, type ReceiptEvent, type TimePoint, type Verdict,
} from '@sd/domain';
import type { ReceiptRecord, SnapshotWorld } from './receipt.js';
import { boundsOver, type InstantBounds, type TimeRef } from './zone.js';

export type ObservedCharge = {
  amount: Money | null;
  /** When the charge happened/posted per the evidence; null = unknown (never invented). */
  at: TimePoint | null;
  merchantKey: string | null;
  planId: string | null;
};

export type ChargeKind = 'due_now' | 'fixed' | 'recurring' | 'extra_fees' | 'addon' | 'exit_fee' | 'other';
export type Match = { worldId: string; cashflowId: string; kind: ChargeKind; at: Instant; certain: boolean; refs: EvidenceRef[] };

export type ReconReason =
  | 'matched_modeled_charge' | 'matched_possible_charge'
  | 'amount_unknown' | 'date_unknown' | 'date_zone_unknown' | 'merchant_unknown' | 'different_merchant' | 'plan_unknown' | 'different_plan'
  | 'currency_mismatch_not_converted' | 'possible_late_posting_delay_not_evidenced' | 'possible_charge_amount_unknown'
  | 'no_saved_worlds' | 'model_coverage_incomplete' | 'model_has_unknowns' | 'outside_saved_horizon'
  | 'no_modeled_charge_matches'
  | 'zone_not_evidenced_day_differs' | 'after_reported_cancellation' | 'cancel_effective_time_unknown' | 'same_day_as_reported_cancellation';

/**
 * The effective cancellation in effect for the receipt (from deriveStatus): none, a single known
 * instant (with the provenance of the report), or present but with an unknown/conflicting time.
 */
export type CancelContext =
  | { kind: 'none' }
  /** `until`: set when only the calendar day is known (a user-typed day) — the cancellation lies in [at, until). */
  | { kind: 'known'; at: Instant; until?: Instant; provenance: 'observed' | 'user_report' | 'simulated' }
  | { kind: 'unknown' };
const NO_CANCEL: CancelContext = { kind: 'none' };

export type Reconciliation = {
  modelConsistency: 'consistent' | 'discrepancy' | 'unresolved';
  intentConsistency: Verdict;
  reasons: ReconReason[];
  /** For 'consistent': the modeled cashflows that explain the charge (one per explaining world). */
  matched: Match[];
};

const DAY_ZONE_FALLBACK = 'UTC';
type Interval = { lo: bigint; hi: bigint };

function dayInterval(at: Instant, zone: string): Interval {
  const z = Temporal.Instant.from(at).toZonedDateTimeISO(zone);
  const d = z.toPlainDate();
  const start = d.toZonedDateTime({ timeZone: zone });
  const end = d.add({ days: 1 }).toZonedDateTime({ timeZone: zone });
  return { lo: start.epochNanoseconds / 1_000_000_000n, hi: end.epochNanoseconds / 1_000_000_000n };
}

/** Modeled window: [start of modeled day, end of the day of (modeled + evidenced max delay)). */
function modeledWindow(at: Instant, r: ReceiptRecord): Interval {
  return windowIn(at, r, r.decision.zone || DAY_ZONE_FALLBACK);
}
const overlaps = (a: Interval, b: Interval): boolean => a.lo < b.hi && b.lo < a.hi;

/** Fixed offsets −12:00 … +14:00 in 15-minute steps (same set as zone.ts boundsOver). */
const CANDIDATE_OFFSETS: string[] = (() => {
  const out: string[] = [];
  for (let m = -12 * 60; m <= 14 * 60; m += 15) {
    const a = Math.abs(m);
    out.push(`${m < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`);
  }
  return out;
})();

/**
 * Does the observed interval fall in the modeled window? 'all' when it does in every candidate zone
 * (only the computing zone when the merchant zone is evidenced), 'none' when in no candidate zone,
 * 'some' otherwise: the calendar day of the modeled charge depends on a zone that is not evidenced,
 * so neither "same day" nor "different day" can be stated (fail closed both ways).
 */
function windowHolds(at: Instant, r: ReceiptRecord, iv: Interval): 'all' | 'none' | 'some' {
  const base = overlaps(modeledWindow(at, r), iv);
  if (r.decision.zoneEvidenced) return base ? 'all' : 'none';
  let any = base, every = base;
  for (const z of CANDIDATE_OFFSETS) {
    const ok = overlaps(windowIn(at, r, z), iv);
    any ||= ok; every &&= ok;
    if (any && !every) return 'some';
  }
  return every ? 'all' : any ? 'some' : 'none';
}
function windowIn(at: Instant, r: ReceiptRecord, zone: string): Interval {
  const day = dayInterval(at, zone);
  if (r.postingDelay.kind !== 'evidenced') return day;
  const late = addDuration(at, { unit: 'seconds', n: r.postingDelay.maxSec }, zone);
  return { lo: day.lo, hi: dayInterval(late, zone).hi };
}

function kindOf(localId: string): ChargeKind {
  if (localId === 'due_now') return 'due_now';
  if (localId.startsWith('fixed#')) return 'fixed';
  if (localId.startsWith('recurring#')) return 'recurring';
  if (localId === 'extra_fees') return 'extra_fees';
  if (localId.startsWith('addon:')) return 'addon';
  if (localId === 'exit_fee') return 'exit_fee';
  return 'other';
}
const localIdOf = (w: SnapshotWorld, cashflowId: string): string => (cashflowId.startsWith(`${w.worldId}/`) ? cashflowId.slice(w.worldId.length + 1) : cashflowId);
export const consumeKey = (worldId: string, localId: string): string => `${worldId}|${localId}`;

function worldVerdict(w: SnapshotWorld): Verdict {
  const vs = Object.values(w.verdicts);
  if (vs.includes('VIOL')) return 'VIOL';
  if (vs.includes('UNK')) return 'UNK';
  return 'SAT';
}

function outsideHorizon(obs: Interval, w: SnapshotWorld, r: ReceiptRecord): boolean {
  return obs.lo < epochSec(w.plan.purchaseAt) || obs.hi > epochSec(r.intent.horizonEnd);
}

/** Intent check for a charge the model does not explain: definite VIOL only via the budget lower bound. */
function unexplainedIntent(obs: ObservedCharge, iv: Interval | null, r: ReceiptRecord): Verdict {
  const max = r.intent.maxTotal;
  if (!max || !obs.amount || !iv || obs.amount.currency !== max.currency || r.decision.worlds.length === 0) return 'UNK';
  for (const w of r.decision.worlds) {
    if (outsideHorizon(iv, w, r) || !w.lowerBound || w.lowerBound.currency !== max.currency) return 'UNK';
    if (BigInt(w.lowerBound.minor) + BigInt(obs.amount.minor) <= BigInt(max.minor)) return 'UNK';
  }
  return 'VIOL';
}

const unresolved = (reasons: ReconReason[], intent: Verdict = 'UNK'): Reconciliation => ({ modelConsistency: 'unresolved', intentConsistency: intent, reasons, matched: [] });

/**
 * Reconcile one observed charge against a saved receipt. `consumed` holds modeled charges already
 * used to explain earlier observations (see reconcileAll) so one modeled charge cannot explain two.
 */
export function reconcile(obs: ObservedCharge, receipt: ReceiptRecord, consumed: ReadonlySet<string> = new Set(), cancel: CancelContext = NO_CANCEL): Reconciliation {
  if (obs.amount === null) return unresolved(['amount_unknown']);
  if (obs.merchantKey === null) return unresolved(['merchant_unknown']);
  if (obs.merchantKey !== receipt.scope.merchantKey) return unresolved(['different_merchant']);
  if (obs.planId === null) return unresolved(['plan_unknown']);
  if (obs.planId !== receipt.scope.planId) return unresolved(['different_plan']);
  if (obs.amount.currency !== receipt.currency) return unresolved(['currency_mismatch_not_converted']);
  if (obs.at === null) return unresolved(['date_unknown']);
  const iv = timePointInterval(obs.at);
  if (iv === null) return unresolved(['date_zone_unknown']);
  const worlds = receipt.decision.worlds;
  if (worlds.length === 0) return unresolved(['no_saved_worlds']);

  const amount = obs.amount;
  const sameMoney = (m: Money | null): boolean => m !== null && m.currency === amount.currency && m.minor === amount.minor;
  const matched: Match[] = [];
  const reasons = new Set<ReconReason>();
  let lateCandidate = false, unknownAmountCandidate = false, zoneAmbiguous = false, afterCancel = false, cancelUnknown = false, cancelSameDay = false;
  /**
   * A modeled charge the reported effective cancellation rules out: modeled at/after the cancellation
   * instant (exit fees excepted: they are charged because of it) while the observed charge may itself
   * be after it. With an effective cancellation of unknown time, every modeled charge after purchase
   * is ruled out as an explanation (it may have been after the cancellation).
   */
  const ruledOut = (at: Instant, kind: ChargeKind): boolean => {
    if (kind === 'exit_fee' || cancel.kind === 'none') return false;
    if (cancel.kind === 'unknown') { if (kind === 'due_now' || epochSec(at) <= epochSec(receipt.purchaseAt)) return false; cancelUnknown = true; return true; }
    const lo = epochSec(cancel.at), hi = cancel.until === undefined ? lo : epochSec(cancel.until);
    if (epochSec(at) < lo || iv.hi <= lo) return false; // modeled before it, or observed surely before it
    // Only the day of the cancellation is known and the modeled charge is on that day: either order is possible.
    if (epochSec(at) < hi) { cancelSameDay = true; return true; }
    afterCancel = true;
    return true;
  };
  for (const w of worlds) {
    let best: Match | null = null;
    for (const cf of w.cashflows) {
      if (cf.kind === 'refund' || !sameMoney(cf.amount)) continue;
      const lid = localIdOf(w, cf.id);
      if (consumed.has(consumeKey(w.worldId, lid))) continue;
      const win = modeledWindow(cf.at, receipt);
      const holds = windowHolds(cf.at, receipt, iv);
      if (holds !== 'none' && ruledOut(cf.at, kindOf(lid))) continue;
      if (holds === 'all') { if (!best || cf.at < best.at) best = { worldId: w.worldId, cashflowId: lid, kind: kindOf(lid), at: cf.at, certain: true, refs: cf.refs }; }
      else if (holds === 'some') zoneAmbiguous = true;
      else if (receipt.postingDelay.kind === 'unknown' && iv.lo >= win.hi) lateCandidate = true;
    }
    if (!best) {
      for (const u of w.uncertainCharges) {
        if (consumed.has(consumeKey(w.worldId, u.id))) continue;
        const win = modeledWindow(u.at, receipt);
        const holds = windowHolds(u.at, receipt, iv);
        if (u.amount === null) { if (holds !== 'none' || (receipt.postingDelay.kind === 'unknown' && iv.lo >= win.hi)) unknownAmountCandidate = true; continue; }
        if (!sameMoney(u.amount)) continue;
        if (holds !== 'none' && ruledOut(u.at, kindOf(u.id))) continue;
        if (holds === 'all') { if (!best || u.at < best.at) best = { worldId: w.worldId, cashflowId: u.id, kind: kindOf(u.id), at: u.at, certain: false, refs: [] }; }
        else if (holds === 'some') zoneAmbiguous = true;
        else if (receipt.postingDelay.kind === 'unknown' && iv.lo >= win.hi) lateCandidate = true;
      }
    }
    if (best) matched.push(best);
  }
  if (matched.length > 0) {
    reasons.add(matched.some((m) => m.certain) ? 'matched_modeled_charge' : 'matched_possible_charge');
    const explaining = worlds.filter((w) => matched.some((m) => m.worldId === w.worldId)).map(worldVerdict);
    const intent: Verdict = explaining.every((v) => v === 'SAT') ? 'SAT' : explaining.every((v) => v === 'VIOL') ? 'VIOL' : 'UNK';
    return { modelConsistency: 'consistent', intentConsistency: intent, reasons: [...reasons].sort(), matched };
  }
  const intent = unexplainedIntent(obs, iv, receipt);
  if (zoneAmbiguous) reasons.add('zone_not_evidenced_day_differs');
  if (cancelUnknown) reasons.add('cancel_effective_time_unknown');
  if (cancelSameDay) reasons.add('same_day_as_reported_cancellation');
  if (lateCandidate) reasons.add('possible_late_posting_delay_not_evidenced');
  if (unknownAmountCandidate) reasons.add('possible_charge_amount_unknown');
  if (!receipt.decision.coverageComplete) reasons.add('model_coverage_incomplete');
  if (worlds.some((w) => w.totalUnknowns.length > 0)) reasons.add('model_has_unknowns');
  if (worlds.some((w) => outsideHorizon(iv, w, receipt))) reasons.add('outside_saved_horizon');
  if (receipt.decision.state === 'STALE' || receipt.decision.state === 'UNAVAILABLE') reasons.add('no_saved_worlds');
  if (reasons.size > 0) return unresolved([...reasons, ...(afterCancel ? ['after_reported_cancellation' as const] : [])].sort(), intent);
  return { modelConsistency: 'discrepancy', intentConsistency: intent, reasons: afterCancel ? ['after_reported_cancellation', 'no_modeled_charge_matches'] : ['no_modeled_charge_matches'], matched: [] };
}

export type ReconcileOptions = {
  /**
   * The caller's convention for user reports: their `occurredAt` is the start of a calendar day the
   * user typed, read in the receipt's zone (the panel's `dayStartInstant`). With this on, such an
   * event is a *date* observation (the whole day), not the instant 00:00:00. Off by default; never
   * applied to 'observed' events or to instants that are not exactly a day start in that zone.
   */
  userReportDays?: boolean;
  cancel?: CancelContext;
};

/** Is `i` exactly the start of its calendar day in `zone`? Returns that day (YYYY-MM-DD) or null. */
function dayStartYmd(i: Instant, zone: string): string | null {
  const z = Temporal.Instant.from(i).toZonedDateTimeISO(zone);
  const d = z.toPlainDate();
  return Temporal.Instant.compare(d.toZonedDateTime({ timeZone: zone }).toInstant(), Temporal.Instant.from(i)) === 0 ? d.toString() : null;
}

/** Observed charge from a receipt event. The event is attached to this receipt by the user, so the merchant is the receipt's. */
export function observedChargeFromEvent(e: ReceiptEvent, r: ReceiptRecord, opts: ReconcileOptions = {}): ObservedCharge {
  const plan = e.planLabel === null ? null : e.planLabel === r.planLabel || e.planLabel === r.scope.planId ? r.scope.planId : `other:${e.planLabel}`;
  const zone = r.decision.zone;
  const ymd = opts.userReportDays && e.source === 'user_report' && e.occurredAt !== null ? dayStartYmd(e.occurredAt, zone) : null;
  return {
    amount: e.amount,
    at: e.occurredAt === null ? null : ymd !== null ? { precision: 'date', ymd, zone } : { precision: 'instant', at: e.occurredAt, zone },
    merchantKey: r.scope.merchantKey,
    planId: plan,
  };
}

/**
 * Reconcile several observed charges (deterministic order: occurrence time, then recording time,
 * then id; unknown times last). Each world's modeled charge explains at most one observation
 * (greedy earliest match per world).
 */
export function reconcileAll(events: readonly ReceiptEvent[], r: ReceiptRecord, opts: ReconcileOptions = {}): Map<string, Reconciliation> {
  const sorted = [...events].sort((a, b) => {
    if (a.occurredAt !== b.occurredAt) {
      if (a.occurredAt === null) return 1;
      if (b.occurredAt === null) return -1;
      return a.occurredAt < b.occurredAt ? -1 : 1;
    }
    if (a.observedAt !== b.observedAt) return a.observedAt < b.observedAt ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const consumed = new Set<string>();
  const out = new Map<string, Reconciliation>();
  for (const e of sorted) {
    const res = reconcile(observedChargeFromEvent(e, r, opts), r, consumed, opts.cancel ?? NO_CANCEL);
    for (const m of res.matched) consumed.add(consumeKey(m.worldId, m.cashflowId));
    out.set(e.id, res);
  }
  return out;
}

// ── Drift Watch (F34 narrow) ─────────────────────────────────────────────────────────────────

/** A later, user-captured statement of the plan's current per-period price. */
export type PlanPriceSnapshot = {
  merchantKey: string | null;
  planId: string | null;
  /**
   * F16: the region the re-captured page's scope states (validated pack scope.region or an explicit
   * page claim), or null/absent when it states none. Never inferred from IP or locale.
   */
  region?: string | null;
  observedAt: Instant;
  price: Fact<Money>;
  /** Billing period stated with the price, if any. */
  period: Duration | null;
};

export type DriftCheck = {
  verdict: 'unchanged' | 'disclosed_scheduled_change' | 'price_change_detected' | 'unresolved';
  reasons: string[];
  /** Price the saved terms put in effect at the snapshot time, with its evidence. */
  saved: { amount: Money; refs: EvidenceRef[] } | null;
  observed: Money | null;
};

type InEffect = { amount: Money; refs: EvidenceRef[]; period: Duration | null } | { unknown: string };

/**
 * Price in effect at `t` under the saved terms (intro → fixed → recurring), or why it is unknown.
 * Boundaries that use calendar units are zone-dependent: without an evidenced merchant zone they are
 * a range over every possible zone, and `t` inside that range is unknown (review H-1).
 */
export function savedPriceInEffect(r: ReceiptRecord, t: Instant): InEffect {
  if (t < r.purchaseAt) return { unknown: 'before_purchase' };
  const { dueNow, fixedCharges, recurring } = r.terms;
  const det = <T>(f: Fact<T>): f is Extract<Fact<T>, { kind: 'observed' | 'derived' }> => f.kind === 'observed' || f.kind === 'derived';
  const zone = r.decision.zone;
  const resolveIn = (ref: TimeRef, z: string): Instant => (ref.kind === 'absolute' ? ref.at : addDuration(r.purchaseAt, ref.offset, z));
  const isCal = (d: Duration): boolean => d.unit !== 'seconds';
  const refCal = (ref: TimeRef): boolean => ref.kind === 'after_purchase' && isCal(ref.offset);
  const bound = (f: (z: string) => Instant, calendar: boolean): InstantBounds => {
    if (calendar && !r.decision.zoneEvidenced) return boundsOver(f, zone);
    const v = f(zone);
    return { earliest: v, latest: v, exact: true };
  };
  /** Is t at/after the boundary? true / false / null (zone-dependent). */
  const atOrAfter = (b: InstantBounds): boolean | null => (t >= b.latest ? true : t < b.earliest ? false : null);
  const ZONE = { unknown: 'zone_unknown_near_saved_price_change' };

  let hasRecurring = false;
  if (det(recurring)) {
    const first = recurring.value.first;
    const p = atOrAfter(bound((z) => resolveIn(first, z), refCal(first)));
    if (p === null) return ZONE;
    if (p) return { amount: recurring.value.amount, refs: recurring.refs, period: recurring.value.period };
    hasRecurring = true;
  } else if (recurring.kind !== 'not_applicable') return { unknown: 'saved_recurring_terms_not_determinate' };
  if (det(fixedCharges) && fixedCharges.value.count > 0) {
    const fx = fixedCharges.value;
    const started = atOrAfter(bound((z) => resolveIn(fx.first, z), refCal(fx.first)));
    if (started === null) return ZONE;
    if (started) {
      if (hasRecurring) return { amount: fx.amount, refs: fixedCharges.refs, period: fx.period }; // until the recurring start
      const ended = atOrAfter(bound((z) => nthOccurrence(resolveIn(fx.first, z), fx.period, fx.count, z), refCal(fx.first) || isCal(fx.period)));
      if (ended === null) return ZONE;
      return ended ? { unknown: 'no_price_in_effect_after_saved_charges' } : { amount: fx.amount, refs: fixedCharges.refs, period: fx.period };
    }
  } else if (!det(fixedCharges) && fixedCharges.kind !== 'not_applicable') return { unknown: 'saved_fixed_terms_not_determinate' };
  if (det(dueNow)) return { amount: dueNow.value, refs: dueNow.refs, period: null };
  return { unknown: 'saved_due_now_not_determinate' };
}

const samePeriod = (a: Duration, b: Duration): boolean => a.unit === b.unit && String(a.n) === String(b.n);

/**
 * F16: why the saved record's region and a re-captured page's region cannot be matched, or null when
 * they agree (both stated and equal, or neither stated). Saved region-scoped terms need the same
 * stated region; a region stated now but absent from the saved record cannot be matched either
 * (unknown is not "the same").
 */
export function regionMismatch(saved: string | null, observed: string | null): 'region_unknown' | 'saved_region_unknown' | 'different_region' | null {
  if (saved !== null && observed === null) return 'region_unknown';
  if (saved === null && observed !== null) return 'saved_region_unknown';
  if (saved !== null && saved !== observed) return 'different_region';
  return null;
}

export function driftCheck(snap: PlanPriceSnapshot, r: ReceiptRecord): DriftCheck {
  const observed = snap.price.kind === 'observed' || snap.price.kind === 'derived' ? snap.price.value : null;
  const un = (reason: string, saved: DriftCheck['saved'] = null): DriftCheck => ({ verdict: 'unresolved', reasons: [reason], saved, observed });
  if (snap.merchantKey === null) return un('merchant_unknown');
  if (snap.merchantKey !== r.scope.merchantKey) return un('different_merchant');
  if (snap.planId === null) return un('plan_unknown');
  if (snap.planId !== r.scope.planId) return un('different_plan');
  const region = regionMismatch(r.scope.region ?? null, snap.region ?? null);
  if (region !== null) return un(region);
  if (observed === null) return un('observed_price_not_determinate');
  if (observed.currency !== r.currency) return un('currency_mismatch_not_converted');
  const now = savedPriceInEffect(r, snap.observedAt);
  if ('unknown' in now) return un(now.unknown);
  const saved = { amount: now.amount, refs: now.refs };
  // Review M-2: without a stated billing period the observed amount is not comparable ("$149.90 billed yearly").
  if (snap.period === null) return un('observed_period_unknown', saved);
  if (now.period === null) return un('saved_period_unknown', saved);
  if (!samePeriod(snap.period, now.period)) return un('different_billing_period', saved);
  if (now.amount.currency !== observed.currency) return un('currency_mismatch_not_converted', saved);
  if (now.amount.minor !== observed.minor) return { verdict: 'price_change_detected', reasons: ['observed_price_differs_from_saved_terms'], saved, observed };
  const initial = savedPriceInEffect(r, r.purchaseAt);
  const changedBySchedule = !('unknown' in initial) && initial.amount.minor !== now.amount.minor;
  return { verdict: changedBySchedule ? 'disclosed_scheduled_change' : 'unchanged', reasons: [changedBySchedule ? 'matches_disclosed_schedule' : 'matches_saved_price'], saved, observed };
}
