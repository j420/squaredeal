/**
 * F42 properties (pure scheduler; synthetic receipts from the real engine):
 *  1. Idempotent: reconcile → apply → reconcile again gives only "keep", and the resulting Square
 *     Deal alarms are exactly the desired schedule, whatever alarms existed before (stale, wrong
 *     time, duplicated, foreign).
 *  2. Foreign alarms are never changed.
 *  3. The schedule is order-invariant and duplicate-invariant over the receipt multiset.
 *  4. No reminder is ever at or before `now`, and none exists without a determinate cutoff.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { REMINDER_ALARM_PREFIX, applyReminderPlan, reconcileReminders, reminderAlarmName, scheduleReminders, type ExistingAlarm, type ReceiptRecord } from '../src/index.js';
import { variant } from './ledger-fixtures.js';

const IDS = ['rcpt_rprpaaaa0001', 'rcpt_rprpbbbb0001', 'rcpt_rprpcccc0001', 'rcpt_rprpdddd0001'] as const;
const day = (d: number) => new Date(Date.UTC(2026, 11, 1) + d * 43_200_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

const cache = new Map<string, ReceiptRecord>();
function rec(idx: number, cutoff: number | null | 'relative'): ReceiptRecord {
  const k = `${idx}|${String(cutoff)}`;
  let r = cache.get(k);
  if (!r) {
    r = variant({ id: IDS[idx] as string, ...(cutoff === 'relative' ? {} : { cutoffAt: cutoff === null ? 'unknown' : day(cutoff) }) });
    cache.set(k, r);
  }
  return r;
}
const recArb = fc.record({ idx: fc.integer({ min: 0, max: IDS.length - 1 }), cutoff: fc.oneof(fc.constant(null), fc.constant('relative' as const), fc.integer({ min: 0, max: 200 })) });
const alarmArb = fc.oneof(
  fc.record({ name: fc.integer({ min: 0, max: IDS.length - 1 }).map((i) => reminderAlarmName(IDS[i] as string)), scheduledTime: fc.integer({ min: 0, max: 2 ** 41 }) }),
  fc.record({ name: fc.constantFrom('other-ext-alarm', 'sd-other', `${REMINDER_ALARM_PREFIX}cancel_reminder:rcpt_gone00000001`), scheduledTime: fc.integer({ min: 0, max: 2 ** 41 }) }),
);
const nowArb = fc.integer({ min: 0, max: 220 }).map(day);

/** One receipt per id (first generated wins): differing copies are tested separately. */
const uniq = (xs: { idx: number; cutoff: number | null | 'relative' }[]) => {
  const m = new Map<number, ReceiptRecord>();
  for (const x of xs) if (!m.has(x.idx)) m.set(x.idx, rec(x.idx, x.cutoff));
  return [...m.values()];
};
const ours = (as: readonly ExistingAlarm[]) => as.filter((a) => a.name.startsWith(REMINDER_ALARM_PREFIX));

describe('F42 reminder properties', () => {
  it('reconcile is idempotent and converges to exactly the desired schedule; foreign alarms untouched', () => {
    fc.assert(fc.property(fc.array(recArb, { maxLength: 6 }), fc.array(alarmArb, { maxLength: 8 }), nowArb, (rs, existing, now) => {
      const desired = scheduleReminders(uniq(rs), now);
      const after = applyReminderPlan(existing, reconcileReminders(existing, desired));
      const again = reconcileReminders(after, desired);
      expect(again.create).toEqual([]);
      expect(again.reschedule).toEqual([]);
      expect(again.clear).toEqual([]);
      expect(ours(after)).toEqual(desired.reminders.map((r) => ({ name: r.name, scheduledTime: r.atMs })).sort((a, b) => (a.name < b.name ? -1 : 1)));
      const foreign = (as: readonly ExistingAlarm[]) => as.filter((a) => !a.name.startsWith(REMINDER_ALARM_PREFIX)).map((a) => `${a.name}@${a.scheduledTime}`).sort();
      expect(foreign(after)).toEqual(foreign(existing));
    }), { numRuns: 300 });
  });

  it('schedule is order- and duplicate-invariant; never at or before now; never without a cutoff', () => {
    fc.assert(fc.property(fc.array(recArb, { maxLength: 6 }), nowArb, fc.integer(), (rs, now, seed) => {
      const base = uniq(rs);
      const s = scheduleReminders(base, now);
      const shuffled = [...base, ...base.slice(0, seed % (base.length + 1))].sort(() => 0).reverse();
      expect(scheduleReminders(shuffled, now)).toEqual(s);
      for (const r of s.reminders) {
        expect(Date.parse(r.at)).toBeGreaterThan(Date.parse(now));
        const saved = base.find((b) => b.receiptId === r.receiptId);
        expect(saved?.cancellation.cutoff.kind).toBe('observed');
      }
      expect(s.reminders.length + s.skipped.length).toBe(base.length);
    }), { numRuns: 300 });
  });
});
