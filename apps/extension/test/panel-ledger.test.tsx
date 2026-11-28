// @vitest-environment jsdom
/**
 * F38/F46 "My subscriptions" mounted in the panel (App.tsx). REAL: @sd/extract adapters, pure
 * engine, PanelController, @sd/ui, @sd/records (in-memory EphemeralRecordStore, ledger, portfolio).
 * FAKE: the capture orchestrator (synthetic fictional page) and the tab target (jsdom has no
 * chrome.*); no local model (rules only). Synthetic fictional data only.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, type TabTargetApi } from '../src/panel/App.js';

const NOW = '2026-11-26T00:00:00Z';
const REV1 = `sha256:${'1'.repeat(64)}`;
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice'; text: string };
const FULL: S[] = [
  { id: 'head', role: 'heading', text: 'Annual membership' },
  { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88 per year.' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'renew', role: 'terms', text: 'Your membership renews automatically each year. Cancel before your trial ends to avoid being charged.' },
  { id: 'proc', role: 'terms', text: 'Cancellation requests are processed within 72 hours. Cancellation takes effect when processing is complete.' },
  { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
];
const capture = (snips: S[]): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision: REV1,
  capturedAt: NOW, language: 'en', title: 'Fictional checkout', controls: [],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks(); });

function setup(snips: S[] = FULL) {
  const page = capture(snips);
  const orchestrator = { captureActiveTab: async () => page, onRevisionChanged: () => () => undefined };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: null, now: () => NOW, merchantKeyFor });
  const records = new EphemeralRecordStore('real');
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={null} privacy={new PrivacyLog()} target={target} records={records} clock={() => NOW} /></StrictMode>));
  return { controller, records, el: host };
}

const WAIT = { timeout: 15_000, interval: 20 };
const text = (el: Element | null | undefined) => el?.textContent ?? '';
const button = (el: Element, name: string): HTMLButtonElement => {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no button ${name}; have: ${[...el.querySelectorAll('button')].map((x) => x.textContent).join(' | ')}`);
  return b;
};
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); };
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
function fill(el: Element, label: string, value: string): void {
  const l = [...el.querySelectorAll('label')].find((x) => x.textContent === label);
  const input = l && document.getElementById(l.htmlFor) as HTMLInputElement | null;
  if (!input) throw new Error(`no input ${label}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('no value setter');
  act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
const ledger = (el: Element): Element => {
  const sec = [...el.querySelectorAll('section.sd-ledger')][0];
  if (!sec) throw new Error('My subscriptions is not mounted');
  return sec;
};
async function checkAndSave(el: HTMLElement, c: PanelController): Promise<void> {
  fill(el, 'Most you want to pay in total (US dollars, optional)', '0.00');
  fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
  await click(button(el, 'Review requirements'));
  await click(button(el, 'Confirm requirements'));
  await click(button(el, 'Check this page'));
  await vi.waitFor(async () => { await flush(); expect(c.state.phase).toBe('ready'); }, WAIT);
  await flush();
  await click(button(el, 'Save a record on this device'));
  await click(button(el, 'Save the selected fields')); // F33 preview: keep the default selection
  await vi.waitFor(async () => { await flush(); expect(el.querySelector('.sd-receipt h2')).not.toBeNull(); }, WAIT);
  await vi.waitFor(async () => { await flush(); expect(ledger(el).querySelector('li[data-receipt-id]')).not.toBeNull(); }, WAIT);
}
/** The <dd> after the <dt> whose text starts with `term`, inside one ledger record. */
const dd = (rec: Element, term: string): string => {
  const dt = [...rec.querySelectorAll('dt')].find((x) => text(x).startsWith(term));
  return text(dt?.nextElementSibling);
};

describe('panel: My subscriptions (F38/F46) over the in-memory record store', { timeout: 30_000 }, () => {
  it('is mounted before anything is saved, with the honest in-memory notices visible', async () => {
    const { el } = setup();
    await vi.waitFor(async () => { await flush(); expect(text(ledger(el))).toContain('No saved records yet.'); }, WAIT);
    expect(text(ledger(el).querySelector('h2'))).toBe('My subscriptions');
    expect(text(ledger(el))).toContain('These records are kept only until the panel closes.');
    expect(text(el)).toContain('Records are kept in this panel’s memory only and are gone when it closes.');
    expect(text(el)).toContain('Nothing is written to disk.');
    expect(text(ledger(el))).toContain('Square Deal has not checked anything with the merchants.');
  });

  it('a saved receipt appears in My subscriptions; a reported charge is re-read into the ledger', async () => {
    const { el, controller, records } = setup();
    await checkAndSave(el, controller);
    const [rid] = await records.listReceiptIds();
    const rec = ledger(el).querySelector(`li[data-receipt-id="${rid}"]`);
    expect(rec).not.toBeNull();
    expect(text(rec)).toContain('store.example.test');
    expect(dd(rec!, 'Charges you recorded')).toBe('none recorded'); // zero reports: never shown as $0.00
    expect(text(ledger(el).querySelector('section[data-currency="USD"] .sd-ledger__total'))).toContain('all records: none recorded');
    // A charge reported in the record view is picked up by the ledger (same in-memory store).
    const receipt = el.querySelector('.sd-receipt')!;
    fill(receipt, 'Amount (US dollars)', '5.00');
    fill(receipt, 'Charge date', '2026-11-26');
    await click(button(receipt, 'I saw a charge'));
    await vi.waitFor(async () => {
      await flush();
      const r = ledger(el).querySelector(`li[data-receipt-id="${rid}"]`)!;
      expect(dd(r, 'Charges you recorded')).toBe('$5.00');
    }, WAIT);
    expect(text(ledger(el).querySelector('section[data-currency="USD"] .sd-ledger__total'))).toContain('$5.00');
  });

  it('delete is two-click, removes the record from the store and closes the open record view', async () => {
    const { el, controller, records } = setup();
    await checkAndSave(el, controller);
    const [rid] = await records.listReceiptIds();
    await click(button(ledger(el), 'Delete this record'));
    await flush();
    expect(await records.listReceiptIds()).toEqual([rid]); // first click only asks
    expect(text(ledger(el))).toContain('This can’t be undone.');
    await click(button(ledger(el), 'Delete permanently'));
    await vi.waitFor(async () => { await flush(); expect(text(ledger(el))).toContain('The record was deleted from this device.'); }, WAIT);
    expect(await records.listReceiptIds()).toEqual([]);
    expect(text(ledger(el))).toContain('No saved records yet.');
    expect(el.querySelector('.sd-receipt')).toBeNull();
  });

  it('unknown figures read "unknown", never $0 (page without a processing time)', async () => {
    const { el, controller, records } = setup(FULL.filter((s) => s.id !== 'proc'));
    await checkAndSave(el, controller);
    const [rid] = await records.listReceiptIds();
    const rec = ledger(el).querySelector(`li[data-receipt-id="${rid}"]`)!;
    const unknownDds = [...rec.querySelectorAll('dd')].filter((d) => text(d).startsWith('unknown'));
    expect(unknownDds.length).toBeGreaterThan(0);
    for (const d of unknownDds) expect(text(d)).not.toMatch(/\$0\.00/);
    expect(dd(rec, 'Next charge in the saved terms')).toMatch(/^unknown/);
  });
});
