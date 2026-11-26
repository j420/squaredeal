/**
 * Zone-aware resolution of saved relative times (review H-1). Calendar-unit offsets ("3 months after
 * purchase") land on different instants in different merchant time zones — up to ~26 h apart. When
 * the merchant zone was not evidenced, a single instant computed in the default zone can be a day
 * late, so callers get the *range* over every possible zone instead: earliest (safe for reminders)
 * and latest (needed to know when a boundary has certainly passed).
 */
import { Temporal, addDuration, type Duration, type Instant } from '@sd/domain';

export type TimeRef = { kind: 'absolute'; at: Instant } | { kind: 'after_purchase'; offset: Duration };
export type InstantBounds = { earliest: Instant; latest: Instant; exact: boolean };

/** Fixed offsets −12:00 … +14:00 in 15-minute steps: covers every real-world UTC offset. */
const OFFSETS: string[] = (() => {
  const out: string[] = [];
  for (let m = -12 * 60; m <= 14 * 60; m += 15) {
    const a = Math.abs(m);
    out.push(`${m < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`);
  }
  return out;
})();

/**
 * Resolve a saved TimeRef. Exact when absolute, when the offset is in seconds (zone-independent), or
 * when the zone is evidenced; otherwise the min/max over all fixed offsets and the computing zone.
 */
export function resolveTimeRef(ref: TimeRef, purchaseAt: Instant, zone: string, zoneEvidenced: boolean): InstantBounds {
  if (ref.kind === 'absolute') return { earliest: ref.at, latest: ref.at, exact: true };
  if (zoneEvidenced || ref.offset.unit === 'seconds') {
    const at = addDuration(purchaseAt, ref.offset, zone);
    return { earliest: at, latest: at, exact: true };
  }
  return boundsOver((z) => addDuration(purchaseAt, ref.offset, z), zone);
}

/** Min/max of an instant-valued function over every possible zone offset (plus `zone`). */
export function boundsOver(f: (zone: string) => Instant, zone: string): InstantBounds {
  let lo = f(zone), hi = lo;
  for (const z of OFFSETS) {
    const v = f(z);
    if (Temporal.Instant.compare(v, lo) < 0) lo = v;
    if (Temporal.Instant.compare(v, hi) > 0) hi = v;
  }
  return { earliest: lo, latest: hi, exact: lo === hi };
}
