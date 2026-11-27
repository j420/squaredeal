// @vitest-environment jsdom
/**
 * F40: failed local-model states are SHOWN in the panel (an "On-device AI: …" note), never a silent
 * rules-only result, and the lane never shows the device label for them. F39: the privacy meter
 * describes the same failed run truthfully, with its duration.
 *
 * REAL: @sd/extract adapters, pure engine, PanelController, @sd/ui, metered local port, PrivacyLog.
 * FAKE (logic only, NOT real inference): the capture orchestrator, and a local model port that
 * returns exactly the outcome objects the guarded adapter returns for each failure — those adapter
 * mappings are themselves tested against the real firebase/ai browser build with the testkit fake
 * LanguageModel (packages/ai-local/test/*.browser-sdk.test.ts: timeout, invalid JSON, prompt throw).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CaptureResultSchema, type CaptureResult, type InferenceOutcome } from '@sd/domain';
import { EphemeralRecordStore } from '@sd/records';
import { PanelController } from '../src/panel/controller.js';
import { capturePort, extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { meteredLocalPort } from '../src/panel/metered-local.js';
import { App, PrivacyLog, type TabTargetApi } from '../src/panel/App.js';

const NOW = '2026-11-26T00:00:00Z';
const SNIPS = [
  { id: 'head', role: 'heading', text: 'Annual membership' },
  { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88 per year.' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'renew', role: 'terms', text: 'Your membership renews automatically each year. Cancel before your trial ends to avoid being charged.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
] as const;
const capture = (language: string): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision: `sha256:${'1'.repeat(64)}`,
  capturedAt: NOW, language, title: 'Fictional checkout', controls: [],
  snippets: SNIPS.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

const WAIT = { timeout: 15_000, interval: 20 };
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

async function checkWith(out: InferenceOutcome<unknown>, language = 'en', durations: number[] = [0, 0]) {
  const privacy = new PrivacyLog();
  const generate = vi.fn(async () => out);
  const clock = () => durations.shift() ?? 0;
  const controller = new PanelController({
    capture: capturePort({ captureActiveTab: async () => capture(language), onRevisionChanged: () => () => undefined }, async () => 7),
    extract: extractPort, local: meteredLocalPort({ generate }, privacy.push, clock), now: () => NOW, merchantKeyFor,
  });
  host = document.createElement('main');
  document.body.append(host);
  const r = createRoot(host);
  root = r;
  const target: TabTargetApi = { mode: 'side_panel', picked: null, listTabs: async () => [] };
  act(() => r.render(<StrictMode><App controller={controller} local={null} privacy={privacy} target={target} records={new EphemeralRecordStore('real')} clock={() => NOW} /></StrictMode>));
  await act(async () => { await controller.check(); });
  await vi.waitFor(async () => { await flush(); expect(controller.state.phase).toBe('ready'); }, WAIT);
  const el = host;
  return {
    generate,
    note: el.querySelector('[data-testid="model-note"]')?.textContent ?? null,
    lane: el.querySelector('.sd-provenance')?.textContent ?? '',
    all: el.textContent ?? '',
  };
}

describe('F40: failed local-model states are shown in the panel (fake port: NOT real inference)', () => {
  const CASES: { name: string; out: InferenceOutcome<unknown>; note: string; meter: RegExp }[] = [
    { name: 'timeout', out: { ok: false, reason: 'timeout', source: 'unknown', detail: 'Error' }, note: 'On-device AI: Not used: the model took too long. Results come from fixed rules only, or aren’t available.', meter: /^Stopped: the on-device model took too long, so there was no answer: \d+ bytes of page text given to the AI .* It took 30000 ms\.$/ },
    { name: 'SDK error (prompt threw)', out: { ok: false, reason: 'sdk_error', source: 'unknown', detail: 'AIError' }, note: 'On-device AI: Not used: the on-device model reported an error. Results come from fixed rules only, or aren’t available.', meter: /^Stopped: the on-device model reported an error, so there was no answer: .* It took 30000 ms\.$/ },
    { name: 'invalid JSON', out: { ok: false, reason: 'invalid_output', source: 'on_device', detail: 'json_parse' }, note: 'On-device AI: Not used: the model’s answer didn’t match the page text, so it was discarded. Results come from fixed rules only, or aren’t available.', meter: /^Ran on this device \(answer not usable\): .* It took 30000 ms\.$/ },
  ];
  for (const c of CASES) {
    it(`${c.name}: the note says why; the lane says Rules only; no device label; the meter describes it truthfully`, async () => {
      const r = await checkWith(c.out, 'en', [0, 30_000]);
      expect(r.generate).toHaveBeenCalledTimes(1);
      expect(r.note).toBe(c.note);
      expect(r.lane).toContain('Rules only');
      expect(r.all).not.toContain('Gemini Nano on this device');
      const runs = [...(host?.querySelectorAll('.sd-privacy__runs li') ?? [])].map((li) => li.textContent ?? '');
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatch(c.meter);
      expect(runs[0]).not.toMatch(/didn’t say where it came from/);
    });
  }

  it('an on-device answer whose every field the validator rejects is named, not silent', async () => {
    const r = await checkWith({ ok: true, value: { not: 'a proposal' }, source: 'on_device', durationMs: 5, promptId: 'N1', promptVersion: 'v' });
    expect(r.note).toBe('On-device AI: Not used: the model’s answer didn’t match the page text, so it was discarded. Results come from fixed rules only, or aren’t available.');
    expect(r.lane).toContain('Rules only');
    expect(r.all).not.toContain('Gemini Nano on this device');
  });

  it('a non-English page: the model is never asked, and the note says why', async () => {
    const r = await checkWith({ ok: true, value: {}, source: 'on_device', durationMs: 1, promptId: 'N1', promptVersion: 'v' }, 'fr');
    expect(r.generate).not.toHaveBeenCalled();
    expect(r.note).toMatch(/^On-device AI: Not used: this page isn’t marked as English/);
    expect(r.lane).toContain('Rules only');
  });
});
