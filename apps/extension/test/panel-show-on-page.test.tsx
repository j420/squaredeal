// @vitest-environment jsdom
/**
 * F25 "Show on page" panel wiring (jsdom). REAL: @sd/extract, pure engine, PanelController, @sd/ui,
 * @sd/records, GuardedLocalModel (refusing: no LanguageModel global). FAKE (labelled): the capture
 * orchestrator (synthetic fictional CaptureResult) and the ShowOnPageApi (records calls and returns
 * a chosen status), since jsdom has no chrome.* runtime. The content half is tested in
 * show-on-page.test.ts and in real Chromium in tests/e2e/panel-show-on-page.spec.ts.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { GuardedLocalModel } from '@sd/ai-local';
import { N1_EXTRACT_PROMPT } from '@sd/extract';
import { EphemeralRecordStore } from '@sd/records';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, localModelPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, SHOW_ON_PAGE_COPY, type LocalAi, type ShowOnPageApi, type TabTargetApi } from '../src/panel/App.js';
import type { ShowOnPageInput, ShowOnPageOutcome } from '../src/capture/show-on-page-orchestrator.js';

const NOW = '2026-11-26T00:00:00Z';
const REV1 = `sha256:${'1'.repeat(64)}`, REV2 = `sha256:${'2'.repeat(64)}`;
const TRIAL = [
  { id: 'head', role: 'heading', text: 'Annual membership' },
  { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88 per year.' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'renew', role: 'terms', text: 'Your membership renews automatically each year. Cancel before your trial ends to avoid being charged.' },
  { id: 'access', role: 'terms', text: 'You keep access until the end of your trial or billing period.' },
  { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
] as const;
const capture = (revision = REV1): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision,
  capturedAt: NOW, language: 'en', title: 'Fictional checkout', controls: [],
  snippets: TRIAL.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function setup(showOnPage: ShowOnPageApi | null) {
  let revCb: (n: { tabId: number; revision: string }) => void = () => undefined;
  const orchestrator = { captureActiveTab: async () => capture(), onRevisionChanged: (cb: typeof revCb) => { revCb = cb; return () => undefined; } };
  const privacy = new PrivacyLog();
  const model = new GuardedLocalModel({ firebaseConfig: { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' }, global: {}, onEvent: privacy.push });
  const local: LocalAi = { get capability() { return model.capability; }, refreshCapability: () => model.refreshCapability(), arm: (p) => model.arm(N1_EXTRACT_PROMPT, p) };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: localModelPort(model), now: () => NOW, merchantKeyFor });
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={local} privacy={privacy} target={target} records={new EphemeralRecordStore('real')} clock={() => NOW} showOnPage={showOnPage} /></StrictMode>));
  return { controller, el: host, changePage: (rev: string) => act(() => revCb({ tabId: 7, revision: rev })) };
}

const WAIT = { timeout: 15_000, interval: 20 };
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const buttons = (el: HTMLElement, name: string) => [...el.querySelectorAll('button')].filter((b) => b.textContent?.trim() === name);
const button = (el: HTMLElement, name: string): HTMLButtonElement => {
  const b = buttons(el, name)[0];
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); };
function fill(el: HTMLElement, label: string, value: string): void {
  const l = [...el.querySelectorAll('label')].find((x) => x.textContent === label);
  const input = l && document.getElementById(l.htmlFor) as HTMLInputElement | null;
  if (!input) throw new Error(`no input ${label}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => { setter?.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function checkAndConfirm(el: HTMLElement, c: PanelController): Promise<void> {
  fill(el, 'Most you want to pay in total (US dollars, optional)', '0.00');
  fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
  await click(button(el, 'Review requirements'));
  await click(button(el, 'Confirm requirements'));
  await click(button(el, 'Check this page'));
  await vi.waitFor(async () => { await flush(); expect(c.state.phase).toBe('ready'); }, WAIT);
  await flush();
}
const status = (el: HTMLElement): string | null => el.querySelector('[data-testid="show-on-page-status"]')?.textContent ?? null;

describe('panel F25 "Show on page" wiring', () => {
  it('without a ShowOnPageApi no "Show on page" button and no status region render', async () => {
    const { el, controller } = setup(null);
    await checkAndConfirm(el, controller);
    expect(el.querySelector('.sd-quote')).not.toBeNull();
    expect(buttons(el, 'Show on page')).toEqual([]);
    expect(status(el)).toBeNull();
  });

  it.each<[ShowOnPageOutcome, string]>([
    ['shown', 'Selected on the page.'],
    ['not_found', 'This quote is no longer on the page.'],
    ['page_changed', 'This quote is no longer on the page.'],
    ['ambiguous', 'This text appears more than once, so we can’t point to one place.'],
    ['unreachable', 'Square Deal couldn’t reach the page to show this quote. Check the page again.'],
  ])('a current result offers the button; the click sends {revision, evidenceId, quote} and %s shows its fixed copy', async (outcome, copy) => {
    const calls: ShowOnPageInput[] = [];
    const { el, controller } = setup({ show: async (i) => { calls.push(i); return outcome; } });
    await checkAndConfirm(el, controller);
    expect(status(el)).toBe('');
    const b = buttons(el, 'Show on page');
    expect(b.length).toBeGreaterThan(0);
    const fig = b[0]!.closest('.sd-quote');
    const quote = (fig?.querySelector('blockquote')?.textContent ?? '').replace(/^“|”$/g, '');
    await click(b[0]!);
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.revision).toBe(REV1);
    expect(calls[0]!.quote).toBe(quote);
    expect(TRIAL.some((s) => `ev_${s.id}` === calls[0]!.evidenceId && s.text.includes(quote))).toBe(true);
    expect(status(el)).toBe(copy);
    expect(SHOW_ON_PAGE_COPY[outcome]).toBe(copy);
  });

  it('a rejected show reads as unreachable (fixed copy, never error text)', async () => {
    const { el, controller } = setup({ show: async () => { throw new Error('Could not establish connection. SECRET-DETAIL'); } });
    await checkAndConfirm(el, controller);
    await click(button(el, 'Show on page'));
    await flush();
    expect(status(el)).toBe(SHOW_ON_PAGE_COPY.unreachable);
    expect(el.textContent).not.toContain('SECRET-DETAIL');
  });

  it('after a page change the result is stale: no "Show on page" buttons, the status is cleared, and a late reply is dropped', async () => {
    let resolve: (o: ShowOnPageOutcome) => void = () => undefined;
    const show = vi.fn((): Promise<ShowOnPageOutcome> => new Promise<ShowOnPageOutcome>((r) => { resolve = r; }));
    const { el, controller, changePage } = setup({ show });
    await checkAndConfirm(el, controller);
    await click(button(el, 'Show on page'));
    changePage(REV2);
    await flush();
    expect(controller.state.phase).toBe('stale');
    expect(buttons(el, 'Show on page')).toEqual([]);
    await act(async () => { resolve('shown'); });
    await flush();
    expect(status(el)).toBe('');
    expect(show).toHaveBeenCalledTimes(1);
  });
});
