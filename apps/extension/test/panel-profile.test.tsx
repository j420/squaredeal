// @vitest-environment jsdom
/**
 * F11 "Saved requirements" card in the panel: explicit save as a new revision, per-purchase
 * override (pre-fill → explicit confirm → new revision, base unchanged), history, two-click delete.
 * The ProfileStore here is an IN-MEMORY TEST DOUBLE of the interface (jsdom has no WebCrypto
 * CryptoKey/IndexedDB); the real encrypted store is unit-tested (packages/records/test/profile.test.ts)
 * and driven in real Chromium (tests/e2e/profile-store.spec.ts). REAL: @sd/extract adapters,
 * pure engine, PanelController, @sd/ui, @sd/records (in-memory store, deriveStatus/reconcile,
 * buildIcs, buildRequestDraft). FAKE: the capture orchestrator (synthetic fictional page) and the
 * tab target (jsdom has no chrome.*); no local model (local: null → rules only).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult } from '@sd/domain';
import { IntentSchema, type Intent } from '@sd/domain';
import { EphemeralRecordStore, type ProfileHistory, type ProfileRevision, type ProfileStore } from '@sd/records';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, PrivacyLog, type ProfilesApi, type TabTargetApi } from '../src/panel/App.js';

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
  capturedAt: NOW, language: 'en', title: 'Fictional checkout',
  controls: [{ controlId: 'ctl_plan_annual', kind: 'radio', labelEvidenceId: 'ev_head', state: 'checked', disabled: false, group: 'plan' }],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

const reopened: MemoryProfiles[] = [];
beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks(); });

/** In-memory ProfileStore test double (same interface and validation; not the encrypted store). */
class MemoryProfiles implements ProfileStore {
  revs: ProfileRevision[] = [];
  closed = false;
  resets = 0;
  async saveRevision(intent: Intent, savedAt: string): Promise<ProfileRevision> {
    if (this.closed) throw new Error('closed');
    const r = { n: this.revs.length + 1, savedAt, intent: IntentSchema.parse(structuredClone(intent)) };
    this.revs.push(r);
    return structuredClone(r);
  }
  async history(): Promise<ProfileHistory> {
    if (this.closed) throw new Error('closed');
    return { state: 'ok', revisions: structuredClone(this.revs), current: structuredClone(this.revs.at(-1) ?? null) };
  }
  async reset(): Promise<void> { this.revs = []; this.closed = true; this.resets++; }
  close(): void { this.closed = true; }
}

function setup(snips: S[] = FULL, profiles: MemoryProfiles | null = new MemoryProfiles(), api?: ProfilesApi) {
  const page = capture(snips);
  const orchestrator = { captureActiveTab: async () => page, onRevisionChanged: () => () => undefined };
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  const controller = new PanelController({ capture: capturePort(orchestrator, async () => 7), extract: extractPort, local: null, now: () => NOW, merchantKeyFor });
  const records = new EphemeralRecordStore('real');
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  act(() => r.render(<StrictMode><App controller={controller} local={null} privacy={new PrivacyLog()} target={target} records={records} clock={() => NOW}
    profiles={api ?? (profiles ? { store: profiles, reopen: async () => { const n = new MemoryProfiles(); reopened.push(n); return n; } } : null)} /></StrictMode>));
  return { controller, records, el: host, profiles };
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


const card = (el: Element): Element => { const c = [...el.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === 'Saved requirements'); if (!c) throw new Error('no card'); return c; };
async function checkPage(el: HTMLElement, c: PanelController): Promise<void> {
  await click(button(el, 'Check this page'));
  await vi.waitFor(async () => { await flush(); expect(c.state.phase).toBe('ready'); }, WAIT);
  await flush();
}
async function confirmWith(el: HTMLElement, budget: string | null): Promise<void> {
  if (budget !== null) fill(el, 'Most you want to pay in total (US dollars, optional)', budget);
  fill(el, 'Check charges up to (UTC)', '2027-12-01T00:00');
  await click(button(el, 'Review requirements'));
  await click(button(el, 'Confirm requirements'));
  await flush();
}
const pill = (el: Element): string => el.querySelector('.sd-crash .sd-pill__word')?.textContent ?? '';
const inputOf = (el: Element, label: string): HTMLInputElement => {
  const l = [...el.querySelectorAll('label')].find((x) => x.textContent === label);
  const i = l && document.getElementById(l.htmlFor) as HTMLInputElement | null;
  if (!i) throw new Error(`no input ${label}`);
  return i;
};

describe('F11 panel: saved requirements (persistent scope; test double store)', { timeout: 30_000 }, () => {
  it('absent unless the host provides a profile store (release builds: persistence off)', () => {
    const { el } = setup(FULL, null);
    expect([...el.querySelectorAll('h2')].map((h) => h.textContent)).not.toContain('Saved requirements');
    expect(text(el)).toContain('Nothing is saved in this version.');
  });

  it('save is explicit; "use saved" pre-fills only; the per-check override is a new revision and the saved base is unchanged', async () => {
    const { el, controller, profiles } = setup();
    await vi.waitFor(async () => { await flush(); expect(text(card(el))).toContain('None saved.'); }, WAIT);
    expect(text(el)).toContain('These apply to this check only; saving them as your default is a separate step.');
    await checkPage(el, controller);
    await confirmWith(el, '0.00');
    expect(profiles!.revs).toHaveLength(0); // confirming never saves
    const pillA = pill(el);
    expect(pillA).toBe('Conflicts');
    await click(button(card(el), 'Save these requirements as my default'));
    await vi.waitFor(async () => { await flush(); expect(text(card(el))).toContain('Saved as revision 1.'); }, WAIT);
    expect(profiles!.revs.map((r) => [r.n, r.intent.maxTotal?.minor, r.intent.revision])).toEqual([[1, '0', 'r1']]);
    expect(text(card(el))).toContain('The requirements you confirmed for this check are the same as revision 1.');

    // Per-purchase override: pre-fill from the saved base → change → confirm for this check only.
    const applied = vi.spyOn(controller, 'setIntent');
    await click(button(card(el), 'Use my saved requirements for this check'));
    await flush();
    expect(applied).not.toHaveBeenCalled(); // a pre-fill is never applied without confirmation
    expect(text(el)).toContain('Filled in from your saved requirements (revision 1).');
    expect(inputOf(el, 'Most you want to pay in total (US dollars, optional)').value).toBe('0.00');
    expect(controller.state.phase === 'ready' && controller.state.intent?.revision).toBe('r1'); // nothing applied yet
    fill(el, 'Most you want to pay in total (US dollars, optional)', '');
    act(() => { inputOf(el, 'Renewing is fine').click(); });
    await confirmWith(el, null);
    const s = controller.state;
    if (s.phase !== 'ready') throw new Error(s.phase);
    expect(s.intent).toMatchObject({ id: 'intent_saved_p1', revision: 'r2', recurrencePolicy: 'recurring_ok' });
    expect(s.intent?.maxTotal).toBeUndefined();
    expect(s.verify?.intentRevision).toBe('r2');
    expect(pill(el)).not.toBe(pillA); // the override changed this check's outcome
    expect(profiles!.revs).toHaveLength(1);
    expect(profiles!.revs[0]!.intent.maxTotal?.minor).toBe('0'); // base unchanged
    // Saving the override makes revision 2; the earlier one stays in the history.
    await click(button(card(el), 'Save these requirements as my default'));
    await vi.waitFor(async () => { await flush(); expect(text(card(el))).toContain('Saved as revision 2.'); }, WAIT);
    expect(card(el).querySelector('[data-testid="profile-current"]')?.getAttribute('data-revision')).toBe('2');
    expect(card(el).querySelectorAll('[data-testid="profile-history"] li')).toHaveLength(1);
  });

  it('delete asks first, erases the saved requirements and opens a fresh empty store', async () => {
    const { el, controller, profiles } = setup();
    await checkPage(el, controller);
    await confirmWith(el, '0.00');
    await click(button(card(el), 'Save these requirements as my default'));
    await vi.waitFor(async () => { await flush(); expect(profiles!.revs).toHaveLength(1); }, WAIT);
    await click(button(card(el), 'Delete saved requirements'));
    expect(profiles!.resets).toBe(0);
    await click(button(card(el), 'Keep'));
    await click(button(card(el), 'Delete saved requirements'));
    await click(button(card(el), 'Delete permanently'));
    await vi.waitFor(async () => { await flush(); expect(text(card(el))).toContain('Your saved requirements and their encryption key were deleted from this device.'); }, WAIT);
    expect(profiles!.resets).toBe(1);
    await vi.waitFor(async () => { await flush(); expect(text(card(el))).toContain('None saved.'); }, WAIT);
    // The confirmed intent of this check is untouched by deleting the saved one.
    expect(controller.state.phase === 'ready' && controller.state.intent?.maxTotal?.minor).toBe('0');
  });

  it('an unusable profile store is shown as failed with its reason, never used, and a keyless reset recovers', async () => {
    const resetKeyless = vi.fn(async () => undefined);
    const fresh = new MemoryProfiles();
    const { el } = setup(FULL, null, { store: null, error: 'key_unavailable', resetKeyless, reopen: async () => fresh });
    const c = card(el);
    expect(text(c.querySelector('[data-testid="profile-open-failed"]')!)).toBe('Saved requirements can’t be opened on this device (the encryption key could not be created or read), so none are used. You can delete them and start again.');
    expect(buttons(c, 'Use my saved requirements for this check')).toHaveLength(0);
    expect(buttons(c, 'Save these requirements as my default')).toHaveLength(0);
    await click(button(c, 'Delete saved requirements'));
    expect(resetKeyless).not.toHaveBeenCalled();
    await click(button(c, 'Delete permanently'));
    await vi.waitFor(async () => { await flush(); expect(text(card(el))).toContain('None saved.'); }, WAIT);
    expect(resetKeyless).toHaveBeenCalledTimes(1);
    expect(card(el).querySelector('[data-testid="profile-open-failed"]')).toBeNull();
  });

  it('"Delete all records" says plainly that saved requirements are kept, and keeps them', async () => {
    const { el, controller, profiles } = setup();
    await checkPage(el, controller);
    await confirmWith(el, '0.00');
    await click(button(card(el), 'Save these requirements as my default'));
    await vi.waitFor(async () => { await flush(); expect(profiles!.revs).toHaveLength(1); }, WAIT);
    await click(button(el, 'Delete all records'));
    expect(text(el)).toContain('Saved requirements are not affected (delete them under “Saved requirements”).');
    await click(button(el, 'Delete all permanently'));
    await vi.waitFor(async () => { await flush(); expect(text(el)).toContain('All records were deleted from this panel.'); }, WAIT);
    expect(profiles!.revs).toHaveLength(1);
    expect(profiles!.resets).toBe(0);
  });
});
