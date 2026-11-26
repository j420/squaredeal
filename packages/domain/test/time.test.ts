import { describe, it, expect } from 'vitest';
import { addDuration, nthOccurrence, epochSec, instantFromEpochSec, hours, calendarMonths, calendarDays, timePointInterval, InstantSchema, DurationSchema, formatInstantUTC } from '../src/index.js';

describe('time', () => {
  it('round-trips epoch seconds', () => {
    const i = '2026-12-03T12:00:00Z';
    expect(instantFromEpochSec(epochSec(i))).toBe(i);
  });
  it('exact hours vs calendar days differ across DST', () => {
    // America/New_York DST ends 2026-11-01 02:00 local: 1 calendar day = 25h there.
    const start = '2026-10-31T16:00:00Z';
    expect(addDuration(start, hours(24), 'America/New_York')).toBe('2026-11-01T16:00:00Z');
    expect(addDuration(start, calendarDays(1), 'America/New_York')).toBe('2026-11-01T17:00:00Z');
  });
  it('calendar months are not 30 days; month-end constrains', () => {
    expect(addDuration('2026-01-31T12:00:00Z', calendarMonths(1), 'UTC')).toBe('2026-02-28T12:00:00Z');
    expect(addDuration('2026-02-01T00:00:00Z', calendarMonths(1), 'UTC')).toBe('2026-03-01T00:00:00Z');
  });
  it('nth occurrence anchors to the start (no month-end drift)', () => {
    expect(nthOccurrence('2026-01-31T00:00:00Z', calendarMonths(1), 2, 'UTC')).toBe('2026-03-31T00:00:00Z');
  });
  it('date precision is a half-open day; unknown zone abstains', () => {
    const iv = timePointInterval({ precision: 'date', ymd: '2026-12-03', zone: 'UTC' })!;
    expect(iv.hi - iv.lo).toBe(86400n);
    expect(timePointInterval({ precision: 'date', ymd: '2026-12-03', zone: null })).toBeNull();
  });
  it('rejects non-second-precision or non-UTC instants and bad durations', () => {
    expect(InstantSchema.safeParse('2026-12-03T12:00:00.5Z').success).toBe(false);
    expect(InstantSchema.safeParse('2026-12-03T12:00:00+05:30').success).toBe(false);
    expect(InstantSchema.safeParse('2026-13-03T12:00:00Z').success).toBe(false);
    expect(DurationSchema.safeParse({ unit: 'calendar_month', n: 1.5 }).success).toBe(false);
    expect(DurationSchema.safeParse({ unit: 'seconds', n: '-1' }).success).toBe(false);
  });
  it('formats with explicit UTC label', () => {
    expect(formatInstantUTC('2026-11-30T12:00:00Z')).toBe('30 Nov 2026, 12:00 UTC');
  });
});
