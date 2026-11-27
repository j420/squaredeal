/**
 * jsdom render of the studio with the labelled FAKE generator (test-only, not real inference):
 * F21 the irrelevant FAQ shows 'not relevant' and offers no pack export; F22 the run log link is
 * offered after a run and labels a fake adapter as such.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from '../src/App.js';
import type { CloudStatus } from '../src/firebase.js';
import { FAKE_C1, FAKE_C1_FAQ, FAKE_C2, FAKE_C2_FAQ, fakeGenerator } from './fake-generator.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement; let root: Root;
const fetchSpy = vi.fn();
const blobs: Blob[] = [];
beforeEach(() => {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  vi.stubGlobal('fetch', fetchSpy);
  blobs.length = 0;
  URL.createObjectURL = vi.fn((b: Blob) => { blobs.push(b); return `blob:test-${blobs.length}`; });
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); fetchSpy.mockReset(); });
const click = async (label: RegExp) => {
  const b = [...host.querySelectorAll('button')].find((x) => label.test(x.textContent ?? ''));
  if (!b) throw new Error(`no button ${String(label)}`);
  await act(async () => { b.click(); });
};
const until = async (pred: () => boolean) => {
  for (let i = 0; i < 100 && !pred(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(pred()).toBe(true);
};
const ready = (gen: unknown): CloudStatus => ({ state: 'ready', model: gen, modelId: 'gemini-3.5-flash-lite', projectId: 'p', appCheck: 'recaptcha-enterprise' }) as unknown as CloudStatus;

describe('studio page: F21 irrelevant FAQ, F22 run log', () => {
  it('irrelevant FAQ: every item rejected, "Not relevant" shown, no pack export link', async () => {
    const gen = fakeGenerator({ C1_interpretPublicPolicy: FAKE_C1_FAQ, C2_generateTestCandidates: FAKE_C2_FAQ });
    await act(async () => root.render(<App cloud={ready(gen)} clock={() => Date.parse('2026-11-26T10:00:00Z')} />));
    const faq = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.value === 'fictional-parcel-shipping-faq-v1');
    expect(faq).toBeDefined();
    await act(async () => { faq!.click(); });
    await click(/interpret policy/);
    await until(() => host.querySelectorAll('.card.rejected').length >= 4);
    await click(/generate tests/);
    await until(() => host.querySelectorAll('.card.rejected').length >= 5);
    expect(host.querySelectorAll('.card.ok')).toHaveLength(0);
    await click(/Build pack/);
    await until(() => /Not relevant/.test(host.textContent ?? ''));
    expect(host.textContent).toContain('no_relevant_terms');
    expect(host.querySelector('a[download$=".candidate.json"]')).toBeNull();
    expect(host.textContent).not.toContain('Export pack JSON');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('review: made-up quotes on the relevant FIT document show the neutral validator message, never "Not relevant"; no export', async () => {
    const gen = fakeGenerator({
      C1_interpretPublicPolicy: { clauseFacts: [{ key: 'renewal.automatic', value: true, quote: 'The membership renews automatically every single month forever.' }], ambiguities: [] },
      C2_generateTestCandidates: { scenarioCandidates: [] },
    });
    await act(async () => root.render(<App cloud={ready(gen)} clock={() => Date.parse('2026-11-26T10:00:00Z')} />));
    await click(/interpret policy/);
    await until(() => host.querySelectorAll('.card.rejected').length >= 1);
    await click(/generate tests/);
    await click(/Build pack/);
    await until(() => /no_validated_terms/.test(host.textContent ?? ''));
    expect(host.textContent).toContain('No proposed term passed the validator; no pack built, nothing exported');
    expect(host.textContent).not.toContain('Not relevant');
    expect(host.querySelector('a[download$=".candidate.json"]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  for (const [name, c1Reply] of [
    ['(a) C1 returns no facts', { clauseFacts: [], ambiguities: [] }],
    ['(b) C1 cites real sentences under the wrong keys', { clauseFacts: [{ key: 'scope.region', value: 'US', quote: 'A cancellation takes effect when processing is complete.' }], ambiguities: [] }],
  ] as const) {
    it(`blocking review ${name} on the relevant FIT document: never "Not relevant"; neutral validator message; no export`, async () => {
      const gen = fakeGenerator({ C1_interpretPublicPolicy: c1Reply, C2_generateTestCandidates: { scenarioCandidates: [] } });
      await act(async () => root.render(<App cloud={ready(gen)} clock={() => Date.parse('2026-11-26T10:00:00Z')} />));
      await click(/interpret policy/);
      await until(() => /prompt c1-/.test(host.textContent ?? ''));
      await click(/generate tests/);
      await click(/Build pack/);
      await until(() => /no_validated_terms/.test(host.textContent ?? ''));
      expect(host.textContent).not.toContain('Not relevant');
      expect(host.textContent).not.toContain('no_relevant_terms');
      expect(host.querySelector('a[download$=".candidate.json"]')).toBeNull();
    });
  }

  it('run log: offered after a run, labelled fake for a non-PublicCloudModel adapter, content is the fake-adapter log', async () => {
    const gen = fakeGenerator({ C1_interpretPublicPolicy: FAKE_C1, C2_generateTestCandidates: FAKE_C2 });
    await act(async () => root.render(<App cloud={ready(gen)} clock={() => Date.parse('2026-11-26T10:00:00Z')} />));
    expect(host.querySelector('a[download^="fake-adapter-runlog-"]')).toBeNull(); // nothing before a run
    await click(/interpret policy/);
    await click(/generate tests/);
    await until(() => host.querySelector('a[download^="fake-adapter-runlog-"]') !== null);
    const a = host.querySelector('a[download^="fake-adapter-runlog-"]')!;
    expect(a.textContent).toBe('Download run log (synthetic only)');
    expect(host.querySelector('[aria-label="Run log"]')?.textContent).toContain('fake adapter, not real inference.');
    const text = await blobs[blobs.length - 1]!.text();
    const log = JSON.parse(text) as { report: Record<string, unknown>; c2: unknown };
    expect(log.report).toMatchObject({ harness: 'ci-fake-adapter', inferenceSource: 'fake_adapter' });
    expect(log.c2).toEqual(FAKE_C2);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
