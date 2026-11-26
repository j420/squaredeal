/**
 * ICS reminder export (F42 thin; IMPLEMENTATION_PLAN §8.2, §9 "ICS injection").
 *
 * Reminder time = evidenced cancellation cutoff − max processing − configurable buffer. If the
 * cutoff, or (when completion may matter) the processing bound, is not determinate → no event.
 * Conservative readings: unknown inclusivity is treated as strict "before"; unknown effectiveOn is
 * treated as "completion" (needs the processing bound). Earlier is never late.
 *
 * Output is RFC 5545 built from typed fields only: CRLF line ends, 75-octet folding without
 * splitting UTF-8 sequences, TEXT escaping (\\ \; \, \n), other control characters stripped, a fixed
 * property allowlist (no METHOD/ATTENDEE/ORGANIZER/ATTACH/URL), deterministic UID, UTC 'Z' times.
 * A reminder is advisory: never proof that anything was cancelled.
 */
import { Temporal, epochSec, instantFromEpochSec, type Instant } from '@sd/domain';
import { resolveTimeRef } from './zone.js';
import { sha256Hex } from './util.js';
import type { ReceiptRecord } from './receipt.js';

export type ReminderKind = 'cancel_reminder';
export type ReminderInput = {
  receiptId: string;
  kind: ReminderKind;
  /** Untrusted display label; sanitized and truncated to 60 characters. */
  merchantLabel: string;
  cutoff: Instant | null;
  inclusivity: 'before' | 'at_or_before' | null;
  effectiveOn: 'request' | 'completion' | null;
  processing: { maxSec: string; maxClosed: boolean } | null;
  /** Set when the cutoff is the earliest over all possible merchant zones (zone not evidenced). */
  cutoffNote: string | null;
  /** Configurable safety buffer before the latest safe request, seconds. */
  bufferSec: string;
  /** Creation time (explicit clock); also the "now" below which a reminder is pointless. */
  dtstamp: Instant;
};

export type ReminderTime = { ok: true; at: Instant; assumptions: string[] } | { ok: false; reason: 'cutoff_unknown' | 'processing_unknown' | 'invalid_buffer' | 'reminder_time_passed' };

export function computeReminder(r: ReminderInput): ReminderTime {
  if (r.cutoff === null) return { ok: false, reason: 'cutoff_unknown' };
  if (!/^(0|[1-9]\d{0,12})$/.test(r.bufferSec)) return { ok: false, reason: 'invalid_buffer' };
  const assumptions: string[] = r.cutoffNote === null ? [] : [r.cutoffNote];
  let dmax = 0n;
  if (r.effectiveOn !== 'request') {
    if (r.processing === null) return { ok: false, reason: 'processing_unknown' };
    const m = BigInt(r.processing.maxSec);
    dmax = r.processing.maxClosed ? m : m > 0n ? m - 1n : 0n;
    if (r.effectiveOn === null) assumptions.push('effective time not evidenced: assumed cancellation takes effect on completion (earliest reminder)');
  }
  const strict = r.inclusivity !== 'at_or_before';
  if (r.inclusivity === null) assumptions.push('cutoff inclusivity not evidenced: assumed strictly before');
  const at = epochSec(r.cutoff) - dmax - (strict ? 1n : 0n) - BigInt(r.bufferSec);
  if (at <= epochSec(r.dtstamp)) return { ok: false, reason: 'reminder_time_passed' };
  return { ok: true, at: instantFromEpochSec(at), assumptions };
}

/** Reminder input from the saved receipt's determinate facts only. */
export function reminderInputFromReceipt(rec: ReceiptRecord, opts: { bufferSec: string; dtstamp: Instant }): ReminderInput {
  const c = rec.cancellation;
  const det = <T>(f: { kind: string; value?: T }): T | null => (f.kind === 'observed' || f.kind === 'derived' ? (f.value as T) : null);
  const cut = det(c.cutoff);
  // Review H-1: a relative calendar cutoff without an evidenced merchant zone may fall up to ~26 h
  // earlier than in the default zone. Use the earliest instant over every possible zone: never late.
  const b = cut === null ? null : resolveTimeRef(cut, rec.purchaseAt, rec.decision.zone, rec.decision.zoneEvidenced);
  const cutoff = b === null ? null : b.earliest;
  const cutoffNote = b !== null && !b.exact ? 'merchant time zone not evidenced: used the earliest possible cutoff over all time zones' : null;
  return {
    receiptId: rec.receiptId, kind: 'cancel_reminder', merchantLabel: rec.merchantLabel, cutoff, cutoffNote,
    inclusivity: det(c.inclusivity), effectiveOn: det(c.effectiveOn), processing: det(c.processing),
    bufferSec: opts.bufferSec, dtstamp: opts.dtstamp,
  };
}

// ── RFC 5545 text handling ───────────────────────────────────────────────────────────────────

/** C0 (incl. TAB; CR/LF are handled before this), DEL, C1, line/paragraph separators, bidi/zero-width controls. */
export function isControl(cp: number): boolean {
  return cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029 || (cp >= 0x200b && cp <= 0x200f)
    || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || cp === 0xfeff;
}
const mapControls = (s: string, repl: string): string => [...s].map((ch) => (isControl(ch.codePointAt(0) ?? 0) ? repl : ch)).join('');

/** RFC 5545 §3.3.11 TEXT escaping. Newlines become the two characters "\n"; other controls are removed. */
export function escapeText(s: string): string {
  return s.normalize('NFC').split(/\r\n|\r|\n/).map((part) => mapControls(part, '')).join('\n')
    .replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

/** Single-line display label: controls/newlines → space, collapsed, ≤ max code points. */
export function sanitizeLabel(s: string, max = 60): string {
  const flat = mapControls(s.normalize('NFC'), ' ').replace(/\s+/g, ' ').trim();
  return [...flat].slice(0, max).join('');
}

/** Fold a content line at 75 octets (continuations start with one space), never splitting a code point. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '', curBytes = 0, limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (curBytes + n > limit) { out.push(cur); cur = ' '; curBytes = 1; limit = 75; }
    cur += ch; curBytes += n;
  }
  out.push(cur);
  return out.join('\r\n');
}

const fmtUtc = (i: Instant): string => {
  const z = Temporal.Instant.from(i).toZonedDateTimeISO('UTC');
  const p = (n: number, w = 2): string => String(n).padStart(w, '0');
  return `${p(z.year, 4)}${p(z.month)}${p(z.day)}T${p(z.hour)}${p(z.minute)}${p(z.second)}Z`;
};

export const ALLOWED_ICS_PROPERTIES: ReadonlySet<string> = new Set([
  'BEGIN', 'END', 'VERSION', 'PRODID', 'CALSCALE', 'UID', 'DTSTAMP', 'DTSTART', 'SUMMARY', 'DESCRIPTION', 'ACTION', 'TRIGGER',
]);
const ALLOWED_COMPONENTS = new Set(['VCALENDAR', 'VEVENT', 'VALARM']);

/** Unfold and check an ICS text: CRLF only, ≤75 octets per line, allowlisted properties/components. */
export function validateIcs(text: string): { ok: true; lines: string[] } | { ok: false; reason: string } {
  if (!text.endsWith('\r\n')) return { ok: false, reason: 'missing final CRLF' };
  if (/\r(?!\n)|(?<!\r)\n/.test(text)) return { ok: false, reason: 'bare CR or LF' };
  const physical = text.slice(0, -2).split('\r\n');
  const enc = new TextEncoder();
  for (const l of physical) if (enc.encode(l).length > 75) return { ok: false, reason: 'line longer than 75 octets' };
  const lines: string[] = [];
  for (const l of physical) {
    if (l.startsWith(' ') || l.startsWith('\t')) { if (lines.length === 0) return { ok: false, reason: 'continuation first' }; lines[lines.length - 1] += l.slice(1); }
    else lines.push(l);
  }
  const stack: string[] = [];
  for (const l of lines) {
    const m = /^([A-Z][A-Z0-9-]*)(;[^:]*)?:(.*)$/.exec(l);
    if (!m) return { ok: false, reason: 'malformed content line' };
    const [, name = '', , value = ''] = m;
    if (!ALLOWED_ICS_PROPERTIES.has(name)) return { ok: false, reason: `property not allowed: ${name}` };
    if (name === 'BEGIN') { if (!ALLOWED_COMPONENTS.has(value)) return { ok: false, reason: `component not allowed: ${value}` }; stack.push(value); }
    if (name === 'END' && stack.pop() !== value) return { ok: false, reason: 'unbalanced component' };
    if ([...value].some((ch) => isControl(ch.codePointAt(0) ?? 0))) return { ok: false, reason: 'control character in value' };
  }
  if (stack.length !== 0) return { ok: false, reason: 'unclosed component' };
  return { ok: true, lines };
}

export const ICS_SUMMARY_PREFIX = 'Cancellation reminder: ';
export const ICS_DESCRIPTION = 'Advisory reminder from a receipt saved in Square Deal. Check the current terms on the merchant site before acting. This reminder does not show that anything was cancelled.';

export type IcsResult = { ok: true; ics: string; at: Instant; uid: string; assumptions: string[] } | { ok: false; reason: Extract<ReminderTime, { ok: false }>['reason'] };

export async function buildIcs(input: ReminderInput): Promise<IcsResult> {
  const t = computeReminder(input);
  if (!t.ok) return t;
  const uid = `${(await sha256Hex(`${input.receiptId}|${input.kind}`)).slice(0, 32)}@square-deal.invalid`;
  const label = sanitizeLabel(input.merchantLabel) || 'saved receipt';
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Square Deal//Records 1//EN', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${fmtUtc(input.dtstamp)}`, `DTSTART:${fmtUtc(t.at)}`,
    `SUMMARY:${escapeText(ICS_SUMMARY_PREFIX + label)}`, `DESCRIPTION:${escapeText(ICS_DESCRIPTION)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText('Cancellation reminder')}`, 'TRIGGER:PT0S', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  const ics = lines.map(foldLine).join('\r\n') + '\r\n';
  const v = validateIcs(ics);
  if (!v.ok) throw new Error(`internal ICS self-check failed: ${v.reason}`);
  return { ok: true, ics, at: t.at, uid, assumptions: t.assumptions };
}
