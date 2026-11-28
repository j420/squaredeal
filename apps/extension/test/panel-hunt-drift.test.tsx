// @vitest-environment jsdom
/**
 * F08 Evidence Hunter card + F16/F34 "Check this page again for changes" in the real panel App.
 * REAL: @sd/extract adapters, pure engine, PanelController, @sd/ui, @sd/records (in-memory store,
 * driftCheck). FAKE (labelled): the capture orchestrator and selection port (synthetic fictional
 * pages; jsdom has no chrome.*). No local model (rules only).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult, type SelectionResult } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import { PanelController, type SelectionPort } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, type TabTargetApi } from '../src/panel/App.js';
import { HUNT_INSTRUCTION } from '../src/panel/EvidenceHunter.js';
import { selection } from './hunt-fixtures.js';

const NOW = '2026-11-26T00:00:00Z';
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice' | 'policy_link'; text: string };
const PAGE: S[] = [
  { id: 'head', role: 'heading', text: 'Annual membership' },
  { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88 per year.' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'renew', role: 'terms', text: 'Your membership renews automatically each year. Cancel before your trial ends to avoid being charged.' },
  { id: 'proc', role: 'terms', text: 'Cancellation requests are processed within 72 hours.' },
  { id: 'eff', role: 'terms', text: 'Cancellation is effective in line with our processing times.' },
  { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
  { id: 'link', role: 'policy_link', text: 'Cancellation policy (link: /help/cancel)' },
];
let rev = 0;
const capture = (snips: S[]): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision: `sha256:${String(++rev).padStart(64, '0')}`,
  capturedAt: NOW, language: 'en', title: 'Fictional checkout', controls: [],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks(); });

function setup() {
  let current = capture(PAGE);
  const orchestrator = { captureActiveTab: async () => current, onRevisionChanged: () => () => undefined };
  const reads: SelectionResult[] = [];
  const read = vi.fn<SelectionPort['read']>(async (want) => {
    if (want === 'page_context') return { ...selection('x', { url: 'https://store.example.test/checkout' }), status: 'context_only', selection: null, demoStore: true } as SelectionResult;
    const r = reads.shift(); if (!r) throw new Error('nothing queued'); return r;
  });
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: null, now: () => NOW, merchantKeyFor, selection: { read } });
  const records = new EphemeralRecordStore('real');
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={null} privacy={new PrivacyLog()} target={target} records={records} clock={() => NOW} /></StrictMode>));
  return { controller, el: host, reads, read, setPage: (snips: S[]) => { current = capture(snips); } };
}

const WAIT = { timeout: 15_000, interval: 20 };
const text = (el: Element) => el.textContent ?? '';
const button = (el: Element, name: string): HTMLButtonElement => {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); };
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
function fill(el: Element, label: string, value: string): void {
  const l = [...el.querySelectorAll('label')].find((x) => x.textContent === label);
  const input = l && document.getElementById(l.htmlFor) as HTMLInputElement | null;
  if (!input) throw new Error(`no input ${label}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => { setter?.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function check(el: HTMLElement, c: PanelController): Promise<void> {
  fill(el, 'Most you want to pay in total (US dollars, optional)', '0.00');
  fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
  await click(button(el, 'Review requirements'));
  await click(button(el, 'Confirm requirements'));
  await click(button(el, 'Check this page'));
  await vi.waitFor(async () => { await flush(); expect(c.state.phase).toBe('ready'); }, WAIT);
  await flush();
}
/** The confirm step shows exactly the text that will be used; then "Use this text". */
async function confirm(el: Element, quote: string): Promise<void> {
  await vi.waitFor(async () => { await flush(); expect(hunt(el).querySelector('.sd-hunt__confirm q')?.textContent).toBe(quote); }, WAIT);
  await click(button(hunt(el), 'Use this text'));
}
const hunt = (el: Element): Element => {
  const s = [...el.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === 'Find it in the merchant’s terms');
  if (!s) throw new Error('no hunter card');
  return s;
};

describe('Evidence Hunter card (F08)', { timeout: 30_000 }, () => {
  it('shows the instruction and observed places as plain text (never links); typed refusal; not-used reasons; used outcome', async () => {
    const { el, controller, reads } = setup();
    await check(el, controller);
    const h = hunt(el);
    expect(text(h)).toContain(HUNT_INSTRUCTION);
    expect(text(h)).toContain('Cancellation policy (link: /help/cancel)');
    expect(h.querySelectorAll('a').length).toBe(0);

    reads.push({ ...selection('x'), status: 'not_visible', selection: null } as SelectionResult);
    await click(button(h, 'Use selected text'));
    await vi.waitFor(async () => { await flush(); expect(text(hunt(el))).toContain('Part of the selection is not clearly visible on the page'); }, WAIT);

    reads.push(selection('On the Family plan in Canada, cancellation takes effect immediately.', { url: 'https://store.example.test/help/cancel' }));
    await click(button(hunt(el), 'Use selected text'));
    await confirm(el, 'On the Family plan in Canada, cancellation takes effect immediately.');
    await vi.waitFor(async () => { await flush(); expect(text(hunt(el))).toContain('Not used:'); }, WAIT);
    expect(text(hunt(el))).toContain('It is about “Family plan”, but the checkout you checked is for Annual membership.');
    expect(text(hunt(el))).toContain('“Canada”');
    expect(text(hunt(el))).toContain('The result is unchanged.');

    reads.push(selection('Cancellation takes effect at the time we receive your request.', { url: 'https://store.example.test/help/cancel' }));
    await click(button(hunt(el), 'Use selected text'));
    // Review #5: shown first; Cancel applies nothing.
    await vi.waitFor(async () => { await flush(); expect(text(hunt(el))).toContain('Use this text for the “Annual membership” plan?'); }, WAIT);
    expect(text(hunt(el))).toContain('Use it only if you can see on the page that this text is about the “Annual membership” plan by name.');
    await click(button(hunt(el), 'Cancel'));
    await vi.waitFor(async () => { await flush(); expect(text(hunt(el))).toContain('Nothing was used.'); }, WAIT);
    reads.push(selection('Cancellation takes effect at the time we receive your request.', { url: 'https://store.example.test/help/cancel' }));
    await click(button(hunt(el), 'Use selected text'));
    await confirm(el, 'Cancellation takes effect at the time we receive your request.');
    await vi.waitFor(async () => { await flush(); expect(text(hunt(el))).toContain('Used the text shown (from another page on this site)'); }, WAIT);
    // The quote is rendered as text, never markup.
    expect(hunt(el).querySelector('q')?.textContent).toBe('Cancellation takes effect at the time we receive your request.');
  });
});

describe('"Check this page again for changes" (F16/F34)', { timeout: 30_000 }, () => {
  it('saved record → page now states $149.88/year → price change detected with both quotes; demo clock labelled; record unchanged', async () => {
    const { el, controller, setPage } = setup();
    await check(el, controller);
    await click(button(el, 'Save a record on this device'));
    await click(button(el, 'Save the selected fields')); // F33 preview: keep the default selection
    await vi.waitFor(async () => { await flush(); expect(el.querySelector('.sd-receipt h2')).not.toBeNull(); }, WAIT);
    const sec = el.querySelector('.sd-receipt') as Element;

    await click(button(sec, 'Check this page again for changes'));
    // Same page: the renewal price equals the saved one → no change (never "price change detected").
    await vi.waitFor(async () => { await flush(); expect(text(sec)).toContain('No change found: the plan price on the page matches the terms you saved.'); }, WAIT);
    expect(text(sec)).not.toContain('Price change detected');

    setPage(PAGE.map((s) => (s.id === 'price' ? { ...s, text: 'Try 7 days free, then $149.88 per year.' } : s)));
    await click(button(sec, 'Check this page again for changes'));
    await vi.waitFor(async () => { await flush(); expect(text(sec)).toContain('Price change detected'); }, WAIT);
    const lines = [...sec.querySelectorAll('.sd-drift p')].map((p) => p.textContent ?? '');
    expect(lines.find((l) => l.startsWith('Saved terms: $119.88 every year — '))).toContain('$119.88');
    expect(lines.find((l) => l.startsWith('Page now: $149.88 every year — '))).toContain('$149.88');
    expect(text(sec)).toContain('synthetic demo clock');
    expect(text(sec)).toContain('Repeating charge: $119.88 every year'); // the saved snapshot is not changed
    // The live result was not replaced by the re-check.
    const s = controller.state;
    if (s.phase !== 'ready') throw new Error(s.phase);
    expect(JSON.stringify(s.offer)).toContain('11988');
  });
});
