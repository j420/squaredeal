/**
 * Demo clock arithmetic. All values are epoch milliseconds interpreted in UTC, minute precision.
 * UTC has no DST, so a calendar day is exactly 86 400 000 ms (JS time ignores leap seconds).
 * Month/year arithmetic is calendar-based and clamps to the last day of the target month
 * (31 Jan + 1 month = 28/29 Feb; 29 Feb 2028 + 12 months = 28 Feb 2029).
 */
export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
/** Used only if the browser's own clock is outside the supported range. */
export const FALLBACK_CLOCK_MS = Date.UTC(2026, 11, 1, 0, 0); // 2026-12-01T00:00Z
export const MIN_YEAR = 2000;
export const MAX_YEAR = 2099;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const pad = (n: number): string => String(n).padStart(2, '0');

export function inRange(ms: number): boolean {
  if (!Number.isFinite(ms) || ms % 60_000 !== 0) return false;
  const y = new Date(ms).getUTCFullYear();
  return y >= MIN_YEAR && y <= MAX_YEAR;
}

/**
 * The demo clock's default: the viewer's current time, rounded down to the whole minute (UTC).
 * Pages therefore never go stale; judges can still move the clock for lifecycle demos.
 */
export function currentClockMs(nowMs: number = Date.now()): number {
  const floored = Math.floor(nowMs / 60_000) * 60_000;
  return inRange(floored) ? floored : FALLBACK_CLOCK_MS;
}

/** Parses "YYYY-MM-DDTHH:MMZ" (URL form) or "YYYY-MM-DDTHH:MM" (input form, read as UTC). Strict: no rollover. */
export function parseClock(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})Z?$/.exec(text);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), h = Number(m[4]), mi = Number(m[5]);
  const ms = Date.UTC(y, mo - 1, d, h, mi);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d
    || back.getUTCHours() !== h || back.getUTCMinutes() !== mi) return null; // e.g. 2026-02-30 or 24:00
  return inRange(ms) ? ms : null;
}

/** "YYYY-MM-DDTHH:MM" without zone: the value of the <input type="datetime-local">, labelled UTC. */
export function toInputValue(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
export const toUrlValue = (ms: number): string => `${toInputValue(ms)}Z`;

export const addDays = (ms: number, days: number): number => ms + days * DAY_MS;

export function addMonths(ms: number, months: number): number {
  const d = new Date(ms);
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + months;
  const y = Math.floor(total / 12), mo = total - y * 12;
  const lastDay = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  return Date.UTC(y, mo, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes());
}

/** Deterministic, locale-independent UTC rendering, e.g. "Tue 8 Dec 2026, 00:00 UTC". */
export function formatUtc(ms: number): string {
  const d = new Date(ms);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

let localFmt: Intl.DateTimeFormat | null = null;
/** The viewer's local time via Intl. Display only; never used for any computation. */
export function formatLocal(ms: number): string {
  localFmt ??= new Intl.DateTimeFormat(undefined, {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  });
  return localFmt.format(ms);
}
