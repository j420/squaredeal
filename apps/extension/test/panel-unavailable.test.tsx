// @vitest-environment jsdom
/**
 * WP1 (integrator item): the engine fails closed once the checked period has ended. The panel must
 * show an explicit "couldn't check" state with no figures, statements or tests, never the
 * "confirm what you want" prompt. Same harness as panel-pack.test.tsx.
 * Original harness notes: F01/F23 pack tests rendered in the panel's Crash test. REAL: @sd/extract adapters, pure engine,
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
let clockNow: string = NOW;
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
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks(); clockNow = NOW; });

function setup(snips: S[] = FULL, pack: LoadedPack | null = null, url = 'http://shop.sd-fixture.test/checkout') {
  const page = { ...capture(snips), sanitizedUrl: url };
  const orchestrator = { captureActiveTab: async () => page, onRevisionChanged: () => () => undefined };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: null, now: () => clockNow, merchantKeyFor, pack });
  const records = new EphemeralRecordStore('real');
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={null} privacy={new PrivacyLog()} target={target} records={records} clock={() => clockNow} /></StrictMode>));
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


import { beforeYouPayView } from '../../../packages/ui/src/view-model.js';
import { BEFORE_YOU_PAY_UNAVAILABLE } from '../../../packages/ui/src/components/BeforeYouPay.js';
import { UNAVAILABLE_COPY } from '../../../packages/ui/src/components/DecisionFlow.js';

describe('panel: checked period ended → explicit UNAVAILABLE (fail closed)', { timeout: 30_000 }, () => {
  it('after the horizon passes, a recompute shows "couldn’t check" in step 2 and Before you pay, with no figures or statements', async () => {
    const a = setup(FULL, await loadBundledPack(NOW, PACK_TEXT));
    await confirm(a.el, a.controller);
    expect(a.el.querySelector('.sd-total')).not.toBeNull();
    expect(text(a.el)).toContain('$119.88');
    // The clock moves past the confirmed "check charges up to" (2027-12-01) and the engine re-runs.
    clockNow = '2027-12-02T00:00:00Z';
    act(() => a.controller.setCancelAt(null));
    await flush();
    const s = a.controller.state;
    expect(s.phase).toBe('ready');
    if (s.phase !== 'ready') throw new Error(s.phase);
    expect(s.unavailable).toEqual({ reason: 'horizon_ended' });
    expect(s.total).toBeNull();
    expect(s.plan).toBeNull();
    expect(s.packTests).toBeNull();
    expect(s.promiseTests).toBeNull();
    const card = a.el.querySelector('[data-testid=crash-unavailable]');
    expect(text(card)).toContain(UNAVAILABLE_COPY.horizon_ended);
    expect(text(card)).toContain('Can’t check');
    expect(text(a.el)).not.toContain('Check a page and confirm what you want to see the crash test.');
    // No figures anywhere: no true total card, no amounts, no Before-you-pay statements or cost.
    expect(a.el.querySelector('.sd-total')).toBeNull();
    expect(a.el.querySelector('.sd-lab')).toBeNull();
    expect(a.el.querySelector('.sd-pack-tests')).toBeNull();
    expect(a.el.querySelector('.sd-statements')).toBeNull();
    expect(a.el.querySelector('.sd-cost')).toBeNull();
    const before = a.el.querySelector('.sd-before');
    expect(text(before)).toContain(BEFORE_YOU_PAY_UNAVAILABLE);
    // No computed amount in the result steps (step 2 crash test, step 4 Before you pay). The user's own
    // requirement summary and quoted page text (behind disclosures in step 1) may still show amounts.
    const steps = [...a.el.querySelectorAll('.sd-flow > .sd-step')];
    expect(steps).toHaveLength(4);
    expect(text(steps[1])).not.toMatch(/\$\d/);
    expect(text(steps[3])).not.toMatch(/\$\d/);
    expect(text(steps[0])).not.toContain('True total');
    expect(text(a.el)).toContain('Nothing can be filled in until the check can run.');
    expect(text(a.el)).not.toContain('Nothing to fill in yet.');
    expect(button(a.el, 'Save a record on this device').disabled).toBe(true);
  });

  it('the Before-you-pay fallback copy is the view-model’s own unavailable notice', () => {
    const v = beforeYouPayView({ total: { optionId: 'x' } as never, offer: {} as never, unavailable: true });
    expect(v.staleText).toBe(BEFORE_YOU_PAY_UNAVAILABLE);
  });

  it('changing requirements to a later date recovers a real result', async () => {
    const a = setup(FULL, null);
    await confirm(a.el, a.controller);
    clockNow = '2027-12-02T00:00:00Z';
    act(() => a.controller.setCancelAt(null));
    await flush();
    expect(a.el.querySelector('[data-testid=crash-unavailable]')).not.toBeNull();
    await click(button(a.el, 'Change requirements'));
    fill(a.el, 'Most you want to pay in total (US dollars, optional)', '0.00');
    fill(a.el, 'Check charges up to (UTC)', '2028-12-01T00:00');
    await click(button(a.el, 'Review requirements'));
    await click(button(a.el, 'Confirm requirements'));
    await flush();
    const s = a.controller.state;
    expect(s.phase === 'ready' && s.unavailable).toBeNull();
    expect(a.el.querySelector('[data-testid=crash-unavailable]')).toBeNull();
    expect(a.el.querySelector('.sd-crash')).not.toBeNull();
  });
});
