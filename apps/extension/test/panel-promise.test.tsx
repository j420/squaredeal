// @vitest-environment jsdom
/**
 * F03 Promise Tests mounted in the panel. REAL: @sd/extract adapters (rules → compile), the
 * controller's extractPromises + pure engine testPromise, PanelController, @sd/ui DecisionFlow.
 * FAKE: the capture orchestrator (synthetic fictional page shaped like the demo store's
 * stream-monthly-b fine print) and the tab target (jsdom has no chrome.*); no local model.
 * Synthetic fictional data only; the expected outcomes live only in this test.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, type TabTargetApi } from '../src/panel/App.js';

const NOW = '2026-11-26T12:00:00Z';
const REV1 = `sha256:${'1'.repeat(64)}`;
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice'; text: string };
const ANYTIME = 'You can cancel at any time.';
/** Like stream-monthly-b (fictional): 7-day trial then $7.99/month; effective when the request is received. */
const STREAM_B: S[] = [
  { id: 'head', role: 'heading', text: 'Fictional Stream Box Basic' },
  { id: 'price', role: 'price', text: '7-day free trial, then $7.99/month' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'renew', role: 'terms', text: 'Your free 7-day trial ends on Thu 3 Dec 2026, 12:00 UTC. Unless you cancel before then, your Basic plan renews automatically: you will be charged $7.99 on Thu 3 Dec 2026, 12:00 UTC and every month after that (next: Sun 3 Jan 2027, 12:00 UTC).' },
  { id: 'proc', role: 'terms', text: 'Cancellation requests may take up to 72 hours to process.' },
  { id: 'eff', role: 'terms', text: 'Cancellation takes effect at the time we receive your request.' },
  { id: 'anytime', role: 'terms', text: ANYTIME },
  { id: 'access', role: 'terms', text: 'You keep access until the end of your trial or billing period.' },
  { id: 'charges', role: 'terms', text: 'There are no other charges. There is no minimum term. There is no cancellation fee.' },
  { id: 'tz', role: 'notice', text: 'All times and dates are in UTC.' },
];
/** Same page, but a second plan's recurring price is shown: page-level wording is not attributable (unscoped). */
const UNSCOPED: S[] = [...STREAM_B.slice(0, 2), { id: 'price2', role: 'price', text: 'Premium: $12.99/month' }, ...STREAM_B.slice(2)];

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

function setup(snips: S[]) {
  const page = capture(snips);
  const orchestrator = { captureActiveTab: async () => page, onRevisionChanged: () => () => undefined };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: null, now: () => NOW, merchantKeyFor });
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={null} privacy={new PrivacyLog()} target={target} records={new EphemeralRecordStore('real')} clock={() => NOW} /></StrictMode>));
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
async function checkAndConfirm(el: HTMLElement, c: PanelController): Promise<void> {
  await click(button(el, 'Check this page'));
  await vi.waitFor(async () => { await flush(); expect(c.state.phase).toBe('ready'); }, WAIT);
  fill(el, 'Most you want to pay in total (US dollars, optional)', '0.00');
  fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
  await click(button(el, 'Review requirements'));
  await click(button(el, 'Confirm requirements'));
  await flush();
}
const statuses = (el: Element) => [...el.querySelectorAll('.sd-promises li.sd-promise-case')].map((li) => (li as HTMLElement).dataset['status']);

describe('panel: F03 promise tests', { timeout: 30_000 }, () => {
  it('stream-monthly-b-like page: the quoted sentence and Holds ×3, each with its own evidence', async () => {
    const { el, controller } = setup(STREAM_B);
    await checkAndConfirm(el, controller);
    const sec = el.querySelector('.sd-promises');
    expect(sec).not.toBeNull();
    expect(text(sec?.querySelector('.sd-promise blockquote'))).toBe(`“${ANYTIME}”`);
    expect(statuses(el)).toEqual(['hold', 'hold', 'hold']);
    expect([...el.querySelectorAll('.sd-promises li.sd-promise-case .sd-pill__word')].map((x) => x.textContent)).toEqual(['Holds', 'Holds', 'Holds']);
    expect(text(sec)).toContain('No early-exit fee applies (the page states there is none).');
    expect(text(sec)).not.toMatch(/guarantee/i);
    const s = controller.state;
    expect(s.phase === 'ready' && s.promiseTests?.length).toBe(1);
  });

  it('unscoped page-level wording (two recurring prices, no plan control): "nothing to test"', async () => {
    const { el, controller } = setup(UNSCOPED);
    await checkAndConfirm(el, controller);
    const sec = el.querySelector('.sd-promises');
    expect(sec).not.toBeNull();
    expect(text(sec)).toContain('nothing to test');
    expect(sec?.querySelectorAll('.sd-promise-case')).toHaveLength(0);
    const s = controller.state;
    expect(s.phase === 'ready' && s.promiseTests).toEqual([]);
  });

  it('before an intent is confirmed nothing is rendered and nothing is computed', async () => {
    const { el, controller } = setup(STREAM_B);
    await click(button(el, 'Check this page'));
    await vi.waitFor(async () => { await flush(); expect(controller.state.phase).toBe('ready'); }, WAIT);
    expect(el.querySelector('.sd-promises')).toBeNull();
    const s = controller.state;
    expect(s.phase === 'ready' && s.promiseTests).toBeNull();
  });
});
