// @vitest-environment jsdom
/**
 * F36 Escape Hatch: observed screens vs the full path, the checkout's own cancellation wording on
 * an unknown screen, and the N7 assist. REAL: @sd/extract classifyCancelStep + validateN7,
 * @sd/records in-memory store, @sd/domain checkRef. FAKE: the page read (synthetic fictional
 * captures) and, in the N7 block, the local model port — a hand-written CI fake standing in for
 * GuardedLocalModel.generate (NOT real inference; real Gemini Nano is NOT RUN).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, normalizeText, type CaptureResult, type Evidence, type InferenceOutcome, type Snippet } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import {
  ASK_TEXT, CHECKOUT_DISAGREED, CHECKOUT_SAID_HEADING, EscapeHatch, N7_HEADING, N7_UNAVAILABLE, SEEN_HEADING, SEEN_NOTE, addSeen, receiptCancellationQuotes,
  type EscapeHatchReader, type SeenScreen,
} from '../src/panel/EscapeHatch.js';
import { obs, receiptFor, RID, unk } from '../../../packages/records/test/fixtures.js';

const NOW = '2026-12-01T00:00:00Z';
type Sn = { id: string; role?: Snippet['role']; text: string; vis?: 'visible' | 'suspicious' };
let revN = 0;
const page = (snips: Sn[], site = 'fictional-streams'): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: `https://${site}/manage`, revision: `sha256:${(++revN).toString(16).padStart(64, '0')}`,
  capturedAt: NOW, language: 'en', title: 'Fictional account', controls: [],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role ?? 'other', text: s.text, visibility: s.vis ?? 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
const ACCOUNT = () => page([{ id: 'h', role: 'heading', text: 'Your account' }, { id: 'n', text: 'Next billing date Tue 8 Dec 2026, 00:00 UTC' }, { id: 'b', role: 'button_label', text: 'Cancel plan' }]);
const CONFIRM = () => page([{ id: 'h', role: 'heading', text: 'Confirm cancellation' }, { id: 'b', role: 'button_label', text: 'Confirm cancellation' }]);
const RECEIVED = () => page([{ id: 'h', role: 'heading', text: 'Request received' }, { id: 'p1', text: 'We’ve received your cancellation request on Tue 1 Dec 2026, 00:00 UTC.' }]);
const UNCLEAR = (site?: string) => page([{ id: 'p', text: 'Thanks for visiting.' }], site);
const STEP_COUNT = /\bstep\s*\d|\b\d+\s+(?:more\s+)?steps?\b|\b(?:one|two|three|four|five)\s+(?:more\s+)?steps?\b|\bof\s+\d+\b/i;

/** The fixture receipt's checkout text (fictional), saved as evidence with the record. */
const CHECKOUT_TEXT = 'Cancellation takes effect when you request it. Cancellation requests are processed within 72 hours. Please cancel before your first full-price month, before 1 March.';
const evidence = (over: Partial<Evidence> = {}): Evidence => ({
  id: 'ev_checkout', sourceKind: 'checkout', scope: { merchantKey: 'fictional-streams', observedAt: '2026-11-26T10:00:00Z', language: 'en' },
  revision: 'rev_d1', normalizedText: normalizeText(CHECKOUT_TEXT), sanitizedOrigin: 'https://fictional-streams', captureMethod: 'fixture',
  contentDigest: `sha256:${'ab'.repeat(32)}`, capturedAt: '2026-11-26T10:00:00Z', visibility: 'visible', redaction: 'none', ...over,
});
const EXPECTED_QUOTES = ['Cancellation takes effect when you request it', 'processed within 72 hours', 'cancel before your first full-price month'];

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

type Opts = { receipt?: boolean; evidence?: Evidence[]; localClassify?: (p: unknown) => Promise<InferenceOutcome<unknown>> };
async function setup(screens: CaptureResult[], opts: Opts = {}) {
  const records = new EphemeralRecordStore('real');
  if (opts.receipt !== false) await records.saveReceipt(receiptFor('intro'), opts.evidence ?? [evidence()]);
  const queue = [...screens];
  const read = vi.fn(async () => { const c = queue.shift(); if (!c) throw new Error('no more screens'); return c; });
  const reader: EscapeHatchReader = { read, onRevisionChanged: () => () => {} };
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><EscapeHatch reader={reader} records={records} receiptId={opts.receipt === false ? null : RID} clock={() => NOW} localClassify={opts.localClassify ?? null} /></StrictMode>));
  await flush();
  return { el: host, read };
}
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (el: Element, name: string): HTMLButtonElement => {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); await flush(); };
const readScreen = async (el: Element) => { await click(button(el, 'Read this screen')); await vi.waitFor(async () => { await flush(); expect(el.textContent).toContain('What this screen appears to be'); }); };
const section = (el: Element, heading: string): HTMLElement | null => {
  const h = [...el.querySelectorAll('h3, h4')].find((x) => x.textContent === heading);
  return (h?.closest('section') as HTMLElement | null) ?? null;
};
const seenItems = (el: Element): string[] => [...(section(el, SEEN_HEADING)?.querySelectorAll('li') ?? [])].map((li) => li.textContent ?? '');

describe('F36: screens you have read so far (observed steps, never the full path)', () => {
  it('lists the screens read, in read order, unnumbered, with the fixed "only knows what you read" sentence', async () => {
    const { el } = await setup([ACCOUNT(), CONFIRM(), RECEIVED()]);
    expect(section(el, SEEN_HEADING)).toBeNull(); // nothing read yet
    for (let i = 0; i < 3; i++) await readScreen(el);
    expect(seenItems(el)).toEqual([
      'Appeared to be: An account page with a way to start cancelling',
      'Appeared to be: A screen asking you to confirm that you want to cancel',
      'Appeared to be: A message that your cancellation request was received',
    ]);
    const s = section(el, SEEN_HEADING)!;
    expect(s.textContent).toContain(SEEN_NOTE);
    expect(s.querySelector('ol')).toBeNull();
    expect(s.textContent).not.toMatch(/\d/); // no numbers that could suggest a position or a total
    expect(el.textContent).not.toMatch(STEP_COUNT);
    expect(el.querySelector('a, [href]')).toBeNull();
  });

  it('an unrecognised screen is listed as not recognised, then with the user’s own answer', async () => {
    const { el } = await setup([ACCOUNT(), UNCLEAR()], { receipt: false });
    await readScreen(el); await readScreen(el);
    expect(seenItems(el)[1]).toBe('A screen Square Deal didn’t recognise');
    const radio = el.querySelector<HTMLInputElement>('input[type=radio][value="confirm_request"]')!;
    await act(async () => { radio.click(); }); await flush();
    await click(button(el, 'Use my answer'));
    expect(seenItems(el)).toEqual([
      'Appeared to be: An account page with a way to start cancelling',
      'A screen Square Deal didn’t recognise — your answer: A screen asking you to confirm that you want to cancel',
    ]);
  });

  it('a read on a different site starts a new list', async () => {
    const { el } = await setup([ACCOUNT(), CONFIRM(), UNCLEAR('other-shop')], { receipt: false });
    await readScreen(el); await readScreen(el); await readScreen(el);
    expect(seenItems(el)).toEqual(['A screen Square Deal didn’t recognise']);
  });

  it('addSeen: same revision re-read replaces (keeps the answer); new revision appends; other site resets', () => {
    const a: SeenScreen = { seq: 1, site: 's', revision: 'r1', kind: 'unknown', answer: 'none' };
    expect(addSeen([a], { ...a, seq: 2, answer: null })).toEqual([{ ...a, seq: 2, answer: 'none' }]);
    expect(addSeen([a], { ...a, seq: 2, revision: 'r2', kind: 'confirm_request', answer: null })).toHaveLength(2);
    expect(addSeen([a], { ...a, seq: 2, site: 't' })).toEqual([{ ...a, seq: 2, site: 't' }]);
  });
});

describe('F36: unknown screen → what the checkout page said about cancelling (saved record, same site)', () => {
  it('shows the saved checkout wording verbatim, quotes only, no link; an ambiguous quote is not shown', async () => {
    const { el } = await setup([UNCLEAR()]);
    await readScreen(el);
    expect(el.textContent).toContain(ASK_TEXT);
    const s = section(el, CHECKOUT_SAID_HEADING);
    expect(s).not.toBeNull();
    expect([...s!.querySelectorAll('q')].map((q) => q.textContent)).toEqual(EXPECTED_QUOTES);
    expect(s!.querySelector('a, [href]')).toBeNull();
    // The fixture's 'before' ref appears twice in the saved text → ambiguous → not shown.
    expect([...s!.querySelectorAll('q')].some((q) => q.textContent === 'before')).toBe(false);
  });

  it('a recognised screen does not show it', async () => {
    const { el } = await setup([CONFIRM()]);
    await readScreen(el);
    expect(section(el, CHECKOUT_SAID_HEADING)).toBeNull();
  });

  it('nothing when the screen is on another site, or no record is saved', async () => {
    const a = await setup([UNCLEAR('other-shop')]);
    await readScreen(a.el);
    expect(section(a.el, CHECKOUT_SAID_HEADING)).toBeNull();
    act(() => root?.unmount()); host?.remove();
    const b = await setup([UNCLEAR()], { receipt: false });
    await readScreen(b.el);
    expect(section(b.el, CHECKOUT_SAID_HEADING)).toBeNull();
  });

  it.each([
    ['no evidence saved with the record', []],
    ['evidence from another page revision (stale)', [evidence({ revision: 'rev_other' })]],
    ['possibly-hidden evidence', [evidence({ visibility: 'suspicious' })]],
    ['saved text no longer contains the quotes', [evidence({ normalizedText: 'Something else entirely.' })]],
  ])('nothing when %s', async (_n, evs) => {
    const { el } = await setup([UNCLEAR()], { evidence: evs });
    await readScreen(el);
    expect(el.textContent).toContain(ASK_TEXT);
    expect(section(el, CHECKOUT_SAID_HEADING)).toBeNull();
  });

  it('receiptCancellationQuotes is pure and re-validates every ref', () => {
    expect(receiptCancellationQuotes({ receipt: receiptFor('intro'), evidence: [evidence()] })).toEqual({ stated: EXPECTED_QUOTES, disagreeing: [] });
    expect(receiptCancellationQuotes({ receipt: receiptFor('intro'), evidence: [evidence({ id: 'ev_other' })] })).toEqual({ stated: [], disagreeing: [] });
  });

  // Review (WP8b): access end is a cancellation fact too (kept in the record's offer snapshot).
  const ACCESS = 'You keep access until the end of your billing period';
  const ACCESS_TEXT = `${CHECKOUT_TEXT} ${ACCESS}.`;
  const onlyAccess = () => receiptFor('intro', { cancel: {
    effectiveOn: unk(), processing: unk(), cutoff: unk(), inclusivity: unk(), accessEnd: obs('at_period_end' as const, ACCESS),
  } });
  it('access end only: its saved wording is shown (exactly validated, same revision)', async () => {
    const r = onlyAccess();
    expect(receiptCancellationQuotes({ receipt: r, evidence: [evidence({ normalizedText: normalizeText(ACCESS_TEXT) })] })).toEqual({ stated: [ACCESS], disagreeing: [] });
    // Same filters: other revision, hidden, or text without the quote → nothing.
    expect(receiptCancellationQuotes({ receipt: r, evidence: [evidence({ normalizedText: normalizeText(ACCESS_TEXT), revision: 'rev_other' })] }).stated).toEqual([]);
    expect(receiptCancellationQuotes({ receipt: r, evidence: [evidence({ normalizedText: normalizeText(ACCESS_TEXT), visibility: 'suspicious' })] }).stated).toEqual([]);
    expect(receiptCancellationQuotes({ receipt: r, evidence: [evidence()] }).stated).toEqual([]);
  });

  it('review (integrator): the saved offer snapshot is used only when its revision is the decision\'s', () => {
    const r = onlyAccess();
    const ev = [evidence({ normalizedText: normalizeText(ACCESS_TEXT) })];
    expect(receiptCancellationQuotes({ receipt: r, evidence: ev }).stated).toEqual([ACCESS]);
    const other = { ...r, offer: { ...r.offer!, revision: 'rev_other' } };
    expect(receiptCancellationQuotes({ receipt: other, evidence: ev })).toEqual({ stated: [], disagreeing: [] });
  });

  it('review (integrator): a quote cited by a stated fact AND a conflict fact is shown only as disagreeing', () => {
    const A = 'Cancellation takes effect when you request it';
    const B = 'Cancellation takes effect once processing is complete';
    const text = normalizeText(`${A}. ${B}.`);
    const r = receiptFor('intro', { cancel: {
      effectiveOn: { kind: 'conflict', refs: [{ evidenceId: 'ev_checkout', quote: A }, { evidenceId: 'ev_checkout', quote: B }], reason: 'captured text states different values' },
      processing: unk(), cutoff: unk(), inclusivity: unk(), accessEnd: obs('on_request' as const, A),
    } });
    expect(receiptCancellationQuotes({ receipt: r, evidence: [evidence({ normalizedText: text })] })).toEqual({ stated: [], disagreeing: [A, B] });
  });

  it('a conflicting cancellation fact is shown labelled as disagreeing, never as a statement of the terms', async () => {
    const A = 'Cancellation takes effect when you request it';
    const B = 'Cancellation takes effect once processing is complete';
    const text = normalizeText(`${A}. ${B}.`);
    const r = receiptFor('intro', { cancel: {
      effectiveOn: { kind: 'conflict', refs: [{ evidenceId: 'ev_checkout', quote: A }, { evidenceId: 'ev_checkout', quote: B }], reason: 'captured text states different values' },
      processing: unk(), cutoff: unk(), inclusivity: unk(), accessEnd: unk(),
    } });
    expect(receiptCancellationQuotes({ receipt: r, evidence: [evidence({ normalizedText: text })] })).toEqual({ stated: [], disagreeing: [A, B] });
    expect(receiptCancellationQuotes({ receipt: r, evidence: [evidence({ normalizedText: text, revision: 'rev_other' })] }).disagreeing).toEqual([]);
    // Rendered: under the fixed 'disagreed' line, not as plain stated wording.
    const records = new EphemeralRecordStore('real');
    await records.saveReceipt(r, [evidence({ normalizedText: text })]);
    const reader: EscapeHatchReader = { read: vi.fn(async () => UNCLEAR()), onRevisionChanged: () => () => {} };
    host = document.createElement('main'); document.body.append(host);
    const rt = createRoot(host); root = rt;
    act(() => rt.render(<EscapeHatch reader={reader} records={records} receiptId={RID} clock={() => NOW} />));
    await flush();
    await readScreen(host);
    const sec = section(host, CHECKOUT_SAID_HEADING);
    expect(sec?.textContent).toContain(CHECKOUT_DISAGREED);
    expect([...(sec?.querySelectorAll('.sd-list--disagreeing q') ?? [])].map((q) => q.textContent)).toEqual([A, B]);
    expect(sec?.querySelectorAll('ul.sd-list:not(.sd-list--disagreeing)').length).toBe(0);
  });
});

describe('F36 × N7 assist (CI fake local port — NOT real inference)', () => {
  const S2 = 'We got your cancel request and will process it soon.';
  const N7PAGE = () => page([{ id: 'h', role: 'heading', text: 'All set' }, { id: 'p', text: S2 }, { id: 'x', text: 'Secret words here.', vis: 'suspicious' }]);
  const okFake = (value: unknown, source: InferenceOutcome<unknown>['source'] = 'on_device') =>
    vi.fn<(p: unknown) => Promise<InferenceOutcome<unknown>>>(async () => ({ ok: true, value, source, durationMs: 1, promptId: 'N7_classifyCancelStep', promptVersion: 'fake-ci' }));
  const cue = { evidenceId: 'ev_p', quote: S2, start: 0, end: S2.length };

  it('a validated suggestion is shown, labelled; the screen stays "I can’t tell" and nothing can be added without the user’s answer', async () => {
    const local = okFake({ kind: 'request_received', cues: [cue] });
    const { el } = await setup([N7PAGE()], { localClassify: local });
    await readScreen(el);
    await vi.waitFor(async () => { await flush(); expect(el.textContent).toContain(N7_HEADING); });
    expect(el.textContent).toContain(`${N7_HEADING}: A message that your cancellation request was received.`);
    expect([...el.querySelectorAll('.sd-n7 q')].map((q) => q.textContent)).toEqual([S2]);
    expect(el.textContent).toContain(ASK_TEXT);
    expect([...el.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Read this screen', 'Use my answer']);
    // The payload held only visible text.
    expect(local).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(local.mock.calls[0]![0])).not.toContain('Secret words');
  });

  it.each([
    ['effective from the model alone', okFake({ kind: 'effective_confirmation', cues: [cue] })],
    ['a non-on-device source', okFake({ kind: 'request_received', cues: [cue] }, 'in_cloud')],
    ['a hidden-text citation', okFake({ kind: 'request_received', cues: [{ evidenceId: 'ev_x', quote: 'Secret words here.', start: 0, end: 18 }] })],
    ['a guard refusal', vi.fn(async (): Promise<InferenceOutcome<unknown>> => ({ ok: false, reason: 'capability_missing', source: 'unavailable', detail: 'api_missing' }))],
    ['a rejected promise', vi.fn(async (): Promise<InferenceOutcome<unknown>> => { throw new Error('boom'); })],
  ])('%s → no suggestion, fixed note, rules result unchanged', async (_n, local) => {
    const { el } = await setup([N7PAGE()], { localClassify: local });
    await readScreen(el);
    await vi.waitFor(async () => { await flush(); expect(el.textContent).toContain(N7_UNAVAILABLE); });
    expect(el.textContent).not.toContain(N7_HEADING);
    expect(el.textContent).toContain(ASK_TEXT);
    expect(el.textContent).not.toContain('boom');
  });

  it('N7 is not called when the rules recognised the screen or refused it for a safety reason', async () => {
    const local = okFake({ kind: 'confirm_request', cues: [] });
    const hidden = page([{ id: 'p', text: S2 }, { id: 'x', text: 'Your subscription has been cancelled.', vis: 'suspicious' }]);
    const { el } = await setup([CONFIRM(), hidden], { localClassify: local });
    await readScreen(el); await readScreen(el);
    expect(el.textContent).toContain('Some text on this page may be hidden');
    expect(local).not.toHaveBeenCalled();
    expect(el.textContent).not.toContain(N7_UNAVAILABLE);
  });

  it('without a local port the panel is rules only (no N7 copy)', async () => {
    const { el } = await setup([N7PAGE()]);
    await readScreen(el);
    expect(el.textContent).not.toContain(N7_UNAVAILABLE);
    expect(el.textContent).not.toContain(N7_HEADING);
  });
});
