/** F42 thin: reminder derivation + RFC 5545 output and injection resistance. */
import { describe, expect, it } from 'vitest';
import { buildIcs, computeReminder, escapeText, foldLine, isControl, reminderInputFromReceipt, validateIcs, type ReminderInput } from '../src/index.js';
import { receiptFor, unk } from './fixtures.js';

const base = (over: Partial<ReminderInput> = {}): ReminderInput => ({
  receiptId: 'rcpt_fictionalstreams01', kind: 'cancel_reminder', merchantLabel: 'Fictional Streams',
  cutoff: '2026-12-03T12:00:00Z', inclusivity: 'before', effectiveOn: 'completion',
  processing: { maxSec: String(72 * 3600), maxClosed: true }, cutoffNote: null, bufferSec: String(24 * 3600), dtstamp: '2026-11-26T10:00:00Z', ...over,
});

/** Unfold and return property names (independent tiny parser for the tests). */
function props(ics: string): string[] {
  return ics.replace(/\r\n[ \t]/g, '').split('\r\n').filter(Boolean).map((l) => l.split(/[;:]/, 1)[0] ?? '');
}

describe('F42 reminder time', () => {
  it('cutoff − max processing − 1 s (strict before) − buffer, in UTC', () => {
    // 3 Dec 12:00 − 72 h − 1 s − 24 h = 29 Nov 11:59:59
    expect(computeReminder(base())).toEqual({ ok: true, at: '2026-11-29T11:59:59Z', assumptions: [] });
    expect(computeReminder(base({ inclusivity: 'at_or_before' }))).toMatchObject({ at: '2026-11-29T12:00:00Z' });
    expect(computeReminder(base({ processing: { maxSec: String(72 * 3600), maxClosed: false } }))).toMatchObject({ at: '2026-11-29T12:00:00Z' });
    expect(computeReminder(base({ effectiveOn: 'request', processing: null }))).toMatchObject({ at: '2026-12-02T11:59:59Z' });
  });
  it('missing cutoff or (when completion may matter) missing processing bound → no event', () => {
    expect(computeReminder(base({ cutoff: null }))).toEqual({ ok: false, reason: 'cutoff_unknown' });
    expect(computeReminder(base({ processing: null }))).toEqual({ ok: false, reason: 'processing_unknown' });
    expect(computeReminder(base({ effectiveOn: null, processing: null }))).toEqual({ ok: false, reason: 'processing_unknown' });
    expect(computeReminder(base({ bufferSec: '-5' }))).toEqual({ ok: false, reason: 'invalid_buffer' });
    expect(computeReminder(base({ dtstamp: '2026-12-01T00:00:00Z' }))).toEqual({ ok: false, reason: 'reminder_time_passed' });
  });
  it('unknown inclusivity/effectiveOn take the conservative (earlier) reading and say so', () => {
    const r = computeReminder(base({ inclusivity: null, effectiveOn: null }));
    expect(r).toMatchObject({ ok: true, at: '2026-11-29T11:59:59Z' });
    expect(r.ok && r.assumptions.length).toBe(2);
  });
  it('from a saved receipt: the evidenced cutoff (purchase + 3 months) is used; unknown cutoff → no event', () => {
    const rec = receiptFor('intro');
    const inp = reminderInputFromReceipt(rec, { bufferSec: String(48 * 3600), dtstamp: rec.createdAt });
    expect(inp.cutoff).toBe('2027-02-26T10:00:00Z');
    // effectiveOn=request in the fixture → processing not needed: 26 Feb 10:00 − 1 s − 48 h
    expect(computeReminder(inp)).toMatchObject({ ok: true, at: '2027-02-24T09:59:59Z' });
    const weak = { ...rec, cancellation: { ...rec.cancellation, cutoff: unk<never>() } };
    expect(computeReminder(reminderInputFromReceipt(weak, { bufferSec: '0', dtstamp: rec.createdAt }))).toEqual({ ok: false, reason: 'cutoff_unknown' });
  });
});

describe('review H-1: merchant zone not evidenced', () => {
  // Purchase 30 Mar 22:00 UTC; cutoff = purchase + 3 calendar months. In UTC that is 30 Jun 22:00Z,
  // but for a merchant in Asia/Tokyo (UTC+9, 31 Mar 07:00 local) it is 29 Jun 22:00Z — a day earlier.
  const rec = { ...receiptFor('intro'), purchaseAt: '2026-03-30T22:00:00Z' };
  it('relative cutoff without an evidenced zone → earliest possible cutoff over all zones (never late), with a stated assumption', () => {
    const unev = { ...rec, decision: { ...rec.decision, zoneEvidenced: false } };
    const inp = reminderInputFromReceipt(unev, { bufferSec: '0', dtstamp: '2026-03-30T22:00:00Z' });
    expect(inp.cutoff).toBe('2026-06-29T22:00:00Z');
    const r = computeReminder(inp);
    expect(r).toMatchObject({ ok: true, at: '2026-06-29T21:59:59Z' });
    expect(r.ok && r.assumptions[0]).toMatch(/time zone not evidenced/);
  });
  it('with an evidenced zone the cutoff is exact in that zone', () => {
    const ev = { ...rec, decision: { ...rec.decision, zone: 'UTC', zoneEvidenced: true } };
    expect(reminderInputFromReceipt(ev, { bufferSec: '0', dtstamp: rec.purchaseAt }).cutoff).toBe('2026-06-30T22:00:00Z');
    const tokyo = { ...rec, decision: { ...rec.decision, zone: 'Asia/Tokyo', zoneEvidenced: true } };
    expect(reminderInputFromReceipt(tokyo, { bufferSec: '0', dtstamp: rec.purchaseAt }).cutoff).toBe('2026-06-29T22:00:00Z');
  });
  it('receipts from a decision without an evidenced zone record zoneEvidenced=false', () => {
    expect(receiptFor('intro', { zone: 'missing' }).decision.zoneEvidenced).toBe(false);
    expect(receiptFor('intro').decision.zoneEvidenced).toBe(true);
  });
});

describe('F42 RFC 5545 output', () => {
  it('well-formed: CRLF, allowlisted properties only, UTC Z times, VALARM DISPLAY', async () => {
    const r = await buildIcs(base());
    if (!r.ok) throw new Error('expected event');
    expect(validateIcs(r.ics).ok).toBe(true);
    expect(r.ics).toContain('DTSTART:20261129T115959Z\r\n');
    expect(r.ics).toContain('DTSTAMP:20261126T100000Z\r\n');
    expect(props(r.ics)).toEqual(['BEGIN', 'VERSION', 'PRODID', 'CALSCALE', 'BEGIN', 'UID', 'DTSTAMP', 'DTSTART', 'SUMMARY', 'DESCRIPTION', 'BEGIN', 'ACTION', 'DESCRIPTION', 'TRIGGER', 'END', 'END', 'END']);
    for (const banned of ['METHOD', 'ATTENDEE', 'ORGANIZER', 'ATTACH', 'URL']) expect(props(r.ics)).not.toContain(banned);
    expect(r.ics).not.toMatch(/\r(?!\n)|(?<!\r)\n/);
  });
  it('deterministic UID from receipt id + kind (same input → same UID; other receipt → other UID)', async () => {
    const a = await buildIcs(base()), b = await buildIcs(base({ dtstamp: '2026-11-27T00:00:00Z', merchantLabel: 'Other' }));
    const c = await buildIcs(base({ receiptId: 'rcpt_anotherreceipt01' }));
    if (!a.ok || !b.ok || !c.ok) throw new Error('expected events');
    expect(a.uid).toBe(b.uid);
    expect(a.uid).not.toBe(c.uid);
    expect(a.uid).toMatch(/^[0-9a-f]{32}@square-deal\.invalid$/);
  });
  it('injection: a label with CRLF + "ATTENDEE:mailto:x" (and LF, CR, NUL, bidi) cannot create a property or component', async () => {
    const evil = 'Evil\r\nATTENDEE:mailto:x\nEND:VEVENT\rBEGIN:VEVENT\u0000\u202EURL:http://x';
    const r = await buildIcs(base({ merchantLabel: evil }));
    if (!r.ok) throw new Error('expected event');
    expect(validateIcs(r.ics).ok).toBe(true);
    expect(props(r.ics).filter((p) => p === 'ATTENDEE' || p === 'URL')).toEqual([]);
    expect(props(r.ics).filter((p) => p === 'BEGIN')).toHaveLength(3);
    const summary = r.ics.replace(/\r\n[ \t]/g, '').split('\r\n').find((l) => l.startsWith('SUMMARY:')) ?? '';
    expect([...summary].filter((ch) => isControl(ch.codePointAt(0) ?? 0))).toEqual([]);
    expect([...summary.slice('SUMMARY:Cancellation reminder: '.length).replace(/\\(.)/g, '$1')].length).toBeLessThanOrEqual(60);
  });
  it('TEXT escaping of backslash, semicolon, comma and newline', () => {
    expect(escapeText('a\\b;c,d\ne\r\nf')).toBe('a\\\\b\\;c\\,d\\ne\\nf');
    expect(escapeText('x\u0007\u007f\u0085y')).toBe('xy');
  });
  it('folding at 75 octets never splits a UTF-8 sequence; unfolding restores the line', () => {
    const line = 'SUMMARY:' + 'é€😀a'.repeat(40);
    const folded = foldLine(line);
    for (const l of folded.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe(line);
    expect(folded).not.toContain('�');
  });
  it('validator rejects foreign properties and bare LF (sensitivity)', () => {
    expect(validateIcs('BEGIN:VCALENDAR\r\nATTENDEE:mailto:x\r\nEND:VCALENDAR\r\n')).toEqual({ ok: false, reason: 'property not allowed: ATTENDEE' });
    expect(validateIcs('BEGIN:VCALENDAR\nEND:VCALENDAR\r\n').ok).toBe(false);
  });
  it('no event when the cutoff is unknown', async () => {
    expect(await buildIcs(base({ cutoff: null }))).toEqual({ ok: false, reason: 'cutoff_unknown' });
  });
});
