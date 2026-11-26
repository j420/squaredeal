/**
 * Explicit-precision time (REVIEW §3.2–3.3). Temporal is imported explicitly from the
 * polyfill so Node (no Temporal) and Chrome (native) share identical semantics.
 */
import { Temporal } from 'temporal-polyfill';
import { z } from 'zod';

export { Temporal };

export const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/; // second precision, UTC
export const InstantSchema = z.string().regex(INSTANT_RE).refine((s) => { try { Temporal.Instant.from(s); return true; } catch { return false; } }, 'invalid instant');
export type Instant = z.infer<typeof InstantSchema>;
export const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

export const TimePointSchema = z.discriminatedUnion('precision', [
  z.strictObject({ precision: z.literal('instant'), at: InstantSchema, zone: z.string().min(1) }),
  // A date-only value is the half-open local day [start, next start) in `zone`. No invented midnight.
  z.strictObject({ precision: z.literal('date'), ymd: z.string().regex(YMD_RE), zone: z.string().min(1).nullable() }),
]);
export type TimePoint = z.infer<typeof TimePointSchema>;

export const DurationSchema = z.discriminatedUnion('unit', [
  z.strictObject({ unit: z.literal('seconds'), n: z.string().regex(/^(0|[1-9]\d{0,12})$/) }),
  z.strictObject({ unit: z.enum(['calendar_day', 'calendar_month', 'calendar_year']), n: z.number().int().min(0).max(1200) }),
]);
export type Duration = z.infer<typeof DurationSchema>;

export const seconds = (n: bigint | number): Duration => ({ unit: 'seconds', n: BigInt(n).toString() });
export const hours = (h: number): Duration => seconds(BigInt(h) * 3600n);
export const calendarDays = (n: number): Duration => ({ unit: 'calendar_day', n });
export const calendarMonths = (n: number): Duration => ({ unit: 'calendar_month', n });

/** Epoch seconds as bigint: the engine's single time scalar. */
export function epochSec(i: Instant): bigint {
  return Temporal.Instant.from(i).epochNanoseconds / 1_000_000_000n;
}
export function instantFromEpochSec(s: bigint): Instant {
  return Temporal.Instant.fromEpochNanoseconds(s * 1_000_000_000n).toString({ smallestUnit: 'second' });
}

/** Month-end policy: Jan 31 + 1 month. 'constrain' → Feb 28/29. Recorded as an assumption on traces. */
export type MonthEndPolicy = 'constrain';

/** add(instant, duration, zone). Durations are never added to each other (REVIEW §3.3). */
export function addDuration(i: Instant, d: Duration, zone: string): Instant {
  if (d.unit === 'seconds') return instantFromEpochSec(epochSec(i) + BigInt(d.n));
  const z = Temporal.Instant.from(i).toZonedDateTimeISO(zone);
  const unit = d.unit === 'calendar_day' ? 'days' : d.unit === 'calendar_month' ? 'months' : 'years';
  const out = z.add({ [unit]: d.n }, { overflow: 'constrain' });
  return out.toInstant().toString({ smallestUnit: 'second' });
}

/** k-th occurrence from an anchor: anchor + k*period computed from the anchor (no drift). */
export function nthOccurrence(anchor: Instant, period: Duration, k: number, zone: string): Instant {
  if (period.unit === 'seconds') return instantFromEpochSec(epochSec(anchor) + BigInt(period.n) * BigInt(k));
  return addDuration(anchor, { unit: period.unit, n: period.n * k }, zone);
}

export function durationSeconds(d: Duration): bigint | null {
  return d.unit === 'seconds' ? BigInt(d.n) : null; // calendar units have no fixed length
}

/** Interval a TimePoint denotes, in epoch seconds, half-open [lo, hi). */
export function timePointInterval(t: TimePoint): { lo: bigint; hi: bigint } | null {
  if (t.precision === 'instant') { const s = epochSec(t.at); return { lo: s, hi: s + 1n }; }
  if (t.zone === null) return null; // zone unknown → caller must widen or abstain
  const start = Temporal.PlainDate.from(t.ymd).toZonedDateTime({ timeZone: t.zone });
  const end = start.add({ days: 1 });
  return { lo: start.epochNanoseconds / 1_000_000_000n, hi: end.epochNanoseconds / 1_000_000_000n };
}

/** Display: UTC with explicit label (ADR-019). */
export function formatInstantUTC(i: Instant): string {
  const z = Temporal.Instant.from(i).toZonedDateTimeISO('UTC');
  const mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][z.month - 1];
  return `${z.day} ${mon} ${z.year}, ${String(z.hour).padStart(2, '0')}:${String(z.minute).padStart(2, '0')} UTC`;
}
