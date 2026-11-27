// @vitest-environment jsdom
/**
 * Panel wiring for F29 ScanFindings and F10 ReversibilityMap (jsdom).
 * REAL: @sd/extract adapters (rules → validate → compile) and scanPatterns, pure engine,
 * PanelController, @sd/ui, in-memory record store, GuardedLocalModel with no LanguageModel global
 * (the real "on-device AI unavailable" path). FAKE: the capture orchestrator (synthetic fictional
 * CaptureResults) — and, in the F10 test only, an extract port whose compile returns the engine's
 * fictional F10 fixture offer, because the H extractor does not derive minimum terms or exit fees.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult, type ControlObs, type Instant } from '@sd/domain';
import { GuardedLocalModel } from '@sd/ai-local';
import { N1_EXTRACT_PROMPT } from '@sd/extract';
import { EphemeralRecordStore } from '@sd/records';
import { PanelController, type ExtractPort } from '../src/panel/controller.js';
import { capturePort, extractPort, localModelPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, type LocalAi, type TabTargetApi } from '../src/panel/App.js';
import { F10_NOW, f10Intent, f10Offer } from '../../../packages/engine/test/fixtures.js';

const NOW = '2026-11-26T00:00:00Z';
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice' | 'control_label' | 'button_label'; text: string; controlId?: string };

/** Fictional store page: one plan, optional gift-wrap checkbox (its hint carries the checkbox's controlId). */
function page(o: { checked: boolean; rev: string; at?: Instant; price?: string; renew?: string; lang?: string; extra?: S[] }): CaptureResult {
  const snips: S[] = [
    { id: 'head', role: 'heading', text: 'Fictional Yoga Club' },
    { id: 'price', role: 'price', text: o.price ?? 'Try 7 days free, then $119.88 per year.' },
    { id: 'total', role: 'total', text: 'Due today: $0.00' },
    { id: 'gift', role: 'control_label', text: 'Add a welcome pack — $4.00 today' },
    { id: 'gift_hint', role: 'notice', text: 'Optional. Remove it any time before paying.', controlId: 'ctl_gift' },
    { id: 'renew', role: 'terms', text: o.renew ?? 'Your membership renews automatically each year. Cancel before your trial ends to avoid being charged.' },
    { id: 'access', role: 'terms', text: 'You keep access until the end of your trial or billing period.' },
    { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
    { id: 'tz', role: 'notice', text: 'All times are UTC.' },
    ...(o.extra ?? []),
  ];
  const controls: ControlObs[] = [{ controlId: 'ctl_gift', kind: 'checkbox', labelEvidenceId: 'ev_gift', state: o.checked ? 'checked' : 'unchecked', disabled: false, group: null }];
  return CaptureResultSchema.parse({
    type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision: `sha256:${o.rev.repeat(64)}`,
    capturedAt: o.at ?? NOW, language: o.lang ?? 'en', title: 'Fictional checkout', controls,
    snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i, ...(s.controlId ? { controlId: s.controlId } : {}) })),
    coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
  });
}

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function setup(first: CaptureResult, opts: { extract?: ExtractPort; now?: Instant } = {}) {
  let current = first;
  let revCb: (n: { tabId: number; revision: string }) => void = () => undefined;
  const orchestrator = { captureActiveTab: async () => current, onRevisionChanged: (cb: typeof revCb) => { revCb = cb; return () => undefined; } };
  const privacy = new PrivacyLog();
  const model = new GuardedLocalModel({ firebaseConfig: { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' }, global: {}, onEvent: privacy.push });
  const local: LocalAi = { get capability() { return model.capability; }, refreshCapability: () => model.refreshCapability(), arm: (p) => model.arm(N1_EXTRACT_PROMPT, p) };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const now = opts.now ?? NOW;
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: opts.extract ?? extractPort, local: localModelPort(model), now: () => now, merchantKeyFor });
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={local} privacy={privacy} target={target} records={new EphemeralRecordStore('real')} clock={() => now} /></StrictMode>));
  return {
    controller, el: host,
    /** The page changes (new revision) and the content script reports it. */
    changePage: (next: CaptureResult) => { current = next; act(() => revCb({ tabId: 7, revision: next.revision })); },
  };
}

const text = (el: HTMLElement) => el.textContent ?? '';
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function checkPage(el: HTMLElement, c: PanelController): Promise<void> {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.trim() === 'Check this page');
  if (!b) throw new Error('no Check this page button');
  await act(async () => { b.click(); });
  await vi.waitFor(async () => { await flush(); expect(['ready', 'stale', 'error', 'interrupted']).toContain(c.state.phase); });
  await flush();
}
const scanRegion = (el: HTMLElement) => [...el.querySelectorAll('section')].find((s) => s.querySelector('h3')?.textContent === 'How this page presents its terms') ?? null;

describe('panel: F29 ScanFindings wiring (real extract + detectors)', () => {
  it('an optional add-on ticked at the first read is noted, quotes first; the first read is kept across re-checks', async () => {
    const { el, controller, changePage } = setup(page({ checked: true, rev: '1' }));
    await checkPage(el, controller);
    const region = scanRegion(el);
    expect(region).not.toBeNull();
    expect(region?.textContent).toMatch(/Optional add-on already ticked: Add a welcome pack/);
    expect(region?.textContent).toMatch(/“Optional”/);
    expect(region?.textContent).toMatch(/When Square Deal first read this page: ticked/);
    expect(region?.querySelector('[aria-live="polite"]')).not.toBeNull();

    // the consumer unticks the box: the page changes → notes go stale until checked again
    changePage(page({ checked: false, rev: '2' }));
    await flush();
    expect(scanRegion(el)?.textContent).toMatch(/Check it again/);
    await checkPage(el, controller);
    expect(scanRegion(el)?.textContent).toMatch(/When Square Deal first read this page: ticked/);
    expect(scanRegion(el)?.textContent).toMatch(/Now: unticked/);
  });

  it('a page first read with the box unticked has nothing to note (honest page)', async () => {
    const { el, controller } = setup(page({ checked: false, rev: '3' }));
    await checkPage(el, controller);
    expect(scanRegion(el)?.textContent).toMatch(/Nothing to note for these checks on this page/);
  });

  it('renewal stated only in the fine print is noted with both quotes', async () => {
    const renew = 'Your membership renews automatically every year at $119.88 until you cancel. Cancel before your trial ends to avoid being charged.';
    const { el, controller } = setup(page({ checked: false, rev: '4', price: 'Try 7 days free, then $119.88', renew }));
    await checkPage(el, controller);
    const t = scanRegion(el)?.textContent ?? '';
    expect(t).toMatch(/Renewal stated away from the price/);
    expect(t).toMatch(/“Your membership renews automatically every year at \$119\.88 until you cancel”/);
    expect(t).toMatch(/“Try 7 days free, then \$119\.88”/);
  });

  it('renewal wording without a settled schedule is shown as "can\'t tell", with no suggested pattern', async () => {
    const { el, controller } = setup(page({ checked: false, rev: '8', price: 'Try 7 days free, then $119.88' }));
    await checkPage(el, controller);
    const t = scanRegion(el)?.textContent ?? '';
    expect(t).toMatch(/Can’t tell: The renewal terms for this plan could not be pinned down from the page/);
    expect(t).not.toMatch(/What this may mean/);
  });

  it('F29 language gate: a non-English page is NOT checked — never "nothing to note", no note even for English-looking text', async () => {
    for (const lang of ['fr', 'und']) {
      const renew = 'Your membership renews automatically every year at $119.88 until you cancel. Cancel before your trial ends to avoid being charged.';
      const { el, controller } = setup(page({ checked: true, rev: lang === 'fr' ? 'a' : 'b', price: 'Try 7 days free, then $119.88', renew, lang }));
      await checkPage(el, controller);
      const t = scanRegion(el)?.textContent ?? '';
      expect(t).toMatch(/These checks read English pages only, so this page was not checked/);
      expect(t).not.toMatch(/Nothing to note/);
      expect(t).not.toMatch(/Noted|Renewal stated away from the price|Optional add-on already ticked/);
      act(() => root?.unmount()); host?.remove(); root = null; host = null;
    }
    // control: the same page declared English is checked and noted
    const { el, controller } = setup(page({ checked: true, rev: 'c', lang: 'en-GB' }));
    await checkPage(el, controller);
    expect(scanRegion(el)?.textContent).toMatch(/Optional add-on already ticked/);
  });

  it('F29 (E) resetting countdown: noted only after a second user-initiated read shows more time left', async () => {
    const cd = (t: string): S => ({ id: 'timer', role: 'notice', text: `Offer reserved for you — ends in ${t}` });
    const { el, controller, changePage } = setup(page({ checked: false, rev: 'd', extra: [cd('07:12')] }), { now: '2026-11-26T00:10:00Z' });
    await checkPage(el, controller);
    expect(scanRegion(el)?.textContent).toMatch(/Can’t tell: Square Deal has read this countdown only once/);
    changePage(page({ checked: false, rev: 'e', at: '2026-11-26T00:06:00Z', extra: [cd('09:58')] }));
    await checkPage(el, controller);
    const t = scanRegion(el)?.textContent ?? '';
    expect(t).toMatch(/Countdown showed more time on a later read/);
    expect(t).toMatch(/When Square Deal first read this page: 07:12 left/);
    expect(t).toMatch(/When it read the page again: 09:58 left/);
  });

  it('F29 (E) guilt-worded decline button: exact label quoted with the neutral alternative', async () => {
    const { el, controller } = setup(page({ checked: false, rev: 'f', extra: [{ id: 'decline', role: 'button_label', text: 'No thanks, I don’t want to save money' }] }));
    await checkPage(el, controller);
    const t = scanRegion(el)?.textContent ?? '';
    expect(t).toMatch(/Guilt-worded way to say no/);
    expect(t).toMatch(/“No thanks, I don’t want to save money”/);
    expect(t).toMatch(/A neutral way to offer the same choice: “No thanks”/);
  });

  it('no notes section before any page is checked', async () => {
    const { el } = setup(page({ checked: true, rev: '5' }));
    await flush();
    expect(scanRegion(el)).toBeNull();
  });
});

describe('panel: F10 ReversibilityMap wiring', () => {
  it('not shown for the H extractor\'s offers (no minimum term or exit fee is derived from page text)', async () => {
    const { el, controller } = setup(page({ checked: false, rev: '6' }));
    await checkPage(el, controller);
    expect(text(el)).not.toContain('Cost of leaving early');
  });

  it('with an offer that has a minimum term + exit fee (FAKE compile → engine F10 fixture) and a confirmed intent: real engine rows', async () => {
    const fakeExtract: ExtractPort = { ...extractPort, compile: async () => ({ offer: f10Offer(), evidence: [], unsupported: [] }) };
    const { el, controller } = setup(page({ checked: false, rev: '7', at: F10_NOW }), { extract: fakeExtract, now: F10_NOW });
    await checkPage(el, controller);
    expect(text(el)).toContain('Cost of leaving early');
    expect(text(el)).toContain('Confirm what you want first to see the cost of leaving early.');
    act(() => controller.setIntent(f10Intent()));
    await flush();
    const table = [...el.querySelectorAll('table')].find((t) => t.querySelector('caption')?.textContent === 'Total paid if you cancel just after each payment');
    expect(table).toBeTruthy();
    const rows = [...(table?.querySelectorAll('tbody tr') ?? [])].map((r) => r.textContent ?? '');
    expect(rows[0]).toMatch(/After 1 paid month.*\$110\.00.*\$130\.00/);
    expect(rows[5]).toMatch(/After 6 paid months.*\$60\.00.*\$180\.00/);
    expect(rows[11]).toMatch(/After 12 paid months.*none.*\$240\.00/);
  });
});
