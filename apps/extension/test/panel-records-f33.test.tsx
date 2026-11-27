// @vitest-environment jsdom
/**
 * F33 Promise Receipt in the panel: field-selection preview before saving, observed state and
 * source/revision kept with the record, export (warning first) and delete-all, the
 * "not independently authenticated" label, and the crypto-failure notice (ephemeral only). REAL: @sd/extract adapters,
 * pure engine, PanelController, @sd/ui, @sd/records (in-memory store, deriveStatus/reconcile,
 * buildIcs, buildRequestDraft). FAKE: the capture orchestrator (synthetic fictional page) and the
 * tab target (jsdom has no chrome.*); no local model (local: null → rules only).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { EXPORT_WARNING, EphemeralRecordStore, ReceiptRecordSchema, type RecordsErrorCode } from '@sd/records';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, type TabTargetApi } from '../src/panel/App.js';
import { EXPORT_FILENAME } from '../src/panel/ReceiptPanel.js';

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
const ONE_TIME: S[] = [
  { id: 'head', role: 'heading', text: 'Desk lamp' },
  { id: 'price', role: 'price', text: 'One-time payment of $49.00. This is not a subscription.' },
  { id: 'total', role: 'total', text: 'Due today: $49.00' },
  { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
];
const capture = (snips: S[]): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision: REV1,
  capturedAt: NOW, language: 'en', title: 'Fictional checkout',
  controls: [{ controlId: 'ctl_plan_annual', kind: 'radio', labelEvidenceId: 'ev_head', state: 'checked', disabled: false, group: 'plan' }],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks(); });

function setup(snips: S[] = FULL, recordsError: RecordsErrorCode | null = null) {
  const page = capture(snips);
  const orchestrator = { captureActiveTab: async () => page, onRevisionChanged: () => () => undefined };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: null, now: () => NOW, merchantKeyFor });
  const records = new EphemeralRecordStore('real');
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={null} privacy={new PrivacyLog()} target={target} records={records} recordsError={recordsError} clock={() => NOW} /></StrictMode>));
  return { controller, records, el: host };
}

/** Generous: the real pipeline (digests, engine) runs alongside 35 other test files in CI. */
const WAIT = { timeout: 15_000, interval: 20 };
const text = (el: Element) => el.textContent ?? '';
const buttons = (el: Element, name: string) => [...el.querySelectorAll('button')].filter((x) => x.textContent?.trim() === name);
const button = (el: Element, name: string): HTMLButtonElement => {
  const b = buttons(el, name)[0];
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
async function checkAndSave(el: HTMLElement, c: PanelController, choose?: (el: HTMLElement) => Promise<void>): Promise<Element> {
  fill(el, 'Most you want to pay in total (US dollars, optional)', '0.00');
  fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
  await click(button(el, 'Review requirements'));
  await click(button(el, 'Confirm requirements'));
  await click(button(el, 'Check this page'));
  await vi.waitFor(async () => { await flush(); expect(c.state.phase).toBe('ready'); }, WAIT);
  await flush();
  await click(button(el, 'Save a record on this device'));
  if (choose) await choose(el);
  await click(button(el, 'Save the selected fields'));
  await vi.waitFor(async () => { await flush(); expect(el.querySelector('.sd-receipt h2')).not.toBeNull(); }, WAIT);
  await vi.waitFor(async () => { await flush(); expect(text(el)).not.toContain('Working out the reminder time'); }, WAIT);
  const sec = el.querySelector('.sd-receipt');
  if (!sec) throw new Error('no receipt section');
  return sec;
}


const preview = (el: Element): Element => { const p = el.querySelector('.sd-save-preview'); if (!p) throw new Error('no preview'); return p; };
async function untick(el: Element, startsWith: string): Promise<void> {
  const l = [...preview(el).querySelectorAll('label')].find((x) => (x.textContent ?? '').trim().startsWith(startsWith));
  const box = l?.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
  if (!box) throw new Error(`no checkbox ${startsWith}`);
  expect(box.checked).toBe(true);
  await click(box);
  expect(box.checked).toBe(false);
}

describe('F33 panel: Promise Receipt', { timeout: 30_000 }, () => {
  it('nothing is written until the user saves from the preview; Cancel writes nothing', async () => {
    const { el, controller, records } = setup();
    fill(el, 'Most you want to pay in total (US dollars, optional)', '0.00');
    fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
    await click(button(el, 'Review requirements'));
    await click(button(el, 'Confirm requirements'));
    await click(button(el, 'Check this page'));
    await vi.waitFor(async () => { await flush(); expect(controller.state.phase).toBe('ready'); }, WAIT);
    await flush();
    const save = vi.spyOn(records, 'saveReceipt');
    await click(button(el, 'Save a record on this device'));
    const p = preview(el);
    expect(text(p)).toContain('Choose what to save');
    expect(text(p.querySelector('[data-testid="save-locked"]')!)).toContain('Site and plan: store.example.test');
    expect(text(p)).toContain('Page address: https://store.example.test/checkout');
    expect(text(p)).toContain('Page title: Fictional checkout');
    expect(p.querySelectorAll('[data-testid="save-passages"] input[type="checkbox"]')).toHaveLength(FULL.length);
    expect(text(p)).toContain('It is not independently authenticated');
    expect(save).not.toHaveBeenCalled();
    await click(button(el, 'Cancel'));
    await flush();
    expect(el.querySelector('.sd-save-preview')).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(await records.listReceiptIds()).toEqual([]);
  });

  it('only the chosen fields are saved; observed state and source/revision are kept with the record', async () => {
    const { el, controller, records } = setup();
    const sec = await checkAndSave(el, controller, async (e) => {
      await untick(e, 'Page address');
      await untick(e, 'The page as checked');
      await untick(e, 'Price includes all taxes and fees.');
      expect(text(preview(e))).toContain(`Page text Square Deal read (${FULL.length - 1} of ${FULL.length} kept)`);
    });
    const [rid] = await records.listReceiptIds();
    const l = await records.loadReceipt(rid ?? '');
    expect(ReceiptRecordSchema.safeParse(l.receipt).success).toBe(true);
    expect(l.evidence.map((e) => e.id).sort()).toEqual(FULL.filter((s) => s.id !== 'fees').map((s) => `ev_${s.id}`).sort());
    expect(l.receipt.offer).toBeUndefined();
    expect(l.receipt.offerOmitted).toBe('not_selected');
    expect(l.receipt.observation).toEqual({
      revision: REV1, capturedAt: NOW, title: 'Fictional checkout',
      controls: [{ controlId: 'ctl_plan_annual', kind: 'radio', labelEvidenceId: 'ev_head', state: 'checked', disabled: false, group: 'plan', label: 'Annual membership' }],
    });
    expect(l.receipt.observation?.revision).toBe(l.receipt.decision.offerRevision);
    // Shown back: the observed state and source/revision, and what was left out.
    const obs = sec.querySelector('[data-testid="receipt-observation"]');
    expect(text(obs!)).toContain('Page addressnot saved');
    expect(text(obs!)).toContain('Page titleFictional checkout');
    expect(text(sec.querySelector('[data-testid="receipt-controls"]')!)).toBe('Annual membership: selected');
  });

  it('the default selection keeps every passage, the page snapshot, address, title and control states', async () => {
    const { el, controller, records } = setup();
    await checkAndSave(el, controller);
    const [rid] = await records.listReceiptIds();
    const l = await records.loadReceipt(rid ?? '');
    expect(l.evidence).toHaveLength(FULL.length);
    expect(l.receipt.offer?.revision).toBe(REV1);
    expect(l.receipt.observation?.url).toBe('https://store.example.test/checkout');
  });

  it('labels the record as an observation, not independently authenticated', async () => {
    const { el, controller } = setup();
    const sec = await checkAndSave(el, controller);
    expect(text(el.querySelector('[data-testid="records-not-authenticated"]')!)).toBe('A record is your observation of the page, not a confirmation from the merchant. It is not independently authenticated.');
    expect(text(sec)).toContain('It is not independently authenticated and is not a merchant record.');
  });

  it('export: the unencrypted warning comes first; the file is written only after confirming and round-trips', async () => {
    const { el, controller, records } = setup();
    const sec = await checkAndSave(el, controller);
    const blobs: Blob[] = [];
    const create = vi.fn((b: Blob) => { blobs.push(b); return `blob:${self.origin}/export-1`; });
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    const clicked: { download: string; href: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push({ download: this.download, href: this.getAttribute('href') ?? '' }); });
    await click(button(sec, 'Export this record (unencrypted file)'));
    expect(text(sec.querySelector('[data-testid="export-warning"]')!)).toContain(EXPORT_WARNING);
    expect(create).not.toHaveBeenCalled();
    await click(button(sec, 'Cancel'));
    expect(sec.querySelector('[data-testid="export-warning"]')).toBeNull();
    await click(button(sec, 'Export this record (unencrypted file)'));
    await click(button(sec, 'Download unencrypted file (.json)'));
    await vi.waitFor(async () => { await flush(); expect(text(sec)).toContain('Exported. The file is not encrypted.'); }, WAIT);
    expect(clicked).toEqual([{ download: EXPORT_FILENAME, href: `blob:${self.origin}/export-1` }]);
    const json = JSON.parse(await blobs[0]!.text()) as Record<string, unknown>;
    const [rid] = await records.listReceiptIds();
    expect(json).toEqual(JSON.parse(JSON.stringify(await records.exportReceipt(rid ?? ''))));
    expect(json).toMatchObject({ format: 'square-deal-receipt-export', unencrypted: true, warning: EXPORT_WARNING });
    expect(blobs[0]!.type).toBe('application/json');
  });

  it('delete all: asks first, then empties the store and the ledger', async () => {
    const { el, controller, records } = setup();
    await checkAndSave(el, controller);
    const del = vi.spyOn(records, 'deleteAll');
    await click(button(el, 'Delete all records'));
    expect(del).not.toHaveBeenCalled();
    await click(button(el, 'Keep'));
    expect(await records.listReceiptIds()).toHaveLength(1);
    await click(button(el, 'Delete all records'));
    await click(button(el, 'Delete all permanently'));
    await vi.waitFor(async () => { await flush(); expect(text(el)).toContain('All records were deleted from this panel.'); }, WAIT);
    expect(del).toHaveBeenCalledTimes(1);
    expect(await records.listReceiptIds()).toEqual([]);
    expect(el.querySelector('.sd-receipt')).toBeNull();
    await vi.waitFor(async () => { await flush(); expect(text(el)).toContain('No saved records yet.'); }, WAIT);
  });

  it('crypto failure: the panel says why records are in memory only, and saving still works (ephemeral, never plaintext)', async () => {
    const { el, controller, records } = setup(FULL, 'crypto_unavailable');
    expect(text(el.querySelector('[data-testid="records-ephemeral-reason"]')!)).toBe('Encrypted on-device storage could not be used (this browser did not offer the encryption Square Deal needs), so records are kept in this panel’s memory only and are gone when it closes. Nothing is written to disk, encrypted or not.');
    expect(text(el)).not.toContain('stays off until it has been verified');
    await checkAndSave(el, controller);
    expect(records.persistence).toBe('ephemeral');
    expect(await records.listReceiptIds()).toHaveLength(1);
  });

  it('without a failure the opt-out notice is shown instead (no reason)', () => {
    const { el } = setup();
    expect(el.querySelector('[data-testid="records-ephemeral-reason"]')).toBeNull();
    expect(text(el)).toContain('Encrypted on-device storage stays off until it has been verified on your Chrome.');
  });
});
