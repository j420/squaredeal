/**
 * Renewal reminder schedule (F42, E tier) — pure, no clock, no chrome.* API, no network.
 *
 * `scheduleReminders` derives, for each saved receipt, the reminder instant the calendar export
 * uses (computeReminder in ics.ts: evidenced cutoff − max processing − buffer, earliest over all
 * merchant zones when the zone is not evidenced). A missing/undeterminable date gives no reminder,
 * a reminder time at or before `now` gives no reminder: nothing is fabricated or fired late.
 *
 * `reconcileReminders` compares a desired schedule with the alarms that already exist (for
 * example after a browser restart, or after a record was corrected or deleted) and returns the
 * exact create / reschedule / clear / keep plan. Alarms not created by Square Deal (other name
 * prefix) are never touched. Applying the plan and reconciling again yields only "keep"
 * (idempotent; property-tested).
 *
 * Delivery is NOT wired here: chrome.alarms and notifications need a new extension permission that
 * is owner-gated (O7). Until then the schedule is shown and exportable as .ics only. A reminder is
 * advisory and never proof that anything was cancelled; delivery is never guaranteed.
 */
import { epochSec, type Instant } from '@sd/domain';
import { computeReminder, reminderInputFromReceipt, type ReminderKind, type ReminderTime } from './ics.js';
import { ReceiptRecordSchema, type ReceiptRecord } from './receipt.js';
import { canonicalJson } from './util.js';

/** Default safety buffer: one day before the latest safe cancellation request. Configurable per call. */
export const DEFAULT_REMINDER_BUFFER_SEC = '86400';
/** Largest accepted buffer (366 days); larger values are a caller error. */
export const MAX_REMINDER_BUFFER_SEC = 366n * 86400n;
/** Prefix of every alarm name Square Deal owns; anything else is left alone. */
export const REMINDER_ALARM_PREFIX = 'sd-cancel-reminder:';

export type ReminderSettings = { bufferSec: string };

/** Validate a configurable buffer (decimal seconds, 0 … MAX_REMINDER_BUFFER_SEC). */
export function checkReminderBuffer(bufferSec: string): string {
  if (!/^(0|[1-9]\d{0,12})$/.test(bufferSec) || BigInt(bufferSec) > MAX_REMINDER_BUFFER_SEC) {
    throw new RangeError('reminder buffer must be whole seconds between 0 and 366 days');
  }
  return bufferSec;
}

export const reminderAlarmName = (receiptId: string, kind: ReminderKind = 'cancel_reminder'): string =>
  `${REMINDER_ALARM_PREFIX}${kind}:${receiptId}`;

export type ScheduledReminder = {
  /** Deterministic alarm name (one per receipt and kind). */
  name: string;
  receiptId: string;
  kind: ReminderKind;
  at: Instant;
  /** Same instant in epoch milliseconds (the unit chrome.alarms uses). */
  atMs: number;
  assumptions: string[];
};
export type SkipReason = Extract<ReminderTime, { ok: false }>['reason'] | 'unreadable_record' | 'conflicting_copies';
export type SkippedReminder = { receiptId: string | null; reason: SkipReason };
export type ReminderSchedule = { now: Instant; bufferSec: string; reminders: ScheduledReminder[]; skipped: SkippedReminder[] };

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Reminder schedule for saved receipts at `now`. Stored data is untrusted: every receipt is
 * re-validated; identical copies collapse; copies of one id that differ get no reminder (which
 * copy is right is unknown). Order-invariant: the result depends only on the multiset of inputs.
 */
export function scheduleReminders(receipts: readonly unknown[], now: Instant, opts: Partial<ReminderSettings> = {}): ReminderSchedule {
  const bufferSec = checkReminderBuffer(opts.bufferSec ?? DEFAULT_REMINDER_BUFFER_SEC);
  epochSec(now); // throws on an invalid instant
  const groups = new Map<string, { text: string; r: ReceiptRecord } | 'conflict'>();
  const unreadable = new Set<string>();
  let unreadableWithoutId = 0;
  for (const raw of receipts) {
    const p = ReceiptRecordSchema.safeParse(raw);
    if (!p.success) {
      const id = (raw as { receiptId?: unknown } | null)?.receiptId;
      if (typeof id === 'string' && id.length <= 64) unreadable.add(id); else unreadableWithoutId += 1;
      continue;
    }
    const id = p.data.receiptId, text = canonicalJson(p.data);
    const g = groups.get(id);
    if (g === undefined) groups.set(id, { text, r: p.data });
    else if (g !== 'conflict' && g.text !== text) groups.set(id, 'conflict');
  }
  const skipped: SkippedReminder[] = [];
  // An id with an unreadable copy gets no reminder even if another copy reads (which one is right is unknown).
  for (const id of unreadable) skipped.push({ receiptId: id, reason: 'unreadable_record' });
  for (let i = 0; i < unreadableWithoutId; i++) skipped.push({ receiptId: null, reason: 'unreadable_record' });
  const reminders: ScheduledReminder[] = [];
  for (const [id, g] of groups) {
    if (unreadable.has(id)) continue;
    if (g === 'conflict') { skipped.push({ receiptId: id, reason: 'conflicting_copies' }); continue; }
    const t = computeReminder(reminderInputFromReceipt(g.r, { bufferSec, dtstamp: now }));
    if (!t.ok) { skipped.push({ receiptId: id, reason: t.reason }); continue; }
    reminders.push({ name: reminderAlarmName(id), receiptId: id, kind: 'cancel_reminder', at: t.at, atMs: Number(epochSec(t.at) * 1000n), assumptions: [...t.assumptions] });
  }
  reminders.sort((a, b) => a.atMs - b.atMs || cmpStr(a.name, b.name));
  skipped.sort((a, b) => cmpStr(a.receiptId ?? '', b.receiptId ?? '') || cmpStr(a.reason, b.reason));
  return { now, bufferSec, reminders, skipped };
}

/** An alarm as the browser reports it (chrome.alarms.Alarm shape: name + scheduledTime in ms). */
export type ExistingAlarm = { name: string; scheduledTime: number };

export type ReminderPlan = {
  /** New reminders with no alarm yet. */
  create: ScheduledReminder[];
  /** An alarm exists under the same name at another time (e.g. the saved cutoff was corrected). */
  reschedule: { reminder: ScheduledReminder; previousMs: number }[];
  /** Square Deal alarms with no reminder any more (record deleted, date now unknown, time passed). */
  clear: string[];
  /** Alarms already at the right time. */
  keep: string[];
};

/**
 * Reconcile existing alarms with a desired schedule. Only names with REMINDER_ALARM_PREFIX are
 * considered. Several existing alarms with one name (should not happen) are cleared and recreated.
 */
export function reconcileReminders(existing: readonly ExistingAlarm[], desired: ReminderSchedule): ReminderPlan {
  const ours = new Map<string, number[]>();
  for (const a of existing) {
    if (typeof a?.name !== 'string' || !a.name.startsWith(REMINDER_ALARM_PREFIX)) continue;
    ours.set(a.name, [...(ours.get(a.name) ?? []), a.scheduledTime]);
  }
  const want = new Map(desired.reminders.map((r) => [r.name, r]));
  const plan: ReminderPlan = { create: [], reschedule: [], clear: [], keep: [] };
  for (const [name, times] of ours) {
    const r = want.get(name);
    if (!r) { plan.clear.push(name); continue; }
    const t = times[0];
    if (times.length === 1 && t === r.atMs) plan.keep.push(name);
    else plan.reschedule.push({ reminder: r, previousMs: typeof t === 'number' && Number.isFinite(t) ? t : 0 });
  }
  for (const r of desired.reminders) if (!ours.has(r.name)) plan.create.push(r);
  plan.clear.sort(cmpStr);
  plan.keep.sort(cmpStr);
  plan.create.sort((a, b) => cmpStr(a.name, b.name));
  plan.reschedule.sort((a, b) => cmpStr(a.reminder.name, b.reminder.name));
  return plan;
}

/** The alarm set after applying `plan` to `existing` (pure model of chrome.alarms create/clear). */
export function applyReminderPlan(existing: readonly ExistingAlarm[], plan: ReminderPlan): ExistingAlarm[] {
  const clear = new Set([...plan.clear, ...plan.reschedule.map((x) => x.reminder.name)]);
  const out = existing.filter((a) => !clear.has(a.name));
  for (const r of [...plan.create, ...plan.reschedule.map((x) => x.reminder)]) out.push({ name: r.name, scheduledTime: r.atMs });
  return out.sort((a, b) => cmpStr(a.name, b.name) || a.scheduledTime - b.scheduledTime);
}
