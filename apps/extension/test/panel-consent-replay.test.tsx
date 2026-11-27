// @vitest-environment jsdom
/**
 * F14 Consent Replay in the extension panel, after a clarification answer (review of 66f5e0a).
 * REAL: @sd/extract adapters (rules + compile), pure engine, PanelController (its answer() records a
 * user_report Evidence), @sd/ui (DecisionFlow, ConsentReplay, Clarification). FAKE: the capture
 * orchestrator (a synthetic fictional page) and the tab target (jsdom has no chrome.*). No model.
 *
 * 1. A clarification answer that makes an add-on required is the user's report: the replay says
 *    "You said this is required" and never quotes "You said: …" as the page's words.
 * 2. A replay result confirmed BEFORE that answer is dropped when the answer changes the offer
 *    (offer.id and offer.revision stay the same), so "Same as what the page had selected." never
 *    sits beside the new required note.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import { REPLAY_COPY } from '@sd/ui';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, type TabTargetApi } from '../src/panel/App.js';
// The web preview shares PanelController, DecisionFlow and ConsentReplay; it is checked the same way.
// Imported after the jsdom getter shims below (its Show-on-page code reads them at module load).
type Preview = typeof import('../../web/preview/src/PreviewPanel.js')['PreviewPanel'];
let PreviewPanel: Preview;

const NOW = '2026-11-26T00:00:00Z';
const REV1 = `sha256:${'1'.repeat(64)}`;
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice' | 'control_label'; text: string };
/** One-time box with an UNticked gift-wrap add-on whose optionality the page does not state. */
const PAGE: S[] = [
  { id: 'head', role: 'heading', text: 'Single box' },
  { id: 'price', role: 'price', text: 'One box, one-time $26.99.' },
  { id: 'fees', role: 'notice', text: 'Taxes and delivery are included.' },
  { id: 'wrap', role: 'control_label', text: 'Gift wrap, one-time $4.00' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
];
const capture = (): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision: REV1,
  capturedAt: NOW, language: 'en', title: 'Fictional checkout',
  controls: [{ controlId: 'ctl_gift-wrap', kind: 'checkbox', labelEvidenceId: 'ev_wrap', state: 'unchecked', disabled: false, group: null }],
  snippets: PAGE.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Same jsdom shims as show-on-page.test.ts: the content code requires real prototype getters.
  const getterless = (p0: object, name: string, get: (this: never) => unknown): void => {
    for (let p: object | null = p0; p; p = Object.getPrototypeOf(p) as object | null) if (Object.getOwnPropertyDescriptor(p, name)?.get) return;
    Object.defineProperty(p0, name, { get, configurable: true });
  };
  getterless(HTMLElement.prototype, 'isContentEditable', function (this: HTMLElement) { return this.closest('[contenteditable=""], [contenteditable="true"]') !== null; } as never);
  getterless(Text.prototype, 'assignedSlot', function () { return null; } as never);
  getterless(Element.prototype, 'assignedSlot', function () { return null; } as never);
  if (!Object.getOwnPropertyDescriptor(Document.prototype, 'designMode')?.get) {
    let mode = 'off';
    Object.defineProperty(Document.prototype, 'designMode', { get: () => mode, set: (v: string) => { mode = v; }, configurable: true });
  }
  ({ PreviewPanel } = await import('../../web/preview/src/PreviewPanel.js'));
});

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function setup(surface: 'panel' | 'preview') {
  const page = capture();
  const orchestrator = { captureActiveTab: async () => page, onRevisionChanged: () => () => undefined };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: null, now: () => NOW, merchantKeyFor });
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode>{surface === 'panel'
    ? <App controller={controller} local={null} privacy={new PrivacyLog()} target={target} records={new EphemeralRecordStore('real')} clock={() => NOW} />
    : <PreviewPanel controller={controller} clock={() => NOW} />}</StrictMode>));
  return { controller, el: host };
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
const replay = (el: Element): HTMLElement => {
  const r = el.querySelector<HTMLElement>('.sd-replay');
  if (!r) throw new Error('no consent replay');
  return r;
};
const inputByLabel = (scope: Element, label: string): HTMLInputElement => {
  const l = [...scope.querySelectorAll('label')].find((x) => x.textContent === label);
  const i = l && scope.querySelector<HTMLInputElement>(`#${CSS.escape(l.htmlFor)}`);
  if (!i) throw new Error(`no input labelled ${label}`);
  return i;
};

describe.each(['panel', 'preview'] as const)('%s: Consent Replay follows the current offer after a clarification answer (F14)', { timeout: 30_000 }, (surface) => {
  it('a confirmed "same" result is dropped when the answer makes the add-on required; the requirement is the user’s, never the page’s words', async () => {
    const { el, controller } = setup(surface);
    // $26.99 box; the unticked $4.00 gift wrap matters only if it is required (budget $28.00).
    fill(el, 'Most you want to pay in total (US dollars, optional)', '28.00');
    fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
    await click(button(el, 'Review requirements'));
    await click(button(el, 'Confirm requirements'));
    await click(button(el, 'Check this page'));
    await vi.waitFor(async () => { await flush(); expect(controller.state.phase).toBe('ready'); }, WAIT);
    await flush();
    const s0 = controller.state;
    if (s0.phase !== 'ready') throw new Error(s0.phase);
    expect(s0.offer.addOns[0]).toMatchObject({ initiallySelected: false, optional: { kind: 'unknown' } });
    const offerKey0 = `${s0.offer.id}|${s0.offer.revision}`;

    // Replay: choose the page's own selection (the box, gift wrap unticked) and confirm → "same".
    let r = replay(el);
    expect(text(r)).not.toContain('required');
    await click(inputByLabel(r, 'Single box'));
    expect(inputByLabel(r, 'Gift wrap, one-time $4.00').checked).toBe(false);
    await click(button(r, REPLAY_COPY.confirm));
    expect(text(r.querySelector('[data-testid="replay-result"]'))).toContain(REPLAY_COPY.same);

    // Answer the clarification while the confirmed replay is open.
    const answer = button(el, 'The add-on is required');
    const before = s0.evidence.length;
    await click(answer);
    await vi.waitFor(async () => { await flush(); expect(controller.state.phase === 'ready' && controller.state.evidence.length).toBe(before + 1); }, WAIT);
    await flush();
    const s1 = controller.state;
    if (s1.phase !== 'ready') throw new Error(s1.phase);
    // The answer changed the offer's facts but not its id or revision (why a revision key was not enough).
    expect(`${s1.offer.id}|${s1.offer.revision}`).toBe(offerKey0);
    const userEv = s1.evidence.at(-1)!;
    expect(userEv).toMatchObject({ sourceKind: 'user_report', normalizedText: 'You said: The add-on is required' });
    expect(s1.offer.addOns[0]?.optional).toMatchObject({ kind: 'observed', value: false, refs: [{ evidenceId: userEv.id }] });

    // Finding 2: the old "same" result is gone; nothing is selected; the form is usable again.
    r = replay(el);
    expect(text(r.querySelector('[data-testid="replay-result"]'))).toBe('');
    expect(text(r)).not.toContain(REPLAY_COPY.same);
    for (const i of r.querySelectorAll('input')) { expect(i.checked).toBe(false); expect(i.matches(':disabled')).toBe(false); }
    expect(r.querySelector('button[type="submit"]')?.textContent).toBe(REPLAY_COPY.confirm);

    // Finding 1: the requirement is the user's own answer, worded as such and never quoted as the page.
    const box = inputByLabel(r, 'Gift wrap, one-time $4.00');
    expect(text(document.getElementById(box.getAttribute('aria-describedby') ?? ''))).toBe(REPLAY_COPY.requiredNoteYou);
    expect(text(r)).not.toContain(REPLAY_COPY.requiredNote);
    expect(text(r)).not.toContain('The page says');
    // The user's words appear only as an evidence quote attributed to them ("Your note"), never as the page's.
    // Each choice shows one quote with the rest behind "Show N more quotes": expand them all first.
    for (const b of [...r.querySelectorAll('button')].filter((x) => /^Show \d+ more quotes?$/.test(text(x)))) await click(b);
    const userQuotes = [...r.querySelectorAll('.sd-quote')].filter((q) => text(q.querySelector('.sd-quote__text')).includes('You said:'));
    expect(userQuotes).toHaveLength(1);
    expect(text(userQuotes[0]!.querySelector('.sd-quote__meta'))).toMatch(/^Your note · /);
    const outsideQuotes = [...r.querySelectorAll('*')].filter((n) => n.children.length === 0 && !n.closest('.sd-quote') && text(n).includes('You said:'));
    expect(outsideQuotes).toHaveLength(0);

    // Confirming the same choice again now reflects the current offer.
    await click(inputByLabel(r, 'Single box'));
    await click(button(r, REPLAY_COPY.confirm));
    const again = text(r.querySelector('[data-testid="replay-result"]'));
    expect(again).toContain('You left “Gift wrap, one-time $4.00” unticked; you said it is required.');
    expect(again).not.toContain(REPLAY_COPY.same);
    expect(again).not.toContain('the page says');
  });
});

