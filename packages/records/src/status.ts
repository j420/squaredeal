/**
 * Event-sourced receipt status (F17). Status is *derived* from the append-only event log, never
 * set. The derivation is a pure function of the event multiset: permuting or duplicating the input
 * does not change the result (property-tested).
 *
 * Rules (IMPLEMENTATION_PLAN §4.2, §8.1; REVIEW G4):
 *  - Duplicates collapse by `dedupeKey` (and by `id`). Same key with different content is kept as a
 *    reviewable conflict (deterministic canonical pick), never silently merged.
 *  - Corrections append and supersede: an event with `supersedes = X` replaces X; a
 *    CORRECTION_RECORDED event with `supersedes = X` withdraws X. Chains resolve: X is out of effect
 *    only while some superseder of X is itself in effect, so withdrawing a correction restores X.
 *    Same-dedupeKey events with different content are all kept, marked `conflict`, and support no
 *    status claim. A user report superseding an observation is flagged. Superseded events stay in the
 *    timeline, marked. A supersession is valid only if the superseding event was *recorded* after
 *    its target (observedAt, then id) — this total order makes the derivation acyclic and
 *    order-independent.
 *  - Timeline is ordered by `occurredAt` when known. Events with unknown occurrence time are kept in
 *    a separate group (ordered by recording time, labelled as such); no occurrence order is invented.
 *  - CANCEL_REQUEST_OBSERVED never implies effective. Only CANCEL_EFFECTIVE_OBSERVED with source
 *    'observed' or 'user_report' (labelled) advances completion.
 *  - 'simulated' events are excluded from real receipts (and rejected by the real store).
 */
import { ReceiptEventSchema, Temporal, epochSec, instantFromEpochSec, type Instant, type ReceiptEvent, type ReceiptStatusFlag } from '@sd/domain';
import { canonicalJson } from './util.js';
import { reconcileAll, type CancelContext, type Reconciliation } from './reconcile.js';
import type { ReceiptRecord } from './receipt.js';
import { computeReminder, reminderInputFromReceipt } from './ics.js';
import { resolveTimeRef } from './zone.js';

export type TimelineEntry = {
  event: ReceiptEvent;
  /** Withdrawn or replaced by a later correction (kept for review). */
  supersededBy: string | null;
  /** Same dedupeKey as another event with different content: shown, never used for a status claim. */
  conflict: boolean;
  /** Labelled provenance for display: user reports are never shown as observations. */
  provenance: 'observed' | 'user_report' | 'simulated';
  reconciliation: Reconciliation | null;
};

export type StatusWarning =
  | { kind: 'dedupe_conflict'; dedupeKey: string; keptId: string; otherIds: string[] }
  | { kind: 'id_conflict'; id: string }
  | { kind: 'dangling_supersedes'; id: string; target: string }
  | { kind: 'invalid_supersedes_order'; id: string; target: string }
  | { kind: 'simulated_excluded'; id: string }
  | { kind: 'foreign_receipt'; id: string }
  | { kind: 'invalid_event'; count: number }
  | { kind: 'cancel_effective_time_unknown'; id: string }
  | { kind: 'user_report_overrides_observation'; id: string; target: string }
  | { kind: 'conflicting_effective_times'; ids: string[] };

export type DerivedStatus = {
  flags: ReceiptStatusFlag[];
  /** Active (non-superseded) and superseded events with known occurrence time, chronological. */
  timeline: TimelineEntry[];
  /** Events whose occurrence time is unknown; ordered by when Square Deal recorded them, not when they happened. */
  timeUnknown: TimelineEntry[];
  /** Effective cancellation instant if exactly one active effective event with a known time exists. */
  cancelEffectiveAt: string | null;
  /** Cancellation cutoff and latest safe request time from the saved terms (needs `receipt`). */
  deadline: CancelDeadline;
  warnings: StatusWarning[];
};

/**
 * The saved cancellation deadline, by the same arithmetic as the calendar reminder (ics.ts
 * reminderInputFromReceipt + computeReminder with no buffer) and zone.ts resolveTimeRef: without an
 * evidenced merchant zone a calendar cutoff is a range over every zone. `latestSafeRequest` is the
 * latest instant a request should still count (cutoff − max processing − strictness), earliest
 * over all zones; null with a reason when it cannot be computed. Advisory only: a saved term, never
 * a merchant confirmation. `passed` needs `now`.
 */
export type CancelDeadline =
  | { kind: 'no_receipt' }
  | { kind: 'none' }
  | { kind: 'unknown'; reason: 'not_stated' | 'several_readings' | 'conflicting' }
  | {
    kind: 'known';
    cutoff: { earliest: Instant; latest: Instant; exact: boolean };
    latestSafeRequest: Instant | null;
    latestSafeRequestUnknown: 'processing_unknown' | null;
    assumptions: string[];
    passed: 'yes' | 'no' | 'maybe' | 'now_not_given';
  };

const EPOCH = '1970-01-01T00:00:00Z';

/** If `i` is exactly the start of a day in `zone`, the start of the next day; else null. */
function userDayEnd(i: Instant, zone: string): Instant | null {
  const t = Temporal.Instant.from(i);
  const d = t.toZonedDateTimeISO(zone).toPlainDate();
  if (Temporal.Instant.compare(d.toZonedDateTime({ timeZone: zone }).toInstant(), t) !== 0) return null;
  return instantFromEpochSec(d.add({ days: 1 }).toZonedDateTime({ timeZone: zone }).epochNanoseconds / 1_000_000_000n);
}
/** Derive the saved cancellation deadline (pure; exported for the ledger-free callers and tests). */
export function cancelDeadline(r: ReceiptRecord, now?: Instant): CancelDeadline {
  const f = r.cancellation.cutoff;
  if (f.kind === 'not_applicable') return { kind: 'none' };
  if (f.kind === 'alternatives') return { kind: 'unknown', reason: 'several_readings' };
  if (f.kind === 'conflict') return { kind: 'unknown', reason: 'conflicting' };
  if (f.kind !== 'observed' && f.kind !== 'derived') return { kind: 'unknown', reason: 'not_stated' };
  const b = resolveTimeRef(f.value, r.purchaseAt, r.decision.zone, r.decision.zoneEvidenced);
  const req = computeReminder(reminderInputFromReceipt(r, { bufferSec: '0', dtstamp: EPOCH }));
  let passed: 'yes' | 'no' | 'maybe' | 'now_not_given' = 'now_not_given';
  if (now !== undefined) {
    const n = epochSec(now);
    passed = n >= epochSec(b.latest) ? 'yes' : n < epochSec(b.earliest) ? 'no' : 'maybe';
  }
  return {
    kind: 'known', cutoff: { earliest: b.earliest, latest: b.latest, exact: b.exact },
    latestSafeRequest: req.ok ? req.at : null,
    latestSafeRequestUnknown: req.ok ? null : req.reason === 'processing_unknown' ? 'processing_unknown' : null,
    assumptions: req.ok ? req.assumptions : [],
    passed,
  };
}

export type DeriveOptions = {
  /** Receipt the events belong to; enables reconciliation-based flags (renewal/discrepancy). */
  receipt?: ReceiptRecord;
  /** 'real' (default) excludes simulated events; 'demo' admits them (synthetic demo store only). */
  mode?: 'real' | 'demo';
  /**
   * The caller stores user-reported dates as the start of that day in the receipt zone (the panel's
   * convention): such charges are reconciled as whole-day observations. See ReconcileOptions.
   */
  userReportDays?: boolean;
  /** Explicit clock, used only for `deadline.passed`. */
  now?: Instant;
};

const FLAG_ORDER: ReceiptStatusFlag[] = ['DRAFT', 'PURCHASE_REPORTED', 'ACTIVE_OBSERVED', 'CANCEL_REQUESTED', 'CANCEL_EFFECTIVE_OBSERVED', 'RENEWAL_OBSERVED', 'DISCREPANCY_CANDIDATE', 'RESOLVED_OBSERVED', 'NEEDS_EVIDENCE'];

/** Total "recorded" order: observedAt, then id, then canonical content (ties only for conflicts). */
function recordedCmp(a: ReceiptEvent, b: ReceiptEvent): number {
  if (a.observedAt !== b.observedAt) return a.observedAt < b.observedAt ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  const ca = canonicalJson(a), cb = canonicalJson(b);
  return ca < cb ? -1 : ca > cb ? 1 : 0;
}

export function deriveStatus(input: readonly unknown[], opts: DeriveOptions = {}): DerivedStatus {
  const mode = opts.mode ?? 'real';
  const warnings: StatusWarning[] = [];
  // 1. Validate (stored data is untrusted) and filter.
  const valid: ReceiptEvent[] = [];
  let invalid = 0;
  input.forEach((raw) => {
    const p = ReceiptEventSchema.safeParse(raw);
    if (!p.success) { invalid += 1; return; }
    const e = p.data;
    if (opts.receipt && e.receiptId !== opts.receipt.receiptId) { warnings.push({ kind: 'foreign_receipt', id: e.id }); return; }
    if (e.source === 'simulated' && mode === 'real') { warnings.push({ kind: 'simulated_excluded', id: e.id }); return; }
    valid.push(e);
  });
  if (invalid > 0) warnings.push({ kind: 'invalid_event', count: invalid });
  // 2. Exact duplicates collapse; same id with different content → conflict (keep canonical-first).
  valid.sort(recordedCmp);
  const byId = new Map<string, ReceiptEvent>();
  for (const e of valid) {
    const prev = byId.get(e.id);
    if (!prev) { byId.set(e.id, e); continue; }
    if (canonicalJson(prev) !== canonicalJson(e) && !warnings.some((w) => w.kind === 'id_conflict' && w.id === e.id)) warnings.push({ kind: 'id_conflict', id: e.id });
  }
  // 3. Dedupe by dedupeKey: identical content collapses (first recorded kept). Different content under
  //    one key is a conflict: every distinct version stays in the timeline, marked, and none of them
  //    supports a status claim (review M-5).
  const byKey = new Map<string, ReceiptEvent[]>();
  for (const e of [...byId.values()].sort(recordedCmp)) {
    const list = byKey.get(e.dedupeKey) ?? [];
    list.push(e);
    byKey.set(e.dedupeKey, list);
  }
  const kept: ReceiptEvent[] = [];
  const conflicted = new Set<string>();
  const strip = (e: ReceiptEvent): string => canonicalJson({ ...e, id: '', observedAt: '' });
  for (const [key, list] of [...byKey.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const versions = new Map<string, ReceiptEvent>();
    for (const e of list) if (!versions.has(strip(e))) versions.set(strip(e), e);
    const distinct = [...versions.values()].sort(recordedCmp);
    kept.push(...distinct);
    if (distinct.length > 1) {
      for (const e of distinct) conflicted.add(e.id);
      warnings.push({ kind: 'dedupe_conflict', dedupeKey: key, keptId: (distinct[0] as ReceiptEvent).id, otherIds: distinct.slice(1).map((e) => e.id) });
    }
  }
  kept.sort(recordedCmp);
  // 4. Supersession. Only targets recorded earlier are valid (acyclic by construction). An event is
  //    in effect unless some superseder of it is itself in effect, so withdrawing a correction
  //    restores what it corrected (review M-1). Resolved latest-first: superseders are always later.
  const index = new Map(kept.map((e) => [e.id, e]));
  const superseders = new Map<string, string[]>();
  for (const e of kept) {
    if (e.supersedes === null) continue;
    const t = index.get(e.supersedes);
    if (!t) { warnings.push({ kind: 'dangling_supersedes', id: e.id, target: e.supersedes }); continue; }
    if (recordedCmp(t, e) >= 0) { warnings.push({ kind: 'invalid_supersedes_order', id: e.id, target: e.supersedes }); continue; }
    if (e.source === 'user_report' && t.source === 'observed') warnings.push({ kind: 'user_report_overrides_observation', id: e.id, target: t.id });
    superseders.set(t.id, [...(superseders.get(t.id) ?? []), e.id]);
  }
  const inEffect = new Set<string>();
  for (const e of [...kept].reverse()) if (!(superseders.get(e.id) ?? []).some((s) => inEffect.has(s))) inEffect.add(e.id);
  const supersededBy = new Map<string, string>();
  for (const [t, list] of superseders) {
    const live = list.filter((s) => inEffect.has(s)).map((s) => index.get(s) as ReceiptEvent).sort(recordedCmp);
    const last = live[live.length - 1];
    if (last) supersededBy.set(t, last.id);
  }
  const active = kept.filter((e) => inEffect.has(e.id) && e.eventType !== 'CORRECTION_RECORDED' && !conflicted.has(e.id));

  // 5. Flags.
  const flags = new Set<ReceiptStatusFlag>();
  const has = (t: ReceiptEvent['eventType']): ReceiptEvent[] => active.filter((e) => e.eventType === t);
  const effective = has('CANCEL_EFFECTIVE_OBSERVED').filter((e) => e.source === 'observed' || e.source === 'user_report' || mode === 'demo');
  const purchased = has('PURCHASE_REPORTED').length > 0;
  const confirmed = has('CONFIRMATION_OBSERVED').length > 0;
  const charged = has('CHARGE_OBSERVED').length > 0;
  if (purchased) flags.add('PURCHASE_REPORTED');
  // DRAFT only if nothing beyond offer/selection is in effect, counting conflicted versions too.
  const beyondDraft = kept.some((e) => inEffect.has(e.id) && !['OFFER_OBSERVED', 'SELECTION_VERIFIED', 'CORRECTION_RECORDED'].includes(e.eventType)
    && (e.source !== 'simulated' || mode === 'demo'));
  if (!beyondDraft) flags.add('DRAFT');
  if ((confirmed || charged) && effective.length === 0) flags.add('ACTIVE_OBSERVED');
  if (has('CANCEL_REQUEST_OBSERVED').length > 0 && effective.length === 0) flags.add('CANCEL_REQUESTED');
  let cancelEffectiveAt: string | null = null;
  if (effective.length > 0) {
    flags.add('CANCEL_EFFECTIVE_OBSERVED');
    const known = [...new Set(effective.map((e) => e.occurredAt).filter((t): t is string => t !== null))];
    for (const e of effective) if (e.occurredAt === null) { warnings.push({ kind: 'cancel_effective_time_unknown', id: e.id }); flags.add('NEEDS_EVIDENCE'); }
    if (known.length > 1) { warnings.push({ kind: 'conflicting_effective_times', ids: effective.map((e) => e.id) }); flags.add('NEEDS_EVIDENCE'); }
    else if (known.length === 1 && effective.every((e) => e.occurredAt !== null)) cancelEffectiveAt = known[0] ?? null;
  }
  // 6. Reconciliation of active observed charges (in occurrence order) when the receipt is known. The
  //    effective cancellation is an input (review WP5): a modeled charge after it no longer explains
  //    an observed charge; with an effective cancellation of unknown time none after purchase does.
  const recs = new Map<string, Reconciliation>();
  if (opts.receipt) {
    const charges = active.filter((e) => e.eventType === 'CHARGE_OBSERVED');
    const provenance = effective.every((e) => e.source === 'observed') ? 'observed' : effective.some((e) => e.source === 'simulated') ? 'simulated' : 'user_report';
    // A user-typed day (userReportDays) only bounds the cancellation to that day in the receipt zone.
    const dayEnd = cancelEffectiveAt !== null && opts.userReportDays === true && effective.every((e) => e.source === 'user_report')
      ? userDayEnd(cancelEffectiveAt, opts.receipt.decision.zone) : null;
    const cancel: CancelContext = effective.length === 0 ? { kind: 'none' }
      : cancelEffectiveAt !== null ? { kind: 'known', at: cancelEffectiveAt, provenance, ...(dayEnd ? { until: dayEnd } : {}) } : { kind: 'unknown' };
    for (const [id, r] of reconcileAll(charges, opts.receipt, { cancel, userReportDays: opts.userReportDays === true })) recs.set(id, r);
  }
  const discrepancies: ReceiptEvent[] = [];
  for (const e of has('CHARGE_OBSERVED')) {
    const r = recs.get(e.id);
    if (!r) continue;
    if (r.modelConsistency === 'consistent' && r.matched.some((m) => m.kind === 'recurring')) flags.add('RENEWAL_OBSERVED');
    if (r.modelConsistency === 'discrepancy') discrepancies.push(e);
    if (r.modelConsistency === 'unresolved') flags.add('NEEDS_EVIDENCE');
  }
  // A discrepancy is RESOLVED_OBSERVED only when a later refund of the same exact amount is observed.
  const refunds = has('REFUND_OBSERVED').filter((r) => r.amount !== null && r.occurredAt !== null);
  const usedRefunds = new Set<string>();
  for (const d of discrepancies) {
    const match = refunds.find((r) => !usedRefunds.has(r.id) && d.amount !== null && r.amount?.currency === d.amount.currency
      && r.amount.minor === d.amount.minor && d.occurredAt !== null && (r.occurredAt as string) >= d.occurredAt);
    if (match) { usedRefunds.add(match.id); flags.add('RESOLVED_OBSERVED'); } else flags.add('DISCREPANCY_CANDIDATE');
  }
  if (warnings.some((w) => w.kind === 'dedupe_conflict' || w.kind === 'id_conflict' || w.kind === 'dangling_supersedes' || w.kind === 'invalid_supersedes_order' || w.kind === 'invalid_event')) flags.add('NEEDS_EVIDENCE');

  // 7. Timeline (all kept events incl. superseded, clearly marked).
  const entry = (e: ReceiptEvent): TimelineEntry => ({ event: e, supersededBy: supersededBy.get(e.id) ?? null, conflict: conflicted.has(e.id), provenance: e.source, reconciliation: recs.get(e.id) ?? null });
  const timeline = kept.filter((e) => e.occurredAt !== null)
    .sort((a, b) => ((a.occurredAt as string) < (b.occurredAt as string) ? -1 : (a.occurredAt as string) > (b.occurredAt as string) ? 1 : recordedCmp(a, b)))
    .map(entry);
  const timeUnknown = kept.filter((e) => e.occurredAt === null).sort(recordedCmp).map(entry);
  // Warnings are a set (duplicated input must not duplicate warnings), in canonical order.
  const uniq = [...new Map(warnings.map((w) => [canonicalJson(w), w])).entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, w]) => w);
  const deadline: CancelDeadline = opts.receipt ? cancelDeadline(opts.receipt, opts.now) : { kind: 'no_receipt' };
  return { flags: FLAG_ORDER.filter((f) => flags.has(f)), timeline, timeUnknown, cancelEffectiveAt, deadline, warnings: uniq };
}
