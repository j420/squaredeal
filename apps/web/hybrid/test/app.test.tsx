/**
 * jsdom render of the D1 hybrid route with an injected FAKE port (test-only, no Firebase, no model).
 * "Not configured" must make zero model calls and zero requests and show no AI output.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { getApps } from 'firebase/app';
import { rulesExtract } from '@sd/extract';
import type { OfferProposal } from '@sd/domain';
import { App, type HybridPort } from '../src/App.js';
import { initHybrid } from '../src/firebase.js';
import { HYBRID_FIXTURES } from '../src/fixtures.js';
import { fakeHybridGenerator, type FakeReply } from './fake-hybrid-generator.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement; let root: Root;
const fetchSpy = vi.fn();
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); vi.stubGlobal('fetch', fetchSpy); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); fetchSpy.mockReset(); });

const button = (label: RegExp): HTMLButtonElement => {
  const b = [...host.querySelectorAll('button')].find((x) => label.test(x.textContent ?? ''));
  if (!b) throw new Error(`no button ${String(label)}`);
  return b;
};
const click = async (label: RegExp) => { const b = button(label); await act(async () => { b.click(); }); };
const until = async (pred: () => boolean) => {
  for (let i = 0; i < 200 && !pred(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(pred()).toBe(true);
};
/** Test-only stand-in for a model reply, made from the fixture's own text. */
const grounded = (id: string): OfferProposal => rulesExtract(HYBRID_FIXTURES.find((f) => f.id === id)!.capture)!;

function fakePort(reply: Parameters<typeof fakeHybridGenerator>[0]): HybridPort & { calls: unknown[] } {
  const gen = fakeHybridGenerator(reply);
  return Object.assign(gen, { deviceAvailability: async () => 'available' as const, prepareDevice: async () => 'available' as const });
}
const ready = (model: HybridPort) => ({ state: 'ready' as const, model, modelId: 'gemini-0.0-fake-test-only', appCheck: 'recaptcha-enterprise' as const });

describe('D1 hybrid route page', () => {
  it('not configured: honest status, run buttons disabled, deterministic result still shown, zero calls and fetches', async () => {
    await act(async () => root.render(<App status={{ state: 'not_configured', reason: 'missing VITE_FIREBASE_CONFIG and VITE_APPCHECK_SITE_KEY' }} clock={() => 0} />));
    await until(() => /Matches the build-time allowlist/.test(host.textContent ?? '') && /Conflicts|Matches —|Depends/.test(host.querySelector('[aria-labelledby="h-rules"]')?.textContent ?? ''));
    // The test passes its own reason; the page shows it after "Not configured:" (initHybrid passes human text).
    expect(host.textContent).toContain('Not configured: missing VITE_FIREBASE_CONFIG and VITE_APPCHECK_SITE_KEY.');
    expect(button(/PREFER_ON_DEVICE/).disabled).toBe(true);
    expect(button(/ONLY_IN_CLOUD/).disabled).toBe(true);
    expect(host.querySelectorAll('.badge-cloud, .badge-device')).toHaveLength(0);
    expect(host.querySelector('textarea, input[type="text"], input:not([type]), [contenteditable]')).toBeNull();
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(HYBRID_FIXTURES.length);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('initHybrid without owner config creates no Firebase app (so no App Check, no model, no request)', () => {
    // Judge walkthrough: the page never shows build-variable names; they go to console.info only.
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    expect(initHybrid({ DEV: false })).toEqual({ state: 'not_configured', reason: 'Cloud AI isn’t set up for this copy of the site' });
    expect(info.mock.calls.flat().join(' ')).toContain('missing VITE_FIREBASE_CONFIG and VITE_APPCHECK_SITE_KEY');
    info.mockRestore();
    expect(initHybrid({ DEV: false, VITE_FIREBASE_CONFIG: '{}', VITE_APPCHECK_SITE_KEY: 'abcdefghijkl' })).toMatchObject({ state: 'not_configured' });
    expect(getApps()).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows the SDK-reported source per response: on_device and in_cloud on one surface, next to the rules result', async () => {
    const port = fakePort((input, mode): FakeReply => ({ source: mode === 'only_in_cloud' ? 'in_cloud' : 'on_device', value: grounded(input.fixtureId) }));
    await act(async () => root.render(<App status={ready(port)} clock={() => Date.UTC(2026, 10, 27)} />));
    await until(() => !button(/PREFER_ON_DEVICE/).disabled);
    expect(host.textContent).toContain('This browser reports the on-device model is available');
    await click(/PREFER_ON_DEVICE/);
    await until(() => host.querySelectorAll('.badge-device').length === 1);
    await click(/ONLY_IN_CLOUD/);
    await until(() => host.querySelectorAll('.badge-cloud').length === 1);
    expect(host.querySelector('.badge-device')?.textContent).toContain('on_device');
    expect(host.querySelector('.badge-cloud')?.textContent).toContain('in_cloud');
    expect(host.textContent).toContain('on this device × 1, in the cloud × 1');
    expect(host.querySelector('.badge-device')?.textContent).toContain('On this device (on_device)');
    expect(host.querySelector('.badge-cloud')?.textContent).toContain('In the cloud (in_cloud)');
    expect(host.textContent).toContain('Same engine outcome with and without the model’s validated facts.');
    expect(host.querySelectorAll('tr.ag-agree').length).toBeGreaterThan(0);
    expect(port.calls).toHaveLength(2);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a model value that differs from its quote is shown as rejected, beside the rules value', async () => {
    const bad = grounded('fitness-annual-original');
    const a = bad.options[0]!;
    if (a.recurringAmount.status === 'stated') a.recurringAmount = { ...a.recurringAmount, value: '1.00' };
    const port = fakePort(() => ({ source: 'in_cloud', value: bad }));
    await act(async () => root.render(<App status={ready(port)} clock={() => 0} />));
    await until(() => !button(/PREFER_ON_DEVICE/).disabled);
    await click(/PREFER_ON_DEVICE/);
    await until(() => host.querySelectorAll('tr.ag-model_rejected').length === 1);
    const row = host.querySelector('tr.ag-model_rejected')!;
    expect(row.textContent).toContain('recurringAmount');
    expect(row.textContent).toContain('119.88');
    expect(row.textContent).toContain('1.00');
    expect(row.textContent).toContain('value_differs_from_quote');
  });

  it('an SDK failure shows no model result and no source badge', async () => {
    const port = fakePort(() => ({ fail: 'sdk_error' }));
    await act(async () => root.render(<App status={ready(port)} clock={() => 0} />));
    await until(() => !button(/PREFER_ON_DEVICE/).disabled);
    await click(/PREFER_ON_DEVICE/);
    await until(() => /No model result/.test(host.textContent ?? ''));
    expect(host.querySelectorAll('.badge-cloud, .badge-device')).toHaveLength(0);
    expect(host.textContent).toContain('on this device × 0, in the cloud × 0');
  });

  it('init error: honest status and nothing runs', async () => {
    await act(async () => root.render(<App status={{ state: 'error', reason: 'FirebaseError' }} clock={() => 0} />));
    expect(host.textContent).toContain('Firebase initialisation failed (FirebaseError)');
    expect(button(/PREFER_ON_DEVICE/).disabled).toBe(true);
  });
});
