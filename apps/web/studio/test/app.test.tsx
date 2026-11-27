/** jsdom render of the studio. "not configured" must make zero requests and show no AI output. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from '../src/App.js';
import type { CloudStatus } from '../src/firebase.js';
import { FAKE_C1, FAKE_C2, fakeGenerator } from './fake-generator.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement; let root: Root;
const fetchSpy = vi.fn();
beforeEach(() => {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  vi.stubGlobal('fetch', fetchSpy);
  URL.createObjectURL = vi.fn(() => 'blob:test-pack');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); fetchSpy.mockReset(); });
const click = async (label: RegExp) => {
  const b = [...host.querySelectorAll('button')].find((x) => label.test(x.textContent ?? ''));
  if (!b) throw new Error(`no button ${String(label)}`);
  await act(async () => { b.click(); });
};
/** Wait (bounded) for async work such as SHA-256 digests to settle. */
const until = async (pred: () => boolean) => {
  for (let i = 0; i < 100 && !pred(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(pred()).toBe(true);
};

describe('Policy Studio page', () => {
  it('cloud not configured: honest status, C1 disabled, no cloud cards, zero fetches', async () => {
    await act(async () => root.render(<App cloud={{ state: 'not_configured', reason: 'missing VITE_FIREBASE_CONFIG and VITE_APPCHECK_SITE_KEY' }} clock={() => 0} />));
    expect(host.textContent).toContain('Cloud not configured: missing VITE_FIREBASE_CONFIG and VITE_APPCHECK_SITE_KEY.');
    const c1 = [...host.querySelectorAll('button')].find((b) => /interpret policy/.test(b.textContent ?? ''));
    expect(c1?.disabled).toBe(true);
    expect(host.querySelectorAll('.badge-cloud')).toHaveLength(0);
    expect(host.querySelector('textarea, input[type="text"], [contenteditable]')).toBeNull();
    expect(host.querySelectorAll('input[type="radio"]').length).toBeGreaterThanOrEqual(2);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('with a (FAKE, test-only) ready model: Cloud badges, validator ✓/✗ with reasons, pack digest and comparison', async () => {
    const gen = fakeGenerator({ C1_interpretPublicPolicy: FAKE_C1, C2_generateTestCandidates: FAKE_C2 });
    const cloud = { state: 'ready', model: gen, modelId: 'gemini-3.5-flash-lite', projectId: 'p', appCheck: 'recaptcha-enterprise' } as unknown as CloudStatus;
    await act(async () => root.render(<App cloud={cloud} clock={() => Date.parse('2026-11-26T10:00:00Z')} />));
    await click(/interpret policy/);
    await until(() => host.querySelectorAll('.badge-cloud').length > 0);
    expect(host.querySelectorAll('.badge-cloud').length).toBeGreaterThan(4);
    expect(host.textContent).toContain('prompt c1-2026-11-26.1');
    await click(/generate tests/);
    await until(() => /unknown_template/.test(host.textContent ?? ''));
    const rejected = [...host.querySelectorAll('.card.rejected')].map((c) => c.textContent);
    expect(rejected.some((t) => /quote_not_found/.test(t ?? ''))).toBe(true);
    expect(rejected.some((t) => /unknown_template/.test(t ?? ''))).toBe(true);
    await click(/Build pack/);
    // The pack card shows the shared trust label and a short fingerprint; the full digest is kept in its title.
    await until(() => /sha256:[0-9a-f]{64}/.test(host.querySelector('code.digest')?.getAttribute('title') ?? ''));
    expect(host.querySelector('code.digest')?.getAttribute('title')).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(host.querySelector('code.digest')?.textContent).not.toMatch(/[0-9a-f]{64}/);
    // F25: the fingerprint identifies a version; it is never presented as authentication.
    const fpRow = host.querySelector('code.digest')?.closest('dd')?.textContent ?? '';
    expect(fpRow).toContain('It identifies this pack version; it doesn’t prove who wrote it.');
    // ('verified' does appear elsewhere on the page, about the pinned model id — not about the pack.)
    expect(host.querySelector('code.digest')?.closest('section')?.textContent).not.toMatch(/\b(verif\w*|authentic\w*|signed|signature|certif\w*|genuine)\b/i);
    expect(host.textContent).toContain('Unreviewed (candidate)');
    expect(host.textContent).not.toContain('imported-candidate');
    expect(host.querySelector('a[download]')?.getAttribute('href')).toBe('blob:test-pack');
    expect(host.textContent).toContain('Added material witnesses');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('M-4 regression: document radios are disabled while a cloud call is in flight', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const inner = fakeGenerator({ C1_interpretPublicPolicy: FAKE_C1 });
    const slow = { generate: async (...a: Parameters<typeof inner.generate>) => { await gate; return inner.generate(...a); } };
    const cloud = { state: 'ready', model: slow, modelId: 'gemini-3.5-flash-lite', projectId: 'p', appCheck: 'recaptcha-enterprise' } as unknown as CloudStatus;
    await act(async () => root.render(<App cloud={cloud} clock={() => Date.parse('2026-11-26T10:00:00Z')} />));
    await click(/interpret policy/);
    const radios = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.every((r) => r.disabled)).toBe(true);
    await act(async () => { release(); });
    await until(() => host.querySelectorAll('.badge-cloud').length > 0);
    expect([...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')].every((r) => !r.disabled)).toBe(true);
  });
});
