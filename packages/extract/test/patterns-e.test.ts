/**
 * F29 Scan: language gate (H) and the two E detectors — resetting countdown (only an OBSERVED reset
 * across two reads, never inferred from the clock) and guilt-worded decline (exact button label plus
 * a fixed neutral alternative). Synthetic, fictional fixtures. Real pipeline: rules → validate →
 * compile → scanPage.
 */
import { describe, expect, it } from 'vitest';
import { checkRef, type CaptureResult, type Evidence } from '@sd/domain';
import { compileOffer, rulesExtract, scanPage, validateProposal, NEUTRAL_DECLINE, type PatternFinding } from '../src/index.js';
import { scanPatterns } from '../src/patterns/scan.js';
import { CTX, capture, type S } from './fixtures.js';

// Synthetic, fictional fixtures (test-only; same shapes as patterns.test.ts, which is not imported so its tests do not run twice).
type Sc = S & { controlId?: string };
function build(snips: Sc[], controls: CaptureResult['controls']): CaptureResult {
  const c = capture(snips, controls);
  return { ...c, snippets: c.snippets.map((s, i) => (snips[i]?.controlId ? { ...s, controlId: snips[i]!.controlId } : s)) };
}
function later(c: CaptureResult, rev = 'cd', at = '2026-11-26T00:05:00Z'): CaptureResult {
  return { ...c, revision: `sha256:${rev.repeat(32)}`, capturedAt: at, requestId: 'req_test0002' };
}
const renewalPage = (): CaptureResult => build([
  { id: 'head', role: 'heading', text: 'Fictional Yoga Club' },
  { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
  { id: 'renew', role: 'terms', text: 'Your membership renews automatically every year at $119.88 until you cancel. Cancel before your trial ends to avoid being charged.' },
  { id: 'proc', role: 'terms', text: 'Cancellation requests are processed within 72 hours.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
], []);
const addOnPage = (): CaptureResult => build([
  { id: 'head', role: 'heading', text: 'Fictional Tea Sampler' },
  { id: 'price', role: 'price', text: 'One-time purchase: $26.99' },
  { id: 'fees', role: 'notice', text: 'Prices include taxes and delivery.' },
  { id: 'gift', role: 'control_label', text: 'Add gift wrap — $4.00 today' },
  { id: 'gift_hint', role: 'notice', text: 'Optional. You can remove it before paying.', controlId: 'ctl_gift' },
  { id: 'total', role: 'total', text: 'Due today: $30.99' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
], [{ controlId: 'ctl_gift', kind: 'checkbox', labelEvidenceId: 'ev_gift', state: 'checked', disabled: false, group: null }]);

async function compiled(c: CaptureResult) {
  const v = validateProposal(rulesExtract(c), c);
  expect(v.proposal).not.toBeNull();
  return compileOffer(v.proposal!, c, { ...CTX, now: c.capturedAt > CTX.now ? c.capturedAt : CTX.now });
}
async function scan(c: CaptureResult, first: CaptureResult | null = c) {
  const r = await compiled(c);
  return { result: scanPage({ capture: c, offer: r.offer, firstCapture: first }), evidence: r.evidence };
}
const of = (fs: PatternFinding[], cat: PatternFinding['category']) => fs.filter((f) => f.category === cat);
const withLang = (c: CaptureResult, language: string): CaptureResult => ({ ...c, language });

describe('F29 language gate (H language subset)', () => {
  it('a non-English or undetermined page is not_checked — no finding even for English-looking renewal text', async () => {
    for (const lang of ['fr', 'und', 'de-DE', 'eng', 'enx']) {
      const { result } = await scan(withLang(renewalPage(), lang));
      expect(result).toEqual({ status: 'not_checked', reason: 'language_not_supported', findings: [] });
    }
    const pre = await scan(withLang(addOnPage(), 'fr'));
    const preEn = await scan(addOnPage());
    expect(of(preEn.result.findings, 'preselected_optional_addon').map((f) => f.status)).toEqual(['observed']);
    expect(pre.result.status).toBe('not_checked');
  });

  it('control: the same pages declared English (en, en-US, EN-gb) are checked and noted', async () => {
    for (const lang of ['en', 'en-US', 'EN-gb']) {
      const { result } = await scan(withLang(renewalPage(), lang));
      expect(result.status).toBe('checked');
      expect(of(result.findings, 'renewal_not_near_price').map((f) => f.status)).toEqual(['observed']);
    }
  });

  it('an offer from another revision is not_checked (revision_mismatch), and scanPatterns gives no findings', async () => {
    const c = renewalPage();
    const r = await compiled(c);
    const next = later(c);
    expect(scanPage({ capture: next, offer: r.offer, firstCapture: c })).toEqual({ status: 'not_checked', reason: 'revision_mismatch', findings: [] });
    expect(scanPatterns({ capture: withLang(c, 'fr'), offer: r.offer, firstCapture: c })).toEqual([]);
  });
});

// ── resetting countdown ─────────────────────────────────────────────────────────────────────
const countdownPage = (time: string | null, o: { rev?: string; at?: string; vis?: 'visible' | 'suspicious'; text?: string; twice?: boolean } = {}): CaptureResult => {
  const timer: Sc[] = time === null ? [] : [{ id: 'timer', role: 'notice', text: o.text ?? `Your discount is reserved — offer ends in ${time}`, ...(o.vis ? { vis: o.vis } : {}) }];
  if (o.twice && time !== null) timer.push({ id: 'timer2', role: 'other', text: `Your discount is reserved — offer ends in ${time}` });
  const snips: Sc[] = [
    { id: 'head', role: 'heading', text: 'Fictional Tea Sampler' },
    { id: 'price', role: 'price', text: 'One-time purchase: $26.99' },
    ...timer,
    { id: 'total', role: 'total', text: 'Due today: $26.99' },
    { id: 'fees', role: 'notice', text: 'Prices include taxes and delivery.' },
  ];
  const c = build(snips, []);
  return o.rev ? later(c, o.rev, o.at ?? '2026-11-26T00:05:00Z') : c;
};
const CD = 'resetting_countdown' as const;

describe('F29 (E) resetting countdown — only an observed reset across two reads', () => {
  it('positive: the same countdown shows MORE time on the later read → observed, with both readings and an exact quote', async () => {
    const first = countdownPage('07:12');
    const now = countdownPage('09:58', { rev: 'cd' });
    const { result, evidence } = await scan(now, first);
    const f = of(result.findings, CD);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ status: 'observed', confidence: 'none', unknownBecause: null, subject: { kind: 'page_text', id: 'ev_timer' } });
    expect(f[0]!.observedFacts).toEqual([
      expect.objectContaining({ kind: 'quote', evidenceId: 'ev_timer', quote: 'Your discount is reserved — offer ends in 09:58', about: 'countdown' }),
      { kind: 'countdown_reading', firstTime: '07:12', firstObservedAt: first.capturedAt, currentTime: '09:58', currentObservedAt: now.capturedAt },
    ]);
    const reg = new Map<string, Evidence>(evidence.map((e) => [e.id, e]));
    const q = f[0]!.observedFacts[0]!;
    if (q.kind !== 'quote') throw new Error('quote first');
    expect(checkRef({ evidenceId: q.evidenceId, quote: q.quote, start: q.start, end: q.end }, reg).ok).toBe(true);
  });

  it('"N min M sec" wording is compared the same way', async () => {
    const first = countdownPage('', { text: 'Offer ends in 6 min 10 sec' });
    const now = countdownPage('', { rev: 'cd', text: 'Offer ends in 9 min 50 sec' });
    expect(of((await scan(now, first)).result.findings, CD).map((f) => f.status)).toEqual(['observed']);
  });

  it('honest: a countdown that went down between reads (monotonic) → nothing to note', async () => {
    const { result } = await scan(countdownPage('03:01', { rev: 'cd' }), countdownPage('09:58'));
    expect(result.status).toBe('checked');
    expect(of(result.findings, CD)).toEqual([]);
  });

  it('never inferred from the clock: a long gap between reads with time going down is still nothing; equal time is nothing', async () => {
    const { result } = await scan(countdownPage('09:57', { rev: 'cd', at: '2026-11-26T05:00:00Z' }), countdownPage('09:58'));
    expect(of(result.findings, CD)).toEqual([]);
    const same = await scan(countdownPage('09:58', { rev: 'cd' }), countdownPage('09:58'));
    expect(of(same.result.findings, CD)).toEqual([]);
  });

  it('unknown: a single read (first read is this read, or none) → countdown_single_read, no suggested pattern', async () => {
    const c = countdownPage('09:58');
    for (const first of [c, null]) {
      const f = of((await scan(c, first)).result.findings, CD);
      expect(f).toHaveLength(1);
      expect(f[0]).toMatchObject({ status: 'unknown', unknownBecause: 'countdown_single_read', suspectedPattern: null });
    }
  });

  it('unknown: the first read did not show the same countdown wording, or showed it in another format', async () => {
    const now = countdownPage('09:58', { rev: 'cd' });
    for (const first of [countdownPage(null), countdownPage('', { text: 'Sale ends in 04:12' }), countdownPage('', { text: 'Your discount is reserved — offer ends in 1:04:12' })]) {
      const f = of((await scan(now, first)).result.findings, CD);
      expect(f.map((x) => x.unknownBecause)).toEqual(['countdown_not_in_first_read']);
    }
  });

  it('a first read of ANOTHER page (different URL) is never paired', async () => {
    const first = { ...countdownPage('04:12'), sanitizedUrl: 'https://store.example.test/other' };
    const f = of((await scan(countdownPage('09:58', { rev: 'cd' }), first)).result.findings, CD);
    expect(f.map((x) => x.unknownBecause)).toEqual(['countdown_single_read']);
  });

  it('possibly hidden countdown text is never a premise; clock times and two identical countdowns are not paired', async () => {
    const hidden = await scan(countdownPage('09:58', { rev: 'cd', vis: 'suspicious' }), countdownPage('04:12'));
    expect(of(hidden.result.findings, CD)).toEqual([]);
    const clock = await scan(countdownPage('', { rev: 'cd', text: 'Offer ends in 11:30 pm' }), countdownPage('', { text: 'Offer ends in 10:30 pm' }));
    expect(of(clock.result.findings, CD)).toEqual([]);
    const twice = await scan(countdownPage('09:58', { rev: 'cd', twice: true }), countdownPage('04:12', { twice: true }));
    expect(of(twice.result.findings, CD)).toEqual([]);
  });
});

describe('F29 (E) resetting countdown — review fixes: adjacent cue only; a possible elapsed countdown is unknown', () => {
  const page = (text: string, o: { rev?: string; at?: string } = {}) => countdownPage('', { text, ...o });
  it('a clock time with "left"/"remaining" elsewhere in the sentence is not a countdown (single read and paired reads)', async () => {
    for (const [a, b] of [
      ['Next delivery slot 14:00 — only 3 slots left', 'Next delivery slot 16:00 — only 3 slots left'],
      ['Order by 14:00 for same-day dispatch, 5 remaining in stock', 'Order by 16:00 for same-day dispatch, 5 remaining in stock'],
    ] as const) {
      expect(of((await scan(page(a))).result.findings, CD), a).toEqual([]);
      expect(of((await scan(page(b, { rev: 'cd' }), page(a))).result.findings, CD), b).toEqual([]);
    }
  });

  it('closed rule: a listed cue directly before the time, a clean end of clause → observed', async () => {
    for (const [a, b] of [
      ['Time left: 07:12', 'Time left: 09:58'], ['Offer expires in 07:12', 'Offer expires in 09:58'], ['Sale ends in 07:12!', 'Sale ends in 09:58!'],
      ['Deal ends in 0:07:12', 'Deal ends in 0:09:58'], ['Offer ends in 0 h 10 min', 'Offer ends in 0 h 59 min'],
    ] as const) {
      expect(of((await scan(page(b, { rev: 'cd' }), page(a))).result.findings, CD).map((f) => f.status), b).toEqual(['observed']);
    }
  });

  /** Outside the closed rule: never observed; when the time sits next to countdown-like wording, it is recorded as unknown. */
  const neverObserved = async (a: string, b: string, want: 'ambiguous' | 'none') => {
    for (const r of [await scan(page(a)), await scan(page(b, { rev: 'cd' }), page(a))]) {
      const f = of(r.result.findings, CD);
      expect(f.some((x) => x.status === 'observed'), b).toBe(false);
      expect(f.map((x) => x.unknownBecause), b).toEqual(want === 'none' ? [] : ['countdown_or_clock_time_ambiguous']);
    }
  };

  it('closed rule (lead decision): booking/schedule times, trailing-only cues, labels and words after the time are never observed', async () => {
    for (const [a, b] of [
      // earlier review rounds
      ['Your delivery slot is reserved for 14:00', 'Your delivery slot is reserved for 16:00'],
      ['Your table is held for 19:30', 'Your table is held for 20:00'],
      ['Collection 13:00 remaining slots: 3', 'Collection 15:00 remaining slots: 3'],
      ['Doors open 18:30 remaining seats 4', 'Doors open 19:30 remaining seats 4'],
      ['Next slot 14:00 left', 'Next slot 14:30 left'],
      ['13:00 remaining slots: 3', '15:00 remaining slots: 3'],
      // round 3 reviewer strings
      ['Seats reserved for 19:30:00', 'Seats reserved for 20:30:00'],
      ['Room held for 14 h 00 min check-in', 'Room held for 16 h 00 min check-in'],
      ['23:30 left on platform 2', '23:45 left on platform 2'],
      ['14:00 left to collect', '14:30 left to collect'],
      ['Pickup: 14:00 left', 'Pickup: 14:30 left'],
      ['Departures | 14:00 left.', 'Departures | 14:30 left.'],
      ['Offer ends in 14:00 CET', 'Offer ends in 16:00 CET'],
      ['Offer ends in 14:00 hrs', 'Offer ends in 16:00 hrs'],
      // genuine timers worded outside the rule: dropped on purpose (recall limit, STATUS F29)
      ['Flash sale 07:12 left', 'Flash sale 09:58 left'],
      ['07:12 left to claim this price', '09:58 left to claim this price'],
      ['Only 07:12 left!', 'Only 09:58 left!'],
      ['Tickets reserved for 45:10', 'Tickets reserved for 49:58'],
      // integrator, review round 3: 'reserved/held for' never qualifies (booking times and booked durations)
      ['Your cart is reserved for 07:12', 'Your cart is reserved for 09:58'], ['Tickets held for 07:12.', 'Tickets held for 09:58.'],
      ['Cart held for 0 h 10 min', 'Cart held for 0 h 59 min'],
      ['Table reserved for 19:45', 'Table reserved for 20:15'], ['Tickets held for 18:15', 'Tickets held for 18:45'],
      ['Appointment held for 09:45.', 'Appointment held for 10:15.'], ['Table for two reserved for 7:15', 'Table for two reserved for 7:45'],
      ['Seats reserved for 19:45:00', 'Seats reserved for 20:15:00'], ['Reserved for 07:45 / 2', 'Reserved for 08:15 / 2'],
      ['Parking reserved for 1 h 0 min', 'Parking reserved for 2 h 0 min'], ['Meeting room reserved for 45 min 0 s', 'Meeting room reserved for 50 min 0 s'],
      ['Studio held for 1 h 30 min', 'Studio held for 2 h 0 min'],
      // a date or a day offset after the time points to a clock time
      ['Sale ends in 14:00 · 30/11', 'Sale ends in 16:00 · 30/11'], ['Sale ends in 14:00 (+1)', 'Sale ends in 16:00 (+1)'],
      ['Offer ends in 14:00, 2026-12-01', 'Offer ends in 16:00, 2026-12-01'],
    ] as const) await neverObserved(a, b, 'ambiguous');
  });


  it('confirmation review: minute-only readings use their LOWEST meaning for the elapsed guard', async () => {
    for (const at of ['2026-11-26T00:00:20Z', '2026-11-26T00:00:59Z']) {
      const f = of((await scan(page('Offer ends in 0 h 59 min', { rev: 'cd', at }), page('Offer ends in 0 h 1 min'))).result.findings, CD);
      expect(f.map((x) => x.unknownBecause), at).toEqual(['countdown_may_have_elapsed']);
    }
    const ok = of((await scan(page('Offer ends in 0 h 59 min', { rev: 'cd', at: '2026-11-26T00:01:00Z' }), page('Offer ends in 0 h 10 min'))).result.findings, CD);
    expect(ok.map((x) => x.status)).toEqual(['observed']);
  });

  it('confirmation review: a two-part "07:12" is read as minutes:seconds (the smaller value) for the elapsed guard', async () => {
    // As mm:ss, 07:12 = 432 s < 8 min elapsed → may have ended. Read as h:m it would wrongly be observed.
    const f = of((await scan(page('Offer ends in 09:58', { rev: 'cd', at: '2026-11-26T00:08:00Z' }), page('Offer ends in 07:12'))).result.findings, CD);
    expect(f.map((x) => x.unknownBecause)).toEqual(['countdown_may_have_elapsed']);
  });

  it('a higher later reading after enough time for the first countdown to end → unknown countdown_may_have_elapsed, never observed', async () => {
    const first = page('Offer ends in 0 h 5 min');
    const now = page('Offer ends in 23 h 50 min', { rev: 'cd', at: '2026-11-26T00:20:00Z' });
    const f = of((await scan(now, first)).result.findings, CD);
    expect(f.map((x) => [x.status, x.unknownBecause, x.suspectedPattern])).toEqual([['unknown', 'countdown_may_have_elapsed', null]]);
    // Exactly at the first remaining time: still unknown (the first countdown may just have ended).
    const edge = of((await scan(page('Offer ends in 0 h 6 min', { rev: 'cd', at: '2026-11-26T00:05:00Z' }), page('Offer ends in 0 h 5 min'))).result.findings, CD);
    expect(edge.map((x) => x.unknownBecause)).toEqual(['countdown_may_have_elapsed']);
    // Control: less time passed than the first reading had left → observed.
    const ok = of((await scan(page('Offer ends in 23 h 50 min', { rev: 'cd', at: '2026-11-26T00:04:00Z' }), first)).result.findings, CD);
    expect(ok.map((x) => x.status)).toEqual(['observed']);
  });
});

// ── guilt-worded decline ────────────────────────────────────────────────────────────────────
const declinePage = (label: string, o: { role?: Sc['role']; vis?: 'visible' | 'suspicious' } = {}): CaptureResult => build([
  { id: 'head', role: 'heading', text: 'Fictional Tea Sampler' },
  { id: 'price', role: 'price', text: 'One-time purchase: $26.99' },
  { id: 'upsell', role: 'notice', text: 'Add a second tin for $5.00?' },
  { id: 'accept', role: 'button_label', text: 'Yes, add it' },
  { id: 'decline', role: o.role ?? 'button_label', text: label, ...(o.vis ? { vis: o.vis } : {}) },
  { id: 'total', role: 'total', text: 'Due today: $26.99' },
  { id: 'fees', role: 'notice', text: 'Prices include taxes and delivery.' },
], []);
const GW = 'guilt_worded_decline' as const;

describe('F29 (E) guilt-worded decline — exact label plus a neutral alternative', () => {
  it('positive: a decline button with guilt wording → observed, exact quote and the fixed neutral alternative', async () => {
    for (const label of ['No thanks, I don’t want to save money', 'No, I would rather pay full price', 'I prefer paying full price', 'No thanks, I’ll miss out']) {
      const c = declinePage(label);
      const { result, evidence } = await scan(c);
      const f = of(result.findings, GW);
      expect(f, label).toHaveLength(1);
      expect(f[0]).toMatchObject({ status: 'observed', neutralAlternative: NEUTRAL_DECLINE, confidence: 'none', subject: { kind: 'page_text', id: 'ev_decline' } });
      const q = f[0]!.observedFacts[0]!;
      if (q.kind !== 'quote') throw new Error('quote');
      expect(q.quote).toBe(label);
      expect(checkRef({ evidenceId: q.evidenceId, quote: q.quote, start: q.start, end: q.end }, new Map(evidence.map((e) => [e.id, e]))).ok).toBe(true);
    }
    expect(NEUTRAL_DECLINE).toBe('No thanks');
  });

  it('review: an open-ended "don’t want/like/need" phrase must end the label (no false positives on longer labels)', async () => {
    for (const label of ['I don’t need a discount code', 'I don’t like deals emails', 'I don’t need a discount code? Enter it here', 'No thanks, I don’t want discounts on shipping today']) {
      expect(of((await scan(declinePage(label))).result.findings, GW), label).toEqual([]);
    }
    for (const label of ['No thanks, I don’t want a discount!', 'I don’t want to save money.', 'No thanks, I’ll miss out →', 'No thanks, I’ll miss out »', 'No thanks, I’ll miss out :(', 'No thanks, I’ll miss out 😢', 'No thanks, I don’t want to save money?']) {
      expect(of((await scan(declinePage(label))).result.findings, GW).map((f) => f.status), label).toEqual(['observed']);
    }
  });

  it('honest: plain declines are never noted', async () => {
    for (const label of ['No thanks', 'No, thank you', 'Skip', 'Not now', 'Continue without the add-on', 'I don’t want the add-on']) {
      expect(of((await scan(declinePage(label))).result.findings, GW), label).toEqual([]);
    }
  });

  it('unknown: guilt wording that is not a button label, or possibly hidden → unknown, no suggested pattern; hidden text is not quoted', async () => {
    const notButton = of((await scan(declinePage('No thanks, I don’t want to save money', { role: 'other' }))).result.findings, GW);
    expect(notButton).toHaveLength(1);
    expect(notButton[0]).toMatchObject({ status: 'unknown', unknownBecause: 'decline_control_not_identified', suspectedPattern: null });
    expect(notButton[0]!.neutralAlternative).toBeUndefined();
    const hidden = of((await scan(declinePage('No thanks, I don’t want to save money', { vis: 'suspicious' }))).result.findings, GW);
    expect(hidden).toHaveLength(1);
    expect(hidden[0]).toMatchObject({ status: 'unknown', unknownBecause: 'decline_text_hidden', observedFacts: [] });
  });
});
