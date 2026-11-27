/**
 * F40 (studio lane): a cloud reply with MISSING inferenceSource metadata is shown as a failure —
 * "No usable cloud output: source_mismatch" — with no "source in_cloud" label and no proposed
 * items. The REAL PublicCloudModel is used; only the SDK model's generateContent is replaced with a
 * canned reply (test-only, NOT a real cloud call — G0c is NOT RUN). Zero fetches.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { deleteApp, getApps, initializeApp } from 'firebase/app';
import { FAKE_C1 } from './fake-generator.js';

const mocked = vi.hoisted(() => ({ source: undefined as unknown, reply: '' }));
vi.mock('firebase/ai', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/ai')>();
  return {
    ...real,
    getGenerativeModel: (...args: Parameters<typeof real.getGenerativeModel>) => {
      const m = real.getGenerativeModel(...args);
      Object.defineProperty(m, 'generateContent', { value: async () => ({ response: { inferenceSource: mocked.source, text: () => mocked.reply } }) });
      return m;
    },
  };
});
const { PublicCloudModel } = await import('@sd/ai-cloud');
const { App } = await import('../src/App.js');
type CloudStatus = import('../src/firebase.js').CloudStatus;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement; let root: Root;
const fetchSpy = vi.fn();
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); vi.stubGlobal('fetch', fetchSpy); mocked.reply = JSON.stringify(FAKE_C1); });
afterEach(async () => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); fetchSpy.mockReset(); await Promise.all(getApps().map((a) => deleteApp(a))); });

async function runC1(source: unknown): Promise<string> {
  mocked.source = source;
  const model = new PublicCloudModel({ app: initializeApp({ apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' }, `st${getApps().length}`), model: 'gemini-3.5-flash-lite' });
  const cloud = { state: 'ready', model, modelId: 'gemini-3.5-flash-lite', projectId: 'p', appCheck: 'recaptcha-enterprise' } as unknown as CloudStatus;
  await act(async () => root.render(<App cloud={cloud} clock={() => Date.parse('2026-11-26T10:00:00Z')} />));
  const b = [...host.querySelectorAll('button')].find((x) => /interpret policy/.test(x.textContent ?? ''));
  if (!b) throw new Error('no C1 button');
  await act(async () => { b.click(); });
  for (let i = 0; i < 100 && !/No usable cloud output|source <|✓ accepted/.test(host.innerHTML); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  return host.textContent ?? '';
}

describe('studio: source label only from SDK metadata (mocked SDK reply, NOT real inference)', () => {
  it('missing inferenceSource → shown as source_mismatch failure; no in_cloud label; nothing proposed', async () => {
    const t = await runC1(undefined);
    expect(t).toContain('No usable cloud output: source_mismatch (expected_in_cloud). Nothing is shown in its place.');
    expect(t).not.toMatch(/source in_cloud/);
    expect(host.querySelectorAll('.card.ok')).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("control: inferenceSource 'in_cloud' → the source is shown as the SDK reported it", async () => {
    const t = await runC1('in_cloud');
    expect(t).toMatch(/source in_cloud/);
    expect(t).not.toContain('No usable cloud output');
  });
});
