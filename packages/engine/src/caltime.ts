/**
 * Calendar arithmetic with dependency notes (G1 review FR-2/MT-1/MT-8). Values are identical to the
 * domain `addDuration` / `nthOccurrence`; in addition each result says whether it depended on the
 * time zone, on the month-end `constrain` policy or on DST disambiguation, so the engine can refuse
 * definite assurance that rests on an unevidenced zone or policy.
 */
import { Temporal, type Duration, type TimeRef } from '@sd/domain';

export type CalNote = { zone: boolean; monthEnd: boolean; dst: boolean };
export type CalResult = { t: bigint; note: CalNote | null };

/** Instants past the Temporal range are represented by this sentinel (always after any horizon). */
export const BEYOND_RANGE = 1n << 52n;

const NS = 1_000_000_000n;

/** anchor + d in `zone`. Out-of-range results map to BEYOND_RANGE (durations are non-negative). */
export function calAdd(anchor: bigint, d: Duration, zone: string): CalResult {
  if (anchor >= BEYOND_RANGE) return { t: BEYOND_RANGE, note: null };
  if (d.unit === 'seconds') {
    const t = anchor + BigInt(d.n);
    return { t: t >= BEYOND_RANGE ? BEYOND_RANGE : t, note: null };
  }
  if (d.n === 0) return { t: anchor, note: null };
  const unit = d.unit === 'calendar_day' ? 'days' : d.unit === 'calendar_month' ? 'months' : 'years';
  try {
    const z = Temporal.Instant.fromEpochNanoseconds(anchor * NS).toZonedDateTimeISO(zone);
    const out = z.add({ [unit]: d.n }, { overflow: 'constrain' });
    const monthEnd = d.unit !== 'calendar_day' && out.day !== z.day;
    let dst = false;
    try {
      z.toPlainDateTime().add({ [unit]: d.n }, { overflow: 'constrain' }).toZonedDateTime(zone, { disambiguation: 'reject' });
    } catch { dst = true; }
    return { t: out.epochNanoseconds / NS, note: { zone: true, monthEnd, dst } };
  } catch (e) {
    if (e instanceof RangeError) return { t: BEYOND_RANGE, note: null };
    throw e;
  }
}

/** k-th occurrence from an anchor (anchor + k·period computed from the anchor, no drift). */
export function calNth(anchor: bigint, period: Duration, k: number, zone: string): CalResult {
  if (period.unit === 'seconds') return calAdd(anchor, { unit: 'seconds', n: (BigInt(period.n) * BigInt(k)).toString() }, zone);
  return calAdd(anchor, { unit: period.unit, n: period.n * k }, zone);
}

export function calRef(t: TimeRef, purchase: bigint, zone: string): CalResult {
  if (t.kind === 'absolute') return { t: Temporal.Instant.from(t.at).epochNanoseconds / NS, note: null };
  return calAdd(purchase, t.offset, zone);
}
