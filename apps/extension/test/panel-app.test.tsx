// @vitest-environment jsdom
/**
 * Panel App tests (jsdom). REAL: @sd/extract adapters, pure engine, PanelController, @sd/ui,
 * @sd/records (in-memory store) and GuardedLocalModel — given a global WITHOUT LanguageModel, so its
 * guard refuses before any model object exists (this is the real "on-device AI unavailable" path,
 * not a fake model). FAKE: the capture orchestrator (synthetic fictional CaptureResult) and the tab
 * target, since jsdom has no chrome.* runtime.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { GuardedLocalModel } from '@sd/ai-local';
import { N1_EXTRACT_PROMPT } from '@sd/extract';
import { EphemeralRecordStore } from '@sd/records';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, localModelPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, type LocalAi, type TabTargetApi } from '../src/panel/App.js';

const NOW = '2026-11-26T00:00:00Z';
const REV1 = `sha256:${'1'.repeat(64)}`, REV2 = `sha256:${'2'.repeat(64)}`;
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice'; text: string };
const TRIAL: S[] = [
  { id: 'head', role: 'heading', text: 'Annual membership' },
  { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88 per year.' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'renew', role: 'terms', text: 'Your membership renews automatically each year. Cancel before your trial ends to avoid being charged.' },
  { id: 'access', role: 'terms', text: 'You keep access until the end of your trial or billing period.' },
  { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
];
const capture = (snips: S[], revision = REV1): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision,
  capturedAt: NOW, language: 'en', title: 'Fictional checkout', controls: [],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function setup(snips: S[] = TRIAL) {
  let revCb: (n: { tabId: number; revision: string }) => void = () => undefined;
  const page = capture(snips, REV1);
  const orchestrator = {
    captureActiveTab: async () => page,
    onRevisionChanged: (cb: typeof revCb) => { revCb = cb; return () => undefined; },
  };
  const privacy = new PrivacyLog();
  // Real guarded adapter; `global: {}` has no LanguageModel → guard refuses before model creation.
  const model = new GuardedLocalModel({ firebaseConfig: { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' }, global: {}, onEvent: privacy.push });
  const local: LocalAi = { get capability() { return model.capability; }, refreshCapability: () => model.refreshCapability(), arm: (p) => model.arm(N1_EXTRACT_PROMPT, p) };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({
    capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: localModelPort(model),
    now: () => NOW, merchantKeyFor,
  });
  const records = new EphemeralRecordStore('real');
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={local} privacy={privacy} target={target} records={records} clock={() => NOW} /></StrictMode>));
  return {
    controller, records, el: host,
    changePage: (rev: string) => act(() => revCb({ tabId: 7, revision: rev })),
  };
}

/** Generous wait: jsdom files share CPU with other test files; the default 1 s loses timing races under load. */
const WAIT = { timeout: 15_000, interval: 20 };
const text = (el: HTMLElement) => el.textContent ?? '';
const button = (el: HTMLElement, name: string): HTMLButtonElement => {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no button ${name}; have: ${[...el.querySelectorAll('button')].map((x) => x.textContent).join(' | ')}`);
  return b;
};
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); };
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
function fill(el: HTMLElement, label: string, value: string): void {
  const l = [...el.querySelectorAll('label')].find((x) => x.textContent === label);
  const input = l && document.getElementById(l.htmlFor) as HTMLInputElement | null;
  if (!input) throw new Error(`no input ${label}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('no value setter');
  act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
/** Click "Check this page" and wait until the real async pipeline (guard, compile digests) settles. */
async function checkPage(el: HTMLElement, c: PanelController): Promise<void> {
  await click(button(el, 'Check this page'));
  await vi.waitFor(async () => { await flush(); expect(['ready', 'stale', 'error', 'interrupted']).toContain(c.state.phase); }, WAIT);
  await flush();
}
async function confirmIntent(el: HTMLElement): Promise<void> {
  fill(el, 'Most you want to pay in total (US dollars, optional)', '0.00');
  fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
  await click(button(el, 'Review requirements'));
  await click(button(el, 'Confirm requirements'));
}

describe('panel App (real extract + engine + guarded adapter; fake capture)', () => {
  it('provenance shows Rules only when on-device AI is unavailable; the guard refusal is logged; never the device label', async () => {
    const { el, controller } = setup();
    await flush();
    expect(text(el)).toContain('On-device AI is not available in this browser. Square Deal will use rules only.');
    expect(text(el)).toContain('Not run yet');
    await checkPage(el, controller);
    expect(text(el)).toContain('Read: Fictional checkout');
    expect(text(el)).toContain('Rules only');
    expect(text(el)).not.toContain('Gemini Nano on this device');
    expect(text(el)).toContain('isn’t available on this device, so it was never started');
    expect(text(el)).toContain('0 on-device AI runs');
    expect(text(el)).toContain('1 run refused before the model started');
  });

  it('no engine output before a confirmed intent; a real engine decision after confirming', async () => {
    const { el, controller } = setup();
    await checkPage(el, controller);
    const s = controller.state;
    expect(s.phase).toBe('ready');
    if (s.phase === 'ready') { expect(s.verify).toBeNull(); expect(s.total).toBeNull(); }
    expect(text(el)).toContain('Check a page and confirm what you want to see the crash test.');
    expect(el.querySelector('.sd-crash')).toBeNull();
    expect(button(el, 'Save a record on this device').disabled).toBe(true);
    await confirmIntent(el);
    await flush();
    expect(el.querySelector('.sd-crash')).not.toBeNull();
    const after = controller.state;
    expect(after.phase === 'ready' && after.verify?.state).toBe('VIOLATION_FOUND'); // $119.88 renewal vs $0 budget
    expect(text(el)).toContain('Conflicts with what you asked for');
  });

  it('a page revision change marks the result STALE and disables saving', async () => {
    const { el, controller, changePage } = setup();
    await confirmIntent(el); // intent first, then check
    await checkPage(el, controller);
    expect(button(el, 'Save a record on this device').disabled).toBe(false);
    changePage(REV2);
    await flush();
    expect(controller.state.phase).toBe('stale');
    expect(text(el)).toContain('Page changed — check again');
    expect(text(el)).toContain('The page changed since it was read');
    expect(button(el, 'Save a record on this device').disabled).toBe(true);
  });

  it('answering the clarification question records user_report evidence (never merchant evidence)', async () => {
    // Processing time stated, but not WHEN cancellation takes effect; with a cancellation request
    // inside the trial (FutureLab, via the UI) the engine asks about it.
    const { el, controller } = setup([...TRIAL, { id: 'proc', role: 'terms', text: 'Cancellation requests are processed within 72 hours.' }]);
    await confirmIntent(el);
    await checkPage(el, controller);
    fill(el, 'Exact time (UTC)', '2026-12-02T12:00:00Z');
    await click(button(el, 'Set time'));
    await flush();
    expect(controller.state.phase === 'ready' && controller.state.cancelAt).toBe('2026-12-02T12:00:00Z');
    const group = el.querySelector('[role="group"][aria-label="If you have checked, which is it?"]');
    const answer = group?.querySelector('button');
    if (!answer) throw new Error('no clarification answer buttons');
    const label = answer.textContent ?? '';
    const before = controller.state.phase === 'ready' ? controller.state.evidence.length : -1;
    await click(answer);
    await vi.waitFor(async () => { await flush(); expect(controller.state.phase === 'ready' && controller.state.evidence.length).toBe(before + 1); }, WAIT);
    const s = controller.state;
    if (s.phase !== 'ready') throw new Error(s.phase);
    expect(s.evidence.length).toBe(before + 1);
    const ev = s.evidence.at(-1);
    if (!ev) throw new Error('no evidence');
    expect(ev.sourceKind).toBe('user_report');
    expect(ev.captureMethod).toBe('user_report');
    expect(ev.normalizedText).toBe(`You said: ${label}`);
    expect(s.extraction.source).toBe('rules');
  });

  it('saving a record writes to the in-memory store and says it is not persistent', async () => {
    const { el, records, controller } = setup();
    await confirmIntent(el);
    await checkPage(el, controller);
    expect(text(el)).toContain('Records are kept in this panel’s memory only');
    await click(button(el, 'Save a record on this device'));
    await vi.waitFor(async () => { await flush(); expect(text(el)).toMatch(/Record saved|Not saved/); }, WAIT);
    expect(records.persistence).toBe('ephemeral');
    const ids = await records.listReceiptIds();
    expect(ids).toHaveLength(1);
    expect(text(el)).toContain('Record saved (1 in this session).');
    const loaded = await records.loadReceipt(ids[0] ?? '');
    expect(loaded.receipt.scope.merchantKey).toBe('store.example.test');
  });
});

// ── WP4: F11 profile change on one captured page + non-persistence; F06 next question ───────────
const crashPill = (el: HTMLElement): string => el.querySelector('.sd-crash .sd-card__head .sd-pill__word')?.textContent?.trim() ?? '';
function input(el: HTMLElement, label: string): HTMLInputElement {
  const l = [...el.querySelectorAll('label')].find((x) => x.textContent === label);
  const i = l && document.getElementById(l.htmlFor) as HTMLInputElement | null;
  if (!i) throw new Error(`no input ${label}`);
  return i;
}

describe('F11 (WP4): changing the requirements on one captured page changes the outcome; nothing is persisted', () => {
  type Spied = { mock: { calls: unknown[] } };
  let spies: Spied[] = [];
  const g = globalThis as unknown as { chrome?: unknown; indexedDB?: unknown };
  let savedChrome: unknown, savedIdb: unknown, hadChrome = false, hadIdb = false;
  beforeEach(() => {
    hadChrome = 'chrome' in g; savedChrome = g.chrome;
    hadIdb = 'indexedDB' in g; savedIdb = g.indexedDB;
    // jsdom has no chrome.* and no indexedDB: install spy-only shapes so any write attempt is counted.
    const area = () => ({ set: vi.fn(async () => undefined), get: vi.fn(async () => ({})) });
    const storage = { local: area(), session: area(), sync: area() };
    g.chrome = { storage };
    const idb = { open: vi.fn(() => { throw new Error('indexedDB.open must not be called'); }) };
    g.indexedDB = idb;
    spies = [
      storage.local.set, storage.session.set, storage.sync.set, idb.open,
      vi.spyOn(Storage.prototype, 'setItem'),
      vi.spyOn(window.localStorage, 'setItem'), vi.spyOn(window.sessionStorage, 'setItem'),
    ];
  });
  afterEach(() => {
    vi.restoreAllMocks();
    if (hadChrome) g.chrome = savedChrome; else delete g.chrome;
    if (hadIdb) g.indexedDB = savedIdb; else delete g.indexedDB;
  });
  const writes = (): number => spies.reduce((n, s) => n + s.mock.calls.length, 0);

  it('F11: intent A → Conflicts; "Change requirements" → intent B (renewing OK, no budget) → a different pill; remount → empty form; zero storage writes', async () => {
    const first = setup();
    await checkPage(first.el, first.controller);
    await confirmIntent(first.el);
    await flush();
    expect(crashPill(first.el)).toBe('Conflicts');
    expect(first.controller.state.phase === 'ready' && first.controller.state.verify?.state).toBe('VIOLATION_FOUND');
    const revisionA = first.controller.state.phase === 'ready' ? first.controller.state.capture.revision : '';

    // Intent B through the real IntentForm, on the same captured page (no re-check).
    await click(button(first.el, 'Change requirements'));
    expect(input(first.el, 'Most you want to pay in total (US dollars, optional)').value).toBe('');
    fill(first.el, 'Check charges up to (UTC)', '2027-12-01T00:00');
    act(() => { input(first.el, 'Renewing is fine').click(); });
    expect(input(first.el, 'Renewing is fine').checked).toBe(true);
    await click(button(first.el, 'Review requirements'));
    expect(text(first.el)).toContain('No overall budget limit.');
    await click(button(first.el, 'Confirm requirements'));
    await flush();
    const s = first.controller.state;
    if (s.phase !== 'ready') throw new Error(s.phase);
    expect(s.capture.revision).toBe(revisionA);
    expect(s.intent?.recurrencePolicy).toBe('recurring_ok');
    expect(s.intent?.maxTotal).toBeUndefined();
    const pillB = crashPill(first.el);
    expect(pillB).not.toBe('');
    expect(pillB).not.toBe('Conflicts');
    // Renewals and any budget are now fine; the page is silent on mandatory follow-on charges, so the
    // honest outcome is "Depends" (UNRESOLVED), not a match.
    expect(pillB).toBe('Depends');
    expect(s.verify?.state).toBe('UNRESOLVED');
    console.log(`[observation] F11 intent B pill="${pillB}" state=${s.verify?.state}`);

    // Remount: a fresh panel has no intent and an empty form.
    act(() => root?.unmount()); host?.remove(); root = null; host = null;
    const second = setup();
    await flush();
    expect(second.controller.state.phase === 'ready' ? second.controller.state.intent : null).toBeNull();
    expect(input(second.el, 'Most you want to pay in total (US dollars, optional)').value).toBe('');
    expect(input(second.el, 'Check charges up to (UTC)').value).toBe('');
    expect(input(second.el, 'I need access until (UTC, optional)').value).toBe('');
    expect(input(second.el, 'No renewal charge').checked).toBe(true);
    expect(text(second.el)).not.toContain('Change requirements');
    await checkPage(second.el, second.controller);
    expect(second.el.querySelector('.sd-crash')).toBeNull();
    expect(text(second.el)).toContain('Check a page and confirm what you want to see the crash test.');

    expect(writes()).toBe(0);
  });
});

describe('F06 (WP4): answering a clarification moves the panel to the next question', () => {
  it('F06: after answering "when cancelling takes effect", the next question is about a different field (asserted exactly)', async () => {
    const { el, controller } = setup([...TRIAL, { id: 'proc', role: 'terms', text: 'Cancellation requests are processed within 72 hours.' }]);
    await confirmIntent(el);
    await checkPage(el, controller);
    fill(el, 'Exact time (UTC)', '2026-12-02T12:00:00Z');
    await click(button(el, 'Set time'));
    await flush();
    const s0 = controller.state;
    if (s0.phase !== 'ready') throw new Error(s0.phase);
    const before = s0.verify?.nextQuestion?.field ?? null;
    const topicBefore = el.querySelector('.sd-clarify .sd-muted')?.textContent ?? '';
    const qBefore = el.querySelector('.sd-clarify .sd-question')?.textContent ?? '';
    console.log(`[observation] F06 before: field=${before} topic="${topicBefore}" q="${qBefore}"`);
    expect(before).toBe('cancellation.effectiveOn');
    const answer = el.querySelector('[role="group"][aria-label="If you have checked, which is it?"] button');
    if (!answer) throw new Error('no clarification answer buttons');
    const label = answer.textContent ?? '';
    await click(answer as HTMLElement);
    await vi.waitFor(async () => { await flush(); expect(controller.state.phase === 'ready' && controller.state.evidence.at(-1)?.sourceKind).toBe('user_report'); }, WAIT);
    const s1 = controller.state;
    if (s1.phase !== 'ready') throw new Error(s1.phase);
    const after = s1.verify?.nextQuestion?.field ?? null;
    const topicAfter = el.querySelector('.sd-clarify .sd-muted')?.textContent ?? null;
    const qAfter = el.querySelector('.sd-clarify .sd-question')?.textContent ?? null;
    console.log(`[observation] F06 answered "${label}": field=${after} topic="${topicAfter}" q="${qAfter}" state=${s1.verify?.state}`);
    expect(after).not.toBe(before);
    // The page says nothing about mandatory follow-on charges, so that is the next open question.
    expect(after).toBe('option:main.fixedCharges');
    expect(topicAfter).toBe('About: The mandatory follow-on charges');
    expect(qAfter).toBe('Are there mandatory follow-on charges, and how much and when?');
    expect(topicAfter).not.toBe(topicBefore);
    expect(qAfter).not.toBe(qBefore);
  });
});

// Appended F26/F39/F40 cases (WP-B). Imports are hoisted; kept here so the block stays append-only.
import { localLane } from '../src/panel/App.js';
import { localLaneView, packLaneView } from '@sd/ui';

/** Render App with a given controller and log (no local AI card capability). */
function renderApp(controller: PanelController, privacy: PrivacyLog): HTMLElement {
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  act(() => r.render(<StrictMode><App controller={controller} local={null} privacy={privacy} target={target} records={new EphemeralRecordStore('real')} clock={() => NOW} /></StrictMode>));
  return host;
}
const fakeOrchestrator = () => ({ captureActiveTab: async () => capture(TRIAL), onRevisionChanged: () => () => undefined });

describe('F39: CSP violations feed the privacy meter (boot.ts listener → PrivacyLog)', () => {
  /** A synthetic violation carrying a URL and page-like sample in the fields that must NOT be recorded. */
  function violation(directive: unknown): Event {
    const SPV = (globalThis as { SecurityPolicyViolationEvent?: typeof SecurityPolicyViolationEvent }).SecurityPolicyViolationEvent;
    const fields = {
      effectiveDirective: directive, violatedDirective: directive, blockedURI: 'https://exfil.sd-canary.test/x?c=SDCANARY-CHECKOUT-7f3a91',
      sample: 'SDCANARY-CHECKOUT-7f3a91 Renews at $119.88', sourceFile: 'chrome-extension://abc/panel.js', documentURI: 'chrome-extension://abc/panel.html',
      originalPolicy: "connect-src 'none'", disposition: 'enforce', statusCode: 0, lineNumber: 1, columnNumber: 1,
    };
    // jsdom has no SecurityPolicyViolationEvent; there the same shape is built on a plain Event.
    if (SPV && typeof directive === 'string') return new SPV('securitypolicyviolation', fields as SecurityPolicyViolationEventInit);
    const e = new Event('securitypolicyviolation');
    for (const [k, v] of Object.entries(fields)) Object.defineProperty(e, k, { value: v });
    return e;
  }

  it("one violation → '1 blocked or discarded attempt'; the event holds the directive only, no URL or sample", async () => {
    // Listener only: boot.ts hardening is covered by panel-boot-guard.test.ts and would cancel jsdom link clicks here.
    (globalThis as Record<string, unknown>).__SD_DISABLE_HARDENING__ = true;
    const boot = await import('../src/panel/boot.js');
    const privacy = new PrivacyLog();
    boot.onEgressBlocked(privacy.push); // exactly as main.tsx wires it
    const controller = new PanelController({ capture: capturePort(fakeOrchestrator(), async () => 7), extract: extractPort, local: null, now: () => NOW, merchantKeyFor });
    const el = renderApp(controller, privacy);
    await flush();
    expect(text(el)).toContain('0 blocked or discarded attempts');
    act(() => { document.dispatchEvent(violation('connect-src')); });
    await flush();
    expect(text(el)).toContain('1 blocked or discarded attempt');
    expect(text(el)).not.toContain('1 blocked or discarded attempts');
    const events = privacy.snapshot();
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ type: 'egress_blocked', channel: 'connect-src', at: expect.any(Number) });
    const json = JSON.stringify(events);
    for (const bad of ['http', 'sd-canary', 'SDCANARY', '119.88', 'chrome-extension', 'panel.js', "'none'"]) expect(json).not.toContain(bad);
    // A non-token directive (or none at all) is recorded as 'unknown', never echoed.
    act(() => { document.dispatchEvent(violation('connect-src https://exfil.sd-canary.test')); document.dispatchEvent(violation(undefined)); });
    await flush();
    expect(privacy.snapshot().slice(1).map((e) => (e.type === 'egress_blocked' ? e.channel : e.type))).toEqual(['unknown', 'unknown']);
    expect(text(el)).toContain('3 blocked or discarded attempts');
    expect(JSON.stringify(privacy.snapshot())).not.toMatch(/http|sd-canary/);
  });
});

describe("F40: 'running' local lane while the page is being read", () => {
  it("controller phase 'extracting' maps to {kind:'running'}; no source is claimed until it finishes", () => {
    expect(localLane({ phase: 'extracting' })).toEqual({ kind: 'running' });
    expect(localLane({ phase: 'capturing' })).toEqual({ kind: 'not_run' });
    expect(localLane({ phase: 'idle' })).toEqual({ kind: 'not_run' });
    expect(localLane({ phase: 'interrupted' })).toEqual({ kind: 'not_run' });
    const v = localLaneView({ kind: 'running' });
    expect(v).toMatchObject({ label: 'Reading the page…', tone: 'neutral', source: 'not_run' });
    expect(v.label + v.detail).not.toMatch(/Gemini Nano|cloud|Rules only/i);
  });

  it('the panel shows the running label while the local model call is pending, then the actual source', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    // A held local call that then fails closed (the real "unavailable" outcome shape); no fake success.
    const local = { generate: async () => { await gate; return { ok: false as const, reason: 'capability_missing' as const, source: 'unavailable' as const, detail: 'api_missing' }; } };
    const controller = new PanelController({ capture: capturePort(fakeOrchestrator(), async () => 7), extract: extractPort, local, now: () => NOW, merchantKeyFor });
    const el = renderApp(controller, new PrivacyLog());
    await click(button(el, 'Check this page'));
    await vi.waitFor(async () => { await flush(); expect(controller.state.phase).toBe('extracting'); }, WAIT);
    expect(el.querySelector('.sd-provenance')?.textContent ?? '').toContain('Reading the page…');
    release();
    await vi.waitFor(async () => { await flush(); expect(controller.state.phase).toBe('ready'); }, WAIT);
    const prov = el.querySelector('.sd-provenance')?.textContent ?? '';
    expect(prov).toContain('Rules only');
    expect(prov).not.toContain('Reading the page…');
    expect(prov).not.toContain('Gemini Nano on this device');
  });
});

describe('F26: pack age in the pack lane (packLaneView)', () => {
  const base = { packId: 'pk_sd-fixture-shop-brightline', version: '1.2.0', trust: 'bundled-reviewed' as const, digest: `sha256:${'ab'.repeat(32)}` };
  it('age = floor(now − builtAt) in whole days, with validTo; a current reviewed pack keeps the neutral tone', () => {
    const v = packLaneView({ ...base, builtAt: '2026-11-20T00:00:00Z', validTo: '2027-11-20T00:00:00Z', now: '2026-11-26T12:00:00Z' });
    expect(v.age).toEqual({ text: 'Built 6 days ago (2026-11-20); valid until 2027-11-20.', stale: false, ageDays: 6 });
    expect(v.detail).toContain('Built 6 days ago (2026-11-20); valid until 2027-11-20.');
    expect(v.tone).toBe('neutral');
    expect(packLaneView({ ...base, builtAt: '2026-11-26T00:00:00Z', validTo: '2027-11-20T00:00:00Z', now: '2026-11-26T23:59:59Z' }).age?.text).toMatch(/^Built less than a day ago/);
    expect(packLaneView({ ...base, builtAt: '2026-11-25T00:00:00Z', validTo: '2027-11-20T00:00:00Z', now: '2026-11-26T00:00:00Z' }).age?.text).toMatch(/^Built 1 day ago/);
  });

  it('stale labelling: at/after validTo, no validTo, a future builtAt or an unreadable date never reads as current', () => {
    const atExpiry = packLaneView({ ...base, builtAt: '2026-11-20T00:00:00Z', validTo: '2027-11-20T00:00:00Z', now: '2027-11-20T00:00:00Z' });
    expect(atExpiry.age).toMatchObject({ stale: true, ageDays: 365 });
    expect(atExpiry.age?.text).toContain('out of date since 2027-11-20');
    expect(atExpiry.detail).toContain('out of date since 2027-11-20');
    expect(atExpiry.tone).toBe('warning'); // even a reviewed pack warns once stale
    expect(packLaneView({ ...base, builtAt: '2026-11-20T00:00:00Z', now: '2026-11-26T00:00:00Z' }).age).toMatchObject({ stale: true, ageDays: 6 });
    const skew = packLaneView({ ...base, builtAt: '2026-12-20T00:00:00Z', validTo: '2027-11-20T00:00:00Z', now: '2026-11-26T00:00:00Z' }).age;
    expect(skew).toMatchObject({ stale: true, ageDays: null });
    expect(skew?.text).not.toMatch(/-\d+ day/);
    expect(packLaneView({ ...base, builtAt: 'not-a-date', now: '2026-11-26T00:00:00Z' }).age).toMatchObject({ stale: true, ageDays: null });
    // No builtAt or no clock → no age at all (never a guessed age).
    expect(packLaneView({ ...base, validTo: '2027-11-20T00:00:00Z', now: '2026-11-26T00:00:00Z' }).age).toBeNull();
    expect(packLaneView(base).age).toBeNull();
  });
});
