/**
 * F42 reminder scheduler and alarm reconciliation (pure). Synthetic fictional receipts whose saved
 * decisions come from the real pure engine (ledger-fixtures.ts). No chrome.* API: alarms are the
 * plain {name, scheduledTime} shape, delivery is owner-gated (O7) and not wired.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REMINDER_BUFFER_SEC, REMINDER_ALARM_PREFIX, applyReminderPlan, checkReminderBuffer, computeReminder, reconcileReminders,
  reminderAlarmName, reminderInputFromReceipt, scheduleReminders, type ReceiptRecord,
} from '../src/index.js';
import { unk } from './fixtures.js';
import { variant } from './ledger-fixtures.js';

const NOW = '2026-12-10T00:00:00Z';
const A = 'rcpt_remaaaaaaaa01', B = 'rcpt_rembbbbbbbb01', C = 'rcpt_remcccccccc01';
const ms = (i: string) => Date.parse(i);

describe('scheduleReminders (F42)', () => {
  it('reminds before the actual cutoff: cutoff − 1 s (strict "before") − buffer; default buffer is one day', () => {
    const s = scheduleReminders([variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' })], NOW);
    expect(DEFAULT_REMINDER_BUFFER_SEC).toBe('86400');
    expect(s.bufferSec).toBe('86400');
    expect(s.reminders).toEqual([{
      name: `${REMINDER_ALARM_PREFIX}cancel_reminder:${A}`, receiptId: A, kind: 'cancel_reminder',
      at: '2027-01-09T11:59:59Z', atMs: ms('2027-01-09T11:59:59Z'), assumptions: [],
    }]);
    expect(s.skipped).toEqual([]);
  });

  it('uses the same instant as the calendar export (computeReminder) for any buffer', () => {
    const r = variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' });
    for (const bufferSec of ['0', '3600', '86400', '604800']) {
      const t = computeReminder(reminderInputFromReceipt(r, { bufferSec, dtstamp: NOW }));
      const s = scheduleReminders([r], NOW, { bufferSec });
      expect(t.ok && s.reminders[0]?.at).toBe(t.ok ? t.at : false);
    }
    expect(scheduleReminders([r], NOW, { bufferSec: '0' }).reminders[0]?.at).toBe('2027-01-10T11:59:59Z');
  });

  it('a missing cutoff gives no reminder (never a fabricated date)', () => {
    const s = scheduleReminders([variant({ id: A, cutoffAt: 'unknown' })], NOW);
    expect(s.reminders).toEqual([]);
    expect(s.skipped).toEqual([{ receiptId: A, reason: 'cutoff_unknown' }]);
  });

  it('an unknown processing time when completion may matter gives no reminder', () => {
    const r: ReceiptRecord = variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' });
    r.cancellation.effectiveOn = unk();
    r.cancellation.processing = unk();
    expect(scheduleReminders([r], NOW).skipped).toEqual([{ receiptId: A, reason: 'processing_unknown' }]);
  });

  it('a past-due reminder time gives no reminder; exactly at now is past too', () => {
    const r = variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' });
    expect(scheduleReminders([r], '2027-01-09T12:00:00Z').skipped).toEqual([{ receiptId: A, reason: 'reminder_time_passed' }]);
    expect(scheduleReminders([r], '2027-01-09T11:59:59Z').skipped).toEqual([{ receiptId: A, reason: 'reminder_time_passed' }]);
    expect(scheduleReminders([r], '2027-01-09T11:59:58Z').reminders).toHaveLength(1);
  });

  it('an unevidenced merchant zone uses the earliest cutoff over all zones and says so', () => {
    const exact = scheduleReminders([variant({ id: A, zone: 'evidenced', cutoffPurchaseAt: '2026-11-30T10:00:00Z' })], NOW).reminders[0];
    const wide = scheduleReminders([variant({ id: A, zone: 'missing', cutoffPurchaseAt: '2026-11-30T10:00:00Z' })], NOW).reminders[0];
    expect(exact && wide).toBeTruthy();
    // UTC is the earliest reading here (Nov 30 + 3 months clamps to Feb 28; +14:00 reads Dec 1 → Mar 1).
    expect(wide?.at).toBe('2027-02-27T09:59:59Z');
    expect(ms(wide?.at ?? '')).toBeLessThanOrEqual(ms(exact?.at ?? ''));
    expect(exact?.assumptions).toEqual([]);
    expect(wide?.assumptions.join(' ')).toMatch(/time zone not evidenced: used the earliest possible cutoff/);
  });

  it('identical copies collapse; differing copies and unreadable records get no reminder', () => {
    const a = variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' });
    const b1 = variant({ id: B, cutoffAt: '2027-01-12T12:00:00Z' });
    const b2 = variant({ id: B, cutoffAt: '2027-01-13T12:00:00Z' });
    const s = scheduleReminders([a, structuredClone(a), b1, b2, { receiptId: C, junk: true }, { nope: 1 }, null], NOW);
    expect(s.reminders.map((r) => r.receiptId)).toEqual([A]);
    expect(s.skipped).toEqual([
      { receiptId: null, reason: 'unreadable_record' }, { receiptId: null, reason: 'unreadable_record' },
      { receiptId: B, reason: 'conflicting_copies' }, { receiptId: C, reason: 'unreadable_record' },
    ]);
  });

  it('an id with one unreadable copy gets no reminder even when another copy reads', () => {
    const a = variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' });
    const s = scheduleReminders([a, { ...a, currency: 'XXX' }], NOW);
    expect(s.reminders).toEqual([]);
    expect(s.skipped).toEqual([{ receiptId: A, reason: 'unreadable_record' }]);
  });

  it('rejects an invalid buffer or now (caller errors)', () => {
    const r = variant({ id: A });
    for (const bad of ['-1', '1.5', '', '01', 'abc', String(366n * 86400n + 1n)]) expect(() => scheduleReminders([r], NOW, { bufferSec: bad })).toThrow(RangeError);
    expect(checkReminderBuffer(String(366n * 86400n))).toBe('31622400');
    expect(() => scheduleReminders([r], 'yesterday')).toThrow();
  });

  it('is sorted by time then name and order-invariant', () => {
    const rs = [variant({ id: B, cutoffAt: '2027-01-10T12:00:00Z' }), variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' }), variant({ id: C, cutoffAt: '2027-01-05T12:00:00Z' })];
    const s = scheduleReminders(rs, NOW);
    expect(s.reminders.map((r) => r.receiptId)).toEqual([C, A, B]);
    expect(scheduleReminders([...rs].reverse(), NOW)).toEqual(s);
  });
});

describe('reconcileReminders (F42 restart / reschedule)', () => {
  const sched = (rs: ReceiptRecord[], now = NOW) => scheduleReminders(rs, now);

  it('first run: every reminder is created', () => {
    const d = sched([variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' })]);
    expect(reconcileReminders([], d)).toEqual({ create: d.reminders, reschedule: [], clear: [], keep: [] });
  });

  it('a corrected cutoff reschedules the existing alarm (same name, new time)', () => {
    const before = sched([variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' })]);
    const alarms = applyReminderPlan([], reconcileReminders([], before));
    const after = sched([variant({ id: A, cutoffAt: '2027-01-08T12:00:00Z' })]);
    const plan = reconcileReminders(alarms, after);
    expect(plan.create).toEqual([]);
    expect(plan.clear).toEqual([]);
    expect(plan.reschedule).toEqual([{ reminder: after.reminders[0], previousMs: ms('2027-01-09T11:59:59Z') }]);
    expect(applyReminderPlan(alarms, plan)).toEqual([{ name: reminderAlarmName(A), scheduledTime: ms('2027-01-07T11:59:59Z') }]);
  });

  it('stale alarms are cleared: deleted record, cutoff now unknown, reminder time passed', () => {
    const t0 = sched([
      variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' }), variant({ id: B, cutoffAt: '2027-01-12T12:00:00Z' }), variant({ id: C, cutoffAt: '2026-12-20T12:00:00Z' }),
    ]);
    const alarms = applyReminderPlan([], reconcileReminders([], t0));
    expect(alarms).toHaveLength(3);
    // Restart on 2026-12-21: A deleted, B corrected to "no cutoff stated", C's reminder time has passed.
    const t1 = sched([variant({ id: B, cutoffAt: 'unknown' }), variant({ id: C, cutoffAt: '2026-12-20T12:00:00Z' })], '2026-12-21T00:00:00Z');
    expect(t1.reminders).toEqual([]);
    const plan = reconcileReminders(alarms, t1);
    expect(plan).toEqual({ create: [], reschedule: [], keep: [], clear: [reminderAlarmName(A), reminderAlarmName(B), reminderAlarmName(C)].sort() });
    expect(applyReminderPlan(alarms, plan)).toEqual([]);
  });

  it('keeps alarms already at the right time and never touches alarms it did not create', () => {
    const d = sched([variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' })]);
    const foreign = [{ name: 'someone-else', scheduledTime: 1 }, { name: 'sd-cancel-reminde', scheduledTime: 2 }];
    const alarms = [...foreign, { name: reminderAlarmName(A), scheduledTime: ms('2027-01-09T11:59:59Z') }];
    const plan = reconcileReminders(alarms, d);
    expect(plan).toEqual({ create: [], reschedule: [], clear: [], keep: [reminderAlarmName(A)] });
    expect(applyReminderPlan(alarms, plan).filter((a) => !a.name.startsWith(REMINDER_ALARM_PREFIX))).toEqual(foreign.sort((x, y) => (x.name < y.name ? -1 : 1)));
  });

  it('duplicate existing alarms under one name are replaced by one', () => {
    const d = sched([variant({ id: A, cutoffAt: '2027-01-10T12:00:00Z' })]);
    const at = ms('2027-01-09T11:59:59Z');
    const alarms = [{ name: reminderAlarmName(A), scheduledTime: at }, { name: reminderAlarmName(A), scheduledTime: at }];
    const plan = reconcileReminders(alarms, d);
    expect(plan.reschedule).toHaveLength(1);
    expect(applyReminderPlan(alarms, plan)).toEqual([{ name: reminderAlarmName(A), scheduledTime: at }]);
  });
});
