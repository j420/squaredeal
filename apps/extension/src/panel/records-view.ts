/**
 * Pure view helpers for step 4 "Keep a record" (lane A; F17, F18, F37 thin, F42 thin). No DOM, no
 * storage, no network. Everything shown is derived from @sd/records over the saved receipt and its
 * event log; wording is neutral by construction (never "cancelled", never an accusation).
 *
 * User reports: every event created here has source 'user_report'. Status is derived, never set.
 */
import { Temporal, formatMoney, parseAmountEnUS, type Instant, type Money, type ReceiptEvent } from '@sd/domain';
import {
  formatDay, randomId,
  type DerivedStatus, type ReceiptRecord, type ReconReason, type Reconciliation, type ReminderTime, type TimelineEntry,
} from '@sd/records';
import { fmtPeriod } from '@sd/ui';

// ── Status pills (neutral; icon + word) ───────────────────────────────────────────────────────
export const PILL_TEXT = {
  cancelRequested: 'Cancel requested (not yet confirmed)',
  cancelConfirmed: 'Cancellation confirmation seen on a page',
  cancelConfirmReported: 'You reported a cancellation confirmation',
  chargeMatches: 'Charge seen: matches terms',
  chargeMismatch: "Charge seen: doesn't match what you saved",
  chargeUnresolved: "Charge seen: can't be matched yet",
  needsInfo: 'Needs more information',
  nothing: 'Nothing recorded since saving',
} as const;
export type PillKey = keyof typeof PILL_TEXT;
export const PILL_ICON: Readonly<Record<PillKey, string>> = {
  cancelRequested: '…', cancelConfirmed: '✓', cancelConfirmReported: '✓', chargeMatches: '=', chargeMismatch: '≠', chargeUnresolved: '?', needsInfo: '?', nothing: '–',
};

/** Status pills from the derived flags and the reconciliations of in-effect charges. */
export function statusPills(d: DerivedStatus): PillKey[] {
  const out: PillKey[] = [];
  const f = new Set(d.flags);
  if (f.has('CANCEL_EFFECTIVE_OBSERVED')) {
    // Provenance decides the words: a user report is never shown as something Square Deal saw.
    const eff = [...d.timeline, ...d.timeUnknown].filter((e) => e.event.eventType === 'CANCEL_EFFECTIVE_OBSERVED' && e.supersededBy === null && !e.conflict);
    out.push(eff.length > 0 && eff.every((e) => e.provenance === 'observed') ? 'cancelConfirmed' : 'cancelConfirmReported');
  }
  else if (f.has('CANCEL_REQUESTED')) out.push('cancelRequested');
  const charges = activeCharges(d);
  if (charges.some((e) => e.reconciliation?.modelConsistency === 'consistent')) out.push('chargeMatches');
  if (charges.some((e) => e.reconciliation?.modelConsistency === 'discrepancy')) out.push('chargeMismatch');
  if (charges.some((e) => e.reconciliation?.modelConsistency === 'unresolved')) out.push('chargeUnresolved');
  if (f.has('NEEDS_EVIDENCE') && !out.includes('chargeUnresolved')) out.push('needsInfo');
  if (d.timeline.length === 0 && d.timeUnknown.length === 0) out.push('nothing');
  return out;
}

/** Charge entries that are in effect (not superseded, not conflicting) and were reconciled. */
export function activeCharges(d: DerivedStatus): TimelineEntry[] {
  return [...d.timeline, ...d.timeUnknown].filter((e) => e.event.eventType === 'CHARGE_OBSERVED' && e.supersededBy === null && !e.conflict && e.reconciliation !== null);
}

/** Per-charge pill. */
export function chargePill(r: Reconciliation): PillKey {
  return r.modelConsistency === 'consistent' ? 'chargeMatches' : r.modelConsistency === 'discrepancy' ? 'chargeMismatch' : 'chargeUnresolved';
}

/** The charge the "Ask the merchant" draft is about: the latest in-effect discrepancy/unresolved charge. */
export function draftTarget(d: DerivedStatus): TimelineEntry | null {
  const list = activeCharges(d).filter((e) => e.reconciliation?.modelConsistency !== 'consistent');
  return list[list.length - 1] ?? null;
}

/** Every in-effect reconciled charge can get a draft (a consistent one gets the "please confirm" template). */
export function draftable(entry: TimelineEntry): boolean {
  return entry.event.eventType === 'CHARGE_OBSERVED' && entry.supersededBy === null && !entry.conflict && entry.reconciliation !== null;
}

// ── Plain words ───────────────────────────────────────────────────────────────────────────────
const REASON_TEXT: Readonly<Record<ReconReason, string>> = {
  matched_modeled_charge: 'it has the same amount and day as a charge in the terms you saved',
  matched_possible_charge: 'it has the same amount and day as a charge the saved terms said might happen',
  amount_unknown: 'the amount was not recorded',
  date_unknown: 'the date was not recorded',
  date_zone_unknown: 'the date’s time zone is not known',
  merchant_unknown: 'it is not known which merchant it is from',
  different_merchant: 'it is from a different merchant',
  plan_unknown: 'it is not known which plan it is for',
  different_plan: 'it is for a different plan',
  currency_mismatch_not_converted: 'it is in a different currency (Square Deal never converts currencies)',
  possible_late_posting_delay_not_evidenced: 'it could be an earlier charge posting late, and the page didn’t say how long posting can take',
  possible_charge_amount_unknown: 'the saved terms had a possible charge around then whose amount wasn’t stated',
  no_saved_worlds: 'the saved record has no charges to compare with',
  model_coverage_incomplete: 'the saved page left some terms unclear (for example its time zone)',
  model_has_unknowns: 'some amounts in the saved terms were not stated',
  outside_saved_horizon: 'the date is before the saved purchase time or after the period you asked to check',
  no_modeled_charge_matches: 'no charge in the terms you saved has this amount on this day',
  zone_not_evidenced_day_differs: 'the saved page didn’t state its time zone, and in some time zones the saved charge falls on a different day',
  after_reported_cancellation: 'it is dated after the cancellation confirmation you reported, so the saved charge it would match should not have happened',
  cancel_effective_time_unknown: 'you reported a cancellation confirmation without a date, so it is not known whether this charge came after it',
  same_day_as_reported_cancellation: 'the saved charge it would match falls on the day you reported the cancellation confirmation, so it is not known which came first',
};
export const reasonText = (r: ReconReason): string => REASON_TEXT[r];

/** The reconciliation pair in plain words — two separate statements, never merged, never an accusation. */
export function reconciliationWords(r: Reconciliation): { model: string; intent: string } {
  const why = r.reasons.map(reasonText).join('; ');
  const model = r.modelConsistency === 'consistent'
    ? `Compared with the terms you saved: this matches — ${why}.`
    : r.modelConsistency === 'discrepancy'
      ? `Compared with the terms you saved: this doesn't match what you saved — ${why}. That alone doesn’t show anything is wrong; the merchant may be able to explain it.`
      : `Compared with the terms you saved: Square Deal can't tell yet — ${why}.`;
  const intent = r.intentConsistency === 'SAT'
    ? 'Compared with what you asked for: it fits.'
    : r.intentConsistency === 'VIOL'
      ? 'Compared with what you asked for: it doesn’t fit (for example your budget or your choice about renewals).'
      : 'Compared with what you asked for: Square Deal can’t tell.';
  return { model, intent };
}

const EVENT_TEXT: Readonly<Record<ReceiptEvent['eventType'], string>> = {
  OFFER_OBSERVED: 'the offer', SELECTION_VERIFIED: 'the selection', PURCHASE_REPORTED: 'a purchase',
  CONFIRMATION_OBSERVED: 'an order confirmation', CANCEL_REQUEST_OBSERVED: 'you requested cancellation',
  CANCEL_EFFECTIVE_OBSERVED: 'you saw a cancellation confirmation', CHARGE_OBSERVED: 'a charge',
  REFUND_OBSERVED: 'a refund', CORRECTION_RECORDED: 'a correction',
};

export function eventWords(e: ReceiptEvent): string {
  const who = e.source === 'user_report' ? 'You reported' : e.source === 'observed' ? 'Seen on a page' : 'Simulated';
  const what = EVENT_TEXT[e.eventType];
  const amount = e.amount ? ` of ${formatMoney(e.amount)}` : '';
  return `${who}: ${what}${amount}`;
}

/** Event date for display: the calendar day in the receipt's zone, or an honest "not given". */
export function eventDay(e: ReceiptEvent, zone: string): string {
  return e.occurredAt === null ? 'date not given' : formatDay(e.occurredAt, zone);
}

export const REMINDER_REASON_TEXT: Readonly<Record<Extract<ReminderTime, { ok: false }>['reason'], string>> = {
  cutoff_unknown: 'The page you saved didn’t state a cancellation deadline, so there is no date to remind you about.',
  processing_unknown: 'The page you saved didn’t say how long a cancellation takes to process, so Square Deal can’t work out a reminder time that is early enough.',
  invalid_buffer: 'The reminder settings are not valid, so no reminder was made.',
  reminder_time_passed: 'The latest safe reminder time has already passed, so no reminder was made. Check the current terms on the merchant site.',
};

// ── Inputs → user-report events ───────────────────────────────────────────────────────────────
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A calendar date the user typed ("2026-12-03") → the start of that day in the receipt's zone.
 * ReceiptEvent.occurredAt is an Instant (contract limit, records report §8.1), so a statement date
 * is stored as the start of that day; no time of day is invented beyond that, and the display
 * shows the day only.
 */
export function dayStartInstant(ymd: string, zone: string): Instant | null {
  if (!YMD.test(ymd)) return null;
  try {
    const ms = Temporal.PlainDate.from(ymd, { overflow: 'reject' }).toZonedDateTime({ timeZone: zone }).toInstant().epochMilliseconds;
    return `${new Date(ms).toISOString().slice(0, 19)}Z`;
  } catch { return null; }
}

/** Strict US-dollar amount (> 0), exact minor units; null instead of guessing. */
export function parseUsd(text: string): Money | null {
  const m = parseAmountEnUS(text, 'USD');
  return m && m.minor !== '0' ? m : null;
}

export type UserReportKind = 'CANCEL_REQUEST_OBSERVED' | 'CANCEL_EFFECTIVE_OBSERVED' | 'CHARGE_OBSERVED';

/**
 * Build a user-report event. A charge submission is always its own event (two equal charges on one
 * day are both kept). A cancellation report is keyed by its kind and date, so reporting the same
 * thing twice (a double click, or re-entering it later) collapses to one entry in deriveStatus.
 * Reports with different dates stay separate and conflict (deriveStatus flags NEEDS_EVIDENCE).
 */
export function userReportEvent(receipt: ReceiptRecord, kind: UserReportKind, opts: { occurredAt: Instant | null; amount: Money | null; now: Instant }): ReceiptEvent {
  const id = randomId('evt_');
  const dedupeKey = kind === 'CHARGE_OBSERVED' ? `user:${id}` : `user:${kind}:${opts.occurredAt ?? 'date_not_given'}`;
  return {
    id, receiptId: receipt.receiptId, eventType: kind, occurredAt: opts.occurredAt, observedAt: opts.now, source: 'user_report',
    evidenceIds: [], amount: kind === 'CHARGE_OBSERVED' ? opts.amount : null, planLabel: kind === 'CHARGE_OBSERVED' ? receipt.planLabel : null,
    dedupeKey, supersedes: null,
  };
}

/** Key original quotes from the saved terms and cancellation facts (deduplicated, at most `max`). */
export function savedQuotes(r: ReceiptRecord, max = 5): string[] {
  const facts = [r.terms.dueNow, r.terms.recurring, r.terms.fixedCharges, r.cancellation.cutoff, r.cancellation.processing, r.cancellation.effectiveOn];
  const qs = facts.flatMap((f) => (f.kind === 'observed' || f.kind === 'derived' ? f.refs.map((x) => x.quote.trim()) : []));
  return [...new Set(qs.filter((q) => q.length > 0))].slice(0, max);
}

/** Saved price terms in words, from determinate facts only (unknown stays unknown). */
export function savedPriceWords(r: ReceiptRecord): string[] {
  const out: string[] = [];
  const d = r.terms.dueNow;
  out.push(d.kind === 'observed' || d.kind === 'derived' ? `Due at purchase: ${formatMoney(d.value)}` : 'Due at purchase: not stated');
  const rec = r.terms.recurring;
  if (rec.kind === 'observed' || rec.kind === 'derived') out.push(`Repeating charge: ${formatMoney(rec.value.amount)} ${fmtPeriod(rec.value.period)}`);
  else if (rec.kind === 'not_applicable') out.push('Repeating charge: none (the page said so)');
  else out.push('Repeating charge: not clear from the page');
  return out;
}
