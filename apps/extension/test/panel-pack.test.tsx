// @vitest-environment jsdom
/**
 * F01/F23 pack tests rendered in the panel's Crash test. REAL: @sd/extract adapters, pure engine,
 * PanelController, @sd/ui, the shipped bundled pack (validated by the shared importer).
 * FAKE: the capture orchestrator (synthetic fictional page) and the tab target (jsdom has no
 * chrome.*); no local model (rules only). Synthetic fictional data only.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, type TabTargetApi } from '../src/panel/App.js';
import { loadBundledPack, type LoadedPack } from '../src/panel/bundled-pack.js';

const NOW = '2026-11-26T12:00:00Z';
/** The fixture pack as the `test` build bundles it (unit runs have no build-time define). */
const PACK_TEXT = readFileSync('apps/extension/src/panel/packs/pk_sd-fixture-shop-brightline.json', 'utf8');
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

function setup(snips: S[] = FULL, pack: LoadedPack | null = null, url = 'http://shop.sd-fixture.test/checkout') {
  const page = { ...capture(snips), sanitizedUrl: url };
  const orchestrator = { captureActiveTab: async () => page, onRevisionChanged: () => () => undefined };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: null, now: () => NOW, merchantKeyFor, pack });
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
async function confirm(el: HTMLElement, c: PanelController): Promise<void> {
  fill(el, 'Most you want to pay in total (US dollars, optional)', '0.00');
  fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
  await click(button(el, 'Review requirements'));
  await click(button(el, 'Confirm requirements'));
  await click(button(el, 'Check this page'));
  await vi.waitFor(async () => { await flush(); expect(c.state.phase).toBe('ready'); }, WAIT);
  await flush();
}
const crash = (el: Element): Element => {
  const c = el.querySelector('.sd-crash');
  if (!c) throw new Error('no crash test card');
  return c;
};
const packSection = (el: Element) => el.querySelector('.sd-crash .sd-pack-tests');

describe('panel: extra tests from the bundled pack (F01/F23)', { timeout: 30_000 }, () => {
  it('on the matching fixture shop the list renders, 0 new conflicts is shown, and the decision is unchanged', async () => {
    const pack = await loadBundledPack(NOW, PACK_TEXT);
    expect(pack?.trust).toBe('bundled-unreviewed');
    const a = setup(FULL, pack);
    await confirm(a.el, a.controller);
    const sec = packSection(a.el);
    expect(sec).not.toBeNull();
    expect(text(sec?.querySelector('h4'))).toBe('Extra tests from a pack: Bundled, not yet reviewed');
    // The raw pack id is kept out of the main text, behind a Details disclosure.
    expect(text(sec?.querySelector('details'))).toBe('DetailsPack pk_sd-fixture-shop-brightline v1.2.0');
    expect(text(sec?.querySelector('p'))).not.toContain('pk_sd-fixture-shop-brightline');
    expect(text(sec)).toContain('The pack says it is a synthetic test pack written by the project’s developers with an AI coding assistant, not produced by Square Deal’s runtime AI or by a cloud model (not yet reviewed). It does not come from your page.');
    expect(text(sec)).toContain('No result from this pack is definite.');
    expect(text(sec)).not.toContain('in every reading of this test');
    expect(text(sec)).toContain('they do not change the result above');
    expect(text(sec)).toMatch(/New conflicts the standard check did not already find: 0\./);
    expect(sec?.querySelectorAll('li.sd-pack-test')).toHaveLength(3);
    expect(text(sec)).toContain('Not applicable: you did not say you need access until a date.');
    expect(text(a.el)).toContain('Bundled, not yet reviewed: a synthetic test pack that can add test cases, not facts');
    expect(text(a.el)).not.toMatch(/bundled-unreviewed|imported-candidate|candidate only|not reviewed by the owner/);
    // Never claims review or a model anywhere in the panel.
    expect(text(a.el)).not.toMatch(/Bundled and reviewed|reviewed pack|Firebase AI Logic|proposed by a cloud model/i);
    // The pack's own provenance (Crash test list + the provenance strip's pack lane) never says "no AI" or "hand-written".
    const packLane = a.el.querySelectorAll('.sd-provenance .sd-lane')[1];
    expect(text(packLane)).toContain('written by the project’s developers with an AI coding assistant');
    expect(text(sec) + text(packLane)).not.toMatch(/no AI|hand-written|hand written|without AI/i);
    const withPack = { pill: text(crash(a.el).querySelector('.sd-pill__word')), headline: text(crash(a.el).querySelector('.sd-headline')), state: a.controller.state };
    act(() => root?.unmount()); host?.remove();

    // Same page, no pack: same pill, same headline, same engine state.
    const b = setup(FULL, null);
    await confirm(b.el, b.controller);
    expect(packSection(b.el)).toBeNull();
    expect(text(crash(b.el).querySelector('.sd-pill__word'))).toBe(withPack.pill);
    expect(text(crash(b.el).querySelector('.sd-headline'))).toBe(withPack.headline);
    const sa = withPack.state, sb = b.controller.state;
    expect(sa.phase === 'ready' && sb.phase === 'ready' && sa.verify?.state === sb.verify?.state).toBe(true);
    expect(text(b.el)).toContain('No public pack');
  });

  it('another merchant: nothing from the pack is applied or shown', async () => {
    const pack = await loadBundledPack(NOW, PACK_TEXT);
    const { el, controller } = setup(FULL, pack, 'https://store.example.test/checkout');
    await confirm(el, controller);
    expect(packSection(el)).toBeNull();
    expect(controller.state.phase === 'ready' && controller.state.packTests).toBeNull();
    expect(text(el)).toContain('No public pack');
    expect(text(el)).not.toContain('pk_sd-fixture-shop-brightline');
  });
});
