// @vitest-environment jsdom
/**
 * F26: after a failed on-device set-up the user can try again on the SAME local route; each try is
 * a click (no automatic loop), re-reads the capability first, and the number of tries per panel
 * session is bounded. FAKE LocalAi (logic only, NOT real inference): its arm/refresh results are
 * scripted per test; the adapter-level retry against the real firebase/ai build is in
 * packages/ai-local/test/failed-init.browser-sdk.test.ts.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { LocalCapability } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { App, MAX_LOCAL_SETUP_ATTEMPTS, PrivacyLog, type LocalAi, type TabTargetApi } from '../src/panel/App.js';

const NOW = '2026-11-26T00:00:00Z';
beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

/**
 * `start`: the capability at mount (StrictMode reads it twice). `reread`: what a re-read returns
 * while the capability is in 'error' (consumed in order). `arms`: what each arm() returns.
 */
function fakeLocal(start: LocalCapability, reread: LocalCapability[], arms: LocalCapability[], rereadEnabled = true): LocalAi & { refreshCalls: number; armCalls: number; rereadEnabled: boolean } {
  let cap: LocalCapability = start;
  const l = {
    refreshCalls: 0, armCalls: 0, rereadEnabled,
    get capability() { return cap; },
    refreshCapability: vi.fn(async () => { l.refreshCalls++; if (cap.state === 'error' && l.rereadEnabled) cap = reread.shift() ?? cap; return cap; }),
    arm: vi.fn(async () => { l.armCalls++; cap = arms.shift() ?? cap; return cap; }),
  };
  return l;
}

function render(local: LocalAi): HTMLElement {
  const controller = new PanelController({
    capture: capturePort({ captureActiveTab: async () => { throw new Error('not used'); }, onRevisionChanged: () => () => undefined }, async () => 7),
    extract: extractPort, local: null, now: () => NOW, merchantKeyFor,
  });
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  act(() => r.render(<StrictMode><App controller={controller} local={local} privacy={new PrivacyLog()} target={target} records={new EphemeralRecordStore('real')} clock={() => NOW} /></StrictMode>));
  return host;
}
const card = (el: HTMLElement) => el.querySelector('.sd-panel__settings') as HTMLElement;
const btn = (el: HTMLElement, name: string) => [...card(el).querySelectorAll('button')].find((b) => b.textContent === name) ?? null;
const click = async (b: HTMLElement | null) => { if (!b) throw new Error('no button'); await act(async () => { b.click(); }); await flush(); };

describe('F26: bounded, user-initiated retry of on-device set-up (fake LocalAi)', () => {
  it('a failed download offers "Try again": it re-reads the capability, re-arms once, and can succeed', async () => {
    const l = fakeLocal({ state: 'downloadable' }, [{ state: 'downloadable' }], [{ state: 'error', message: 'NetworkError' }, { state: 'available' }]);
    const el = render(l);
    await flush();
    const refreshAtStart = l.refreshCalls;
    await click(btn(el, 'Set up on-device AI'));
    expect(l.armCalls).toBe(1);
    expect(card(el).textContent).toContain('On-device AI reported an error or its set-up didn’t finish. Square Deal will use rules only.');
    // No automatic retry: waiting does nothing.
    await flush();
    expect(l.armCalls).toBe(1);
    expect(btn(el, 'Set up on-device AI')).toBeNull();
    await click(btn(el, 'Try again'));
    expect(l.refreshCalls).toBe(refreshAtStart + 1); // capability re-read before re-arming
    expect(l.armCalls).toBe(2);
    expect(card(el).textContent).toContain('On-device AI is ready.');
    expect(btn(el, 'Try again')).toBeNull();
  });

  it('when the re-read says the device cannot run the model, it does not re-arm', async () => {
    const l = fakeLocal({ state: 'downloadable' }, [{ state: 'unavailable' }], [{ state: 'error', message: 'download_incomplete' }]);
    const el = render(l);
    await flush();
    await click(btn(el, 'Set up on-device AI'));
    await click(btn(el, 'Try again'));
    expect(l.armCalls).toBe(1);
    expect(card(el).textContent).toContain('This device cannot run the on-device model. Square Deal will use rules only.');
  });

  it(`stops after ${MAX_LOCAL_SETUP_ATTEMPTS} attempts in one panel session and says so; rules only`, async () => {
    const fail: LocalCapability = { state: 'error', message: 'NetworkError' };
    const l = fakeLocal({ state: 'downloadable' }, Array.from({ length: 10 }, () => ({ state: 'downloadable' as const })), Array.from({ length: 10 }, () => fail));
    const el = render(l);
    await flush();
    await click(btn(el, 'Set up on-device AI'));
    for (let i = 1; i < MAX_LOCAL_SETUP_ATTEMPTS; i++) await click(btn(el, 'Try again'));
    expect(l.armCalls).toBe(MAX_LOCAL_SETUP_ATTEMPTS);
    expect(btn(el, 'Try again')).toBeNull();
    expect(btn(el, 'Set up on-device AI')).toBeNull();
    expect(card(el).textContent).toContain(`Set-up was tried ${MAX_LOCAL_SETUP_ATTEMPTS} times in this panel session and didn’t finish. Square Deal uses rules only`);
  });

  it('an availability error at start can also be retried (re-read only; arm only if Chrome then permits it)', async () => {
    const l = fakeLocal({ state: 'error', message: 'NotSupportedError' }, [{ state: 'available' }], [], false);
    const el = render(l);
    await flush();
    l.rereadEnabled = true; // from now on a re-read sees the model ready
    await click(btn(el, 'Try again'));
    expect(l.armCalls).toBe(0);
    expect(card(el).textContent).toContain('On-device AI is ready.');
  });
});
