/**
 * Display formatting. Money goes through the domain's exact formatter (BigInt minor units, never
 * floats); an absent amount is the word "unknown", never $0. Instants are shown in UTC (labelled)
 * plus the viewer's local time through Intl (ADR-019). Display only: never parse these strings back.
 */
import { Temporal, formatInstantUTC, formatMoney, type Duration, type Instant, type Money } from '@sd/domain';

export const UNKNOWN_WORD = 'unknown';

/** Exact money string; `null` (unknown) renders as "unknown", never as a number. */
export function fmtMoney(m: Money | null | undefined): string {
  return m ? formatMoney(m) : UNKNOWN_WORD;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** UTC with explicit label. Seconds are shown only when non-zero so 11:59:59 is never shown as 11:59. */
export function fmtInstantUTC(i: Instant): string {
  const z = Temporal.Instant.from(i).toZonedDateTimeISO('UTC');
  if (z.second === 0) return formatInstantUTC(i);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${z.day} ${MONTHS[z.month - 1] ?? ''} ${z.year}, ${p(z.hour)}:${p(z.minute)}:${p(z.second)} UTC`;
}

export type FormatOptions = {
  /** IANA zone for the "your time" rendering; undefined = the viewer's default zone. */
  localZone?: string | undefined;
  /** BCP 47 locale for the local rendering; undefined = the viewer's default. */
  locale?: string | undefined;
};

/**
 * True when the viewer's zone shows this instant exactly as UTC does (offset 0 at that instant), so a
 * "(your time: …)" note would only repeat it. Unknown zone → false (the note is kept).
 */
export function localSameAsUTC(i: Instant, o: FormatOptions = {}): boolean {
  try {
    const zone = o.localZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return Temporal.Instant.from(i).toZonedDateTimeISO(zone).offsetNanoseconds === 0;
  } catch {
    return false;
  }
}

/** The same instant in the viewer's zone, labelled with the zone name. Null if Intl rejects the zone. */
export function fmtInstantLocal(i: Instant, o: FormatOptions = {}): string | null {
  try {
    const ms = Number(Temporal.Instant.from(i).epochMilliseconds);
    const opts: Intl.DateTimeFormatOptions = {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
    };
    if (Temporal.Instant.from(i).toZonedDateTimeISO('UTC').second !== 0) opts.second = '2-digit';
    if (o.localZone !== undefined) opts.timeZone = o.localZone;
    return new Intl.DateTimeFormat(o.locale, opts).format(ms);
  } catch {
    return null;
  }
}

/** Plain-language duration from a decimal-seconds string: "24 h", "72 h", "1 h 30 min", "45 s". */
export function fmtSeconds(sec: string | bigint): string {
  let s = typeof sec === 'bigint' ? sec : BigInt(sec);
  if (s === 0n) return '0 s';
  const parts: string[] = [];
  const h = s / 3600n; s %= 3600n;
  const m = s / 60n; s %= 60n;
  if (h > 0n) parts.push(`${h} h`);
  if (m > 0n) parts.push(`${m} min`);
  if (s > 0n) parts.push(`${s} s`);
  return parts.join(' ');
}

/** "every year", "every 2 months", "every 7 days", "every 24 h". */
export function fmtPeriod(d: Duration): string {
  if (d.unit === 'seconds') return `every ${fmtSeconds(d.n)}`;
  const word = d.unit === 'calendar_day' ? 'day' : d.unit === 'calendar_month' ? 'month' : 'year';
  return d.n === 1 ? `every ${word}` : `every ${d.n} ${word}s`;
}

/** "after 7 days", "after 1 month", "immediately". */
export function fmtOffset(d: Duration): string {
  if (d.unit === 'seconds') return d.n === '0' ? 'at purchase' : `${fmtSeconds(d.n)} after purchase`;
  const word = d.unit === 'calendar_day' ? 'day' : d.unit === 'calendar_month' ? 'month' : 'year';
  return d.n === 0 ? 'at purchase' : `${d.n} ${word}${d.n === 1 ? '' : 's'} after purchase`;
}

/** Short fingerprint for display: "sha256:abcdef12…". Never presented as authentication. */
export function shortDigest(d: string): string {
  const m = /^sha256:([0-9a-f]{64})$/.exec(d);
  return m?.[1] ? `sha256:${m[1].slice(0, 12)}…` : 'invalid fingerprint';
}
