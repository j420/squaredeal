// @vitest-environment jsdom
/**
 * F36 Escape Hatch panel component. REAL: @sd/extract classifyCancelStep, @sd/records (in-memory
 * store, deriveStatus), records-view helpers. FAKE: the page read (synthetic fictional captures;
 * jsdom has no chrome.*). Expected kinds/wording live here only.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult, type Snippet } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import { ASK_TEXT, CHANGED_TEXT, EscapeHatch, offerFor, sitesMatch, type EscapeHatchReader } from '../src/panel/EscapeHatch.js';
import { receiptFor, RID } from '../../../packages/records/test/fixtures.js';

const NOW = '2026-12-01T00:00:00Z';
type Sn = { id: string; role?: Snippet['role']; text: string; vis?: 'visible' | 'suspicious' };
/** Same site as the fixture receipt (merchantKey 'fictional-streams'). */
const page = (snips: Sn[], site = 'fictional-streams'): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: site === '' ? 'not a url' : `https://${site}/manage`, revision: `sha256:${'ef'.repeat(32)}`,
  capturedAt: NOW, language: 'en', title: 'Fictional account', controls: [],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role ?? 'other', text: s.text, visibility: s.vis ?? 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
const RECEIVED = page([
  { id: 'h', role: 'heading', text: 'Request received' },
  { id: 'p1', text: 'We’ve received your cancellation request on Tue 1 Dec 2026, 00:00 UTC.' },
  { id: 'p2', text: 'Your subscription is not cancelled yet. Cancellation requests are processed within 72 hours.' },
]);
const EFFECTIVE = page([{ id: 'h', role: 'heading', text: 'Cancellation complete' }, { id: 'p', text: 'Your subscription has been cancelled.' }]);
const ACCOUNT = page([
  { id: 'h', role: 'heading', text: 'Your account' }, { id: 'n', text: 'Next billing date Tue 8 Dec 2026, 00:00 UTC' },
  { id: 'b', role: 'button_label', text: 'Cancel plan' },
]);
const RETENTION = page([{ id: 'h', role: 'heading', text: 'Before you go' }, { id: 'p', text: 'Stay with us and get 50% off your next 3 months. If you still want to cancel, choose Continue to cancel.' }]);
const CONFIRM = page([{ id: 'h', role: 'heading', text: 'Confirm cancellation' }, { id: 'b', role: 'button_label', text: 'Confirm cancellation' }]);
const UNCLEAR = page([{ id: 'p', text: 'Thanks for visiting.' }]);
const HIDDEN = page([...RECEIVED.snippets.map((s) => ({ id: s.evidenceId.slice(3), role: s.role, text: s.text })), { id: 'x', text: 'Your subscription has been cancelled.', vis: 'suspicious' }]);

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function fakeReader(capture: CaptureResult) {
  const listeners = new Set<(r: string) => void>();
  const read = vi.fn(async () => capture);
  const reader: EscapeHatchReader = { read, onRevisionChanged: (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; } };
  return { reader, read, notify: (rev: string) => { for (const l of listeners) l(rev); }, listeners };
}
async function setup(capture: CaptureResult, opts: { receipt?: boolean } = {}) {
  const records = new EphemeralRecordStore('real');
  if (opts.receipt !== false) await records.saveReceipt(receiptFor('intro'));
  const f = fakeReader(capture);
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><EscapeHatch reader={f.reader} records={records} receiptId={opts.receipt === false ? null : RID} clock={() => NOW} /></StrictMode>));
  await flush();
  return { el: host, records, read: f.read, notify: f.notify, listeners: f.listeners };
}
const text = (el: Element) => el.textContent ?? '';
const buttonNames = (el: Element) => [...el.querySelectorAll('button')].map((b) => b.textContent?.trim() ?? '');
const button = (el: Element, name: string): HTMLButtonElement => {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no button ${name}; have: ${buttonNames(el).join(' | ')}`);
  return b;
};
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); await flush(); };
const readScreen = async (el: Element) => { await click(button(el, 'Read this screen')); await vi.waitFor(async () => { await flush(); expect(text(el)).toContain('What this screen appears to be'); }); };
const events = async (records: EphemeralRecordStore) => (await records.loadReceipt(RID)).events;
const STEP_COUNT = /\bstep\s*\d|\b\d+\s+(?:more\s+)?steps?\b|\b(?:one|two|three|four|five)\s+(?:more\s+)?steps?\b|\bof\s+\d+\b/i;

describe('F36 EscapeHatch: what this screen appears to be', () => {
  it('nothing is read until the user clicks; no link, no step count, no page-acting button', async () => {
    const { el, read } = await setup(RECEIVED);
    expect(read).not.toHaveBeenCalled();
    expect(buttonNames(el)).toEqual(['Read this screen']);
    await readScreen(el);
    expect(read).toHaveBeenCalledTimes(1);
    expect(el.querySelectorAll('a, [href], [role="link"], iframe, form')).toHaveLength(0);
    expect(text(el)).not.toMatch(STEP_COUNT);
    expect(text(el)).not.toMatch(/https?:|www\./i);
  });

  for (const [name, c, kind, quote] of [
    ['account page', ACCOUNT, 'An account page with a way to start cancelling', 'Cancel plan'],
    ['retention offer', RETENTION, 'An offer to keep your plan', 'Before you go'],
    ['confirm screen', CONFIRM, 'A screen asking you to confirm that you want to cancel', 'Confirm cancellation'],
    ['request received', RECEIVED, 'A message that your cancellation request was received', 'We’ve received your cancellation request on Tue 1 Dec 2026, 00:00 UTC.'],
    ['effective', EFFECTIVE, 'A message that your cancellation has taken effect', 'Your subscription has been cancelled.'],
  ] as const) {
    it(`${name}: shows the kind, the quoted evidence and guidance; no link or step count`, async () => {
      const { el } = await setup(c);
      await readScreen(el);
      expect(text(el)).toContain(kind);
      expect([...el.querySelectorAll('q')].map((q) => q.textContent)).toContain(quote);
      expect(text(el)).not.toContain(ASK_TEXT);
      expect(el.querySelectorAll('a, [href]')).toHaveLength(0);
      expect(text(el)).not.toMatch(STEP_COUNT);
    });
  }

  it('flow screens (account, retention, confirm) offer no record event at all', async () => {
    for (const c of [ACCOUNT, RETENTION, CONFIRM]) {
      const { el } = await setup(c);
      await readScreen(el);
      expect(buttonNames(el)).toEqual(['Read this screen']);
      act(() => root?.unmount()); host?.remove();
    }
  });
});

describe('F36 EscapeHatch: explicit-click record events', () => {
  it('request received → only "I requested cancellation" is offered, and nothing is added until it is clicked', async () => {
    const { el, records } = await setup(RECEIVED);
    await readScreen(el);
    expect(buttonNames(el)).toEqual(['Read this screen', 'Add to my record: I requested cancellation']);
    expect(text(el)).not.toContain('I saw a cancellation confirmation');
    await flush();
    expect(await events(records)).toEqual([]);
    await click(button(el, 'Add to my record: I requested cancellation'));
    await vi.waitFor(async () => { await flush(); expect(text(el)).toContain('Added to your record as your report.'); });
    expect(text(el)).toContain('Cancel requested (not yet confirmed)');
    const evs = await events(records);
    expect(evs.map((e) => [e.eventType, e.source, e.occurredAt])).toEqual([['CANCEL_REQUEST_OBSERVED', 'user_report', null]]);
    // One click, one event: the button is disabled after adding.
    expect(button(el, 'Add to my record: I requested cancellation').disabled).toBe(true);
    await click(button(el, 'Add to my record: I requested cancellation'));
    expect(await events(records)).toHaveLength(1);
  });

  it('effective wording → "I saw a cancellation confirmation" on explicit click only', async () => {
    const { el, records } = await setup(EFFECTIVE);
    await readScreen(el);
    expect(buttonNames(el)).toEqual(['Read this screen', 'Add to my record: I saw a cancellation confirmation']);
    expect(await events(records)).toEqual([]);
    await click(button(el, 'Add to my record: I saw a cancellation confirmation'));
    await vi.waitFor(async () => { await flush(); expect(text(el)).toContain('Added to your record as your report.'); });
    expect((await events(records)).map((e) => [e.eventType, e.source])).toEqual([['CANCEL_EFFECTIVE_OBSERVED', 'user_report']]);
  });

  it('no saved receipt → no add button, just a note', async () => {
    const { el } = await setup(RECEIVED, { receipt: false });
    await readScreen(el);
    expect(buttonNames(el)).toEqual(['Read this screen']);
    expect(text(el)).toContain('save a record of the purchase first');
  });

  it('offerFor: request_received never maps to an effective event; a user answer never backs an effective event', () => {
    const r = { kind: 'request_received', cues: [] } as const;
    expect(offerFor(r, null)).toBe('CANCEL_REQUEST_OBSERVED');
    expect(offerFor(r, 'effective_confirmation')).toBe('CANCEL_REQUEST_OBSERVED');
    expect(offerFor({ kind: 'unknown', reason: 'no_cues', cues: [] }, 'effective_confirmation')).toBeNull();
    expect(offerFor({ kind: 'unknown', reason: 'conflicting', cues: [] }, 'request_received')).toBe('CANCEL_REQUEST_OBSERVED');
    expect(offerFor({ kind: 'confirm_request', cues: [] }, null)).toBeNull();
  });
});

describe('F36 EscapeHatch: unknown asks the user', () => {
  it('unclear page → "I can’t tell — which screen is this?"; the answer is recorded as the user’s report', async () => {
    const { el, records } = await setup(UNCLEAR);
    await readScreen(el);
    expect(text(el)).toContain(ASK_TEXT);
    expect(text(el)).toContain('No wording Square Deal recognises');
    expect(button(el, 'Use my answer').disabled).toBe(true);
    const radio = [...el.querySelectorAll('label')].find((l) => l.textContent === 'A message that your cancellation has taken effect');
    await click(document.getElementById(radio!.htmlFor)!);
    await click(button(el, 'Use my answer'));
    expect(text(el)).toContain('Your answer: A message that your cancellation has taken effect. This is your report; Square Deal did not check it.');
    // No effective wording on the page → no "confirmation" event is offered, whatever the user answered.
    expect(buttonNames(el)).not.toContain('Add to my record: I saw a cancellation confirmation');
    expect(await events(records)).toEqual([]);
    // Answering "request received" offers the request report (still only on click).
    const r2 = [...el.querySelectorAll('label')].find((l) => l.textContent === 'A message that your cancellation request was received');
    await click(document.getElementById(r2!.htmlFor)!);
    await click(button(el, 'Use my answer'));
    expect(buttonNames(el)).toContain('Add to my record: I requested cancellation');
    expect(await events(records)).toEqual([]);
  });

  it('hidden "cancelled" text on a received screen → unknown, explained, no effective offer', async () => {
    const { el } = await setup(HIDDEN);
    await readScreen(el);
    expect(text(el)).toContain(ASK_TEXT);
    expect(text(el)).toContain('may be hidden');
    expect([...el.querySelectorAll('strong')].map((s) => s.textContent)).toEqual([ASK_TEXT]);
    expect(buttonNames(el)).toEqual(['Read this screen', 'Use my answer']);
  });

  it('a failed read shows fixed copy, never browser error text', async () => {
    const records = new EphemeralRecordStore('real');
    host = document.createElement('main'); document.body.append(host);
    const r = createRoot(host); root = r;
    const reader: EscapeHatchReader = { read: async () => { throw new Error('chrome-extension://secret/path failed'); }, onRevisionChanged: () => () => undefined };
    act(() => r.render(<EscapeHatch reader={reader} records={records} receiptId={null} clock={() => NOW} />));
    await click(button(host, 'Read this screen'));
    await vi.waitFor(async () => { await flush(); expect(text(host!)).toContain('Couldn’t read the screen: the page could not be read.'); });
    expect(text(host)).not.toContain('chrome-extension');
  });
});

describe('F36 EscapeHatch: result bound to the page revision and the record’s site', () => {
  it('a revision change of the read page clears the result and the offer; the same revision does not', async () => {
    const { el, records, notify } = await setup(RECEIVED);
    await readScreen(el);
    act(() => notify(RECEIVED.revision));
    expect(buttonNames(el)).toContain('Add to my record: I requested cancellation');
    act(() => notify(`sha256:${'01'.repeat(32)}`));
    await flush();
    expect(text(el)).toContain(CHANGED_TEXT);
    expect(text(el)).not.toContain('What this screen appears to be');
    expect(buttonNames(el)).toEqual(['Read this screen']);
    expect(await events(records)).toEqual([]);
  });

  it('a screen on a different site from the saved record → no add button, explained', async () => {
    const { el, records } = await setup(page(RECEIVED.snippets.map((s) => ({ id: s.evidenceId.slice(3), role: s.role, text: s.text })), 'other-shop.example'));
    await readScreen(el);
    await flush();
    expect(text(el)).toContain('This screen is on a different site (other-shop.example) from your saved record (fictional-streams)');
    expect(buttonNames(el)).toEqual(['Read this screen']);
    expect(await events(records)).toEqual([]);
  });

  it('the reader subscription is released on unmount', async () => {
    const { listeners } = await setup(RECEIVED);
    expect(listeners.size).toBeGreaterThan(0);
    act(() => root?.unmount()); root = null;
    expect(listeners.size).toBe(0);
  });
});

describe('F36 EscapeHatch: unknown site never binds', () => {
  it('sitesMatch refuses unknown-merchant on either side', () => {
    expect(sitesMatch('fictional-streams', 'fictional-streams')).toBe(true);
    expect(sitesMatch('unknown-merchant', 'unknown-merchant')).toBe(false);
    expect(sitesMatch('unknown-merchant', 'fictional-streams')).toBe(false);
    expect(sitesMatch('fictional-streams', 'unknown-merchant')).toBe(false);
    expect(sitesMatch('', '')).toBe(false);
  });
  it('a page whose site is unknown → no add button, explained', async () => {
    const { el, records } = await setup(page(RECEIVED.snippets.map((s) => ({ id: s.evidenceId.slice(3), role: s.role, text: s.text })), ''));
    await readScreen(el);
    await flush();
    expect(text(el)).toContain('The site of this screen or of your saved record is not known');
    expect(buttonNames(el)).toEqual(['Read this screen']);
    expect(await events(records)).toEqual([]);
  });
});
