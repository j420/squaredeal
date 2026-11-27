// @vitest-environment jsdom
/**
 * F26 pack age in the panel's provenance strip. REAL: @sd/extract adapters, pure engine,
 * PanelController, @sd/ui (packAge/packLaneView), the shipped bundled pack validated by the shared
 * importer. FAKE: the capture orchestrator (synthetic fictional page) and the tab target (jsdom has
 * no chrome.*); no local model (rules only). Synthetic fictional data only.
 *
 * The age is computed from the validated pack's scope.observedAt / scope.validTo and the
 * controller's clock; the expected text is both written out and checked against packAge itself.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult, type Instant } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import { packAge } from '@sd/ui';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, packInput, type TabTargetApi } from '../src/panel/App.js';
import { loadBundledPack, type LoadedPack } from '../src/panel/bundled-pack.js';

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
const capture = (capturedAt: Instant): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'http://shop.sd-fixture.test/checkout', revision: REV1,
  capturedAt, language: 'en', title: 'Fictional checkout', controls: [],
  snippets: FULL.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks(); });

/** capturedAt: when the page was read; now: the controller/panel clock when the tests are computed. */
function setup(pack: LoadedPack | null, capturedAt: Instant, now: Instant) {
  const page = capture(capturedAt);
  const orchestrator = { captureActiveTab: async () => page, onRevisionChanged: () => () => undefined };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: null, now: () => now, merchantKeyFor, pack });
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={null} privacy={new PrivacyLog()} target={target} records={new EphemeralRecordStore('real')} clock={() => now} /></StrictMode>));
  return { controller, el: host };
}

const WAIT = { timeout: 15_000, interval: 20 };
const text = (el: Element | null | undefined) => el?.textContent ?? '';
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
  if (!setter) throw new Error('no value setter');
  act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function confirm(el: HTMLElement, c: PanelController, horizon: string): Promise<void> {
  fill(el, 'Most you want to pay in total (US dollars, optional)', '0.00');
  fill(el, 'Check charges up to (UTC)', horizon);
  await click(button(el, 'Review requirements'));
  await click(button(el, 'Confirm requirements'));
  await click(button(el, 'Check this page'));
  await vi.waitFor(async () => { await flush(); expect(c.state.phase).toBe('ready'); }, WAIT);
  await flush();
}
const packLane = (el: Element) => el.querySelectorAll('.sd-provenance .sd-lane')[1];

describe('panel: pack age in the provenance strip (F26)', { timeout: 30_000 }, () => {
  it('the bundled test pack shows its age and valid-until date, computed from scope.observedAt/validTo and the controller clock', async () => {
    const NOW = '2026-11-26T12:00:00Z';
    const pack = await loadBundledPack(NOW, PACK_TEXT);
    expect(pack?.pack.scope).toMatchObject({ observedAt: '2026-11-20T00:00:00Z', validTo: '2027-11-20T00:00:00Z' });
    const { el, controller } = setup(pack, NOW, NOW);
    await confirm(el, controller, '2027-12-01T00:00');
    const s = controller.state;
    expect(s.phase === 'ready' && s.packTests ? { builtAt: s.packTests.builtAt, validTo: s.packTests.validTo, now: s.packTests.now } : null)
      .toEqual({ builtAt: '2026-11-20T00:00:00Z', validTo: '2027-11-20T00:00:00Z', now: NOW });
    const expected = packAge('2026-11-20T00:00:00Z', '2027-11-20T00:00:00Z', NOW);
    expect(expected).toEqual({ text: 'Built 6 days ago (2026-11-20); valid until 2027-11-20.', stale: false, ageDays: 6 });
    const lane = packLane(el);
    expect(text(lane)).toContain('pk_sd-fixture-shop-brightline v1.2.0');
    expect(text(lane)).toContain(expected!.text);
    expect(text(lane)).not.toContain('out of date');
    // Unreviewed bundled pack: warning tone regardless of age.
    expect(lane?.className).toContain('sd-lane--warning');
  });

  it('a pack whose validTo has passed by the controller clock is labelled out of date', async () => {
    // The page was read (and the pack validated) before validTo; the result is computed after it.
    const READ_AT = '2027-11-19T12:00:00Z';
    const NOW = '2027-11-21T00:00:00Z';
    const pack = await loadBundledPack(READ_AT, PACK_TEXT);
    expect(pack).not.toBeNull();
    const { el, controller } = setup(pack, READ_AT, NOW);
    await confirm(el, controller, '2028-12-01T00:00');
    const expected = packAge('2026-11-20T00:00:00Z', '2027-11-20T00:00:00Z', NOW);
    expect(expected).toEqual({ text: 'Built 366 days ago (2026-11-20); out of date since 2027-11-20 — its tests should not be relied on.', stale: true, ageDays: 366 });
    const lane = packLane(el);
    expect(text(lane)).toContain('pk_sd-fixture-shop-brightline v1.2.0');
    expect(text(lane)).toContain(expected!.text);
    expect(text(lane)).not.toContain('valid until');
    expect(lane?.className).toContain('sd-lane--warning');
  });

  it('packInput passes no age inputs when there are no pack tests, and never a validTo the pack did not state', () => {
    expect(packInput(null)).toBeNull();
    const base = { packId: 'pk_x', version: '1.0.0', trust: 'bundled-unreviewed' as const, digest: `sha256:${'a'.repeat(64)}`, provider: 'developer-authored' as const, builtAt: '2026-11-20T00:00:00Z', now: '2026-11-21T00:00:00Z', hints: {} as never };
    const p = packInput(base);
    expect(p).toMatchObject({ builtAt: '2026-11-20T00:00:00Z', now: '2026-11-21T00:00:00Z' });
    expect(p && 'validTo' in p).toBe(false);
  });
});
