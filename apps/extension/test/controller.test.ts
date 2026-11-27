/**
 * Controller tests with REAL engine, fake capture/extract ports and a fake local model.
 * Fake model = logic test only (never real inference).
 */
import { describe, expect, it, vi } from 'vitest';
import type { CaptureResult, InferenceOutcome, Intent, Offer, OfferProposal } from '@sd/domain';
import { PanelController, type ControllerDeps, type ExtractPort } from '../src/panel/controller.js';
import { offer, option, obs, usd, intent as mkIntent } from '../../../packages/engine/test/fixtures.js';

const cap = (revision: string): CaptureResult => ({
  type: 'sd.captureResult', requestId: 'req_abcdefgh', sanitizedUrl: 'https://store.example/checkout', revision,
  capturedAt: '2026-12-01T00:00:00Z', language: 'en', title: 'Checkout', snippets: [], controls: [],
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
const REV1 = 'sha256:' + '1'.repeat(64), REV2 = 'sha256:' + '2'.repeat(64);
const emptyProposal = { options: [], cancellation: {}, addOns: [] } as unknown as OfferProposal;
const theOffer: Offer = offer({ options: [option('one_time', { dueNow: obs(usd(2699)) })] });

function deps(over: Partial<ControllerDeps> = {}, localResult?: () => Promise<InferenceOutcome<unknown>>) {
  let revCb: (r: string) => void = () => undefined;
  const captures: string[] = [REV1];
  const extract: ExtractPort = {
    rules: vi.fn(() => emptyProposal),
    validate: vi.fn((p) => ({ proposal: p as OfferProposal, rejected: [] })),
    merge: vi.fn((a) => a),
    compile: vi.fn(async () => ({ offer: theOffer, evidence: [], unsupported: [] })),
    modelPayload: vi.fn(() => [{ evidenceId: 'ev_1', text: 'synthetic' }]),
  };
  const local = localResult ? { generate: vi.fn(localResult) } : null;
  const d: ControllerDeps = {
    capture: { capture: vi.fn(async () => cap(captures.shift() ?? REV1)), onRevisionChanged: (cb) => { revCb = cb; return () => undefined; } },
    extract, local, now: () => '2026-12-01T00:00:00Z', merchantKeyFor: () => 'fictional-store', ...over,
  };
  return { d, extract, local, fireRevision: (r: string) => revCb(r), captures };
}
const confirmed = (): Intent => mkIntent({ maxTotal: usd(3000) });

describe('PanelController', () => {
  it('rules-only when no local model; source labelled rules', async () => {
    const { d } = deps();
    const c = new PanelController(d); c.setIntent(confirmed());
    await c.check();
    const s = c.state; expect(s.phase).toBe('ready');
    if (s.phase !== 'ready') return;
    expect(s.extraction).toMatchObject({ source: 'rules', modelOutcome: 'not_attempted' });
    expect(s.verify?.state).toBeDefined();
  });

  it('accepted on-device proposal is validated and labelled on_device', async () => {
    const { d, extract } = deps({}, async () => ({ ok: true, value: emptyProposal, source: 'on_device', durationMs: 5, promptId: 'N1', promptVersion: 'n1-1' }));
    const c = new PanelController(d); await c.check();
    const s = c.state; if (s.phase !== 'ready') throw new Error(s.phase);
    expect(s.extraction).toMatchObject({ source: 'on_device', modelOutcome: 'accepted' });
    expect(extract.validate).toHaveBeenCalledTimes(2); // rules AND model output both validated
  });

  it('model failure or non-local source falls back to rules with the reason recorded', async () => {
    for (const out of [
      { ok: false, reason: 'capability_missing', source: 'unavailable', detail: 'x' },
      { ok: false, reason: 'source_mismatch', source: 'in_cloud', detail: 'x' },
    ] as InferenceOutcome<unknown>[]) {
      const { d } = deps({}, async () => out);
      const c = new PanelController(d); await c.check();
      const s = c.state; if (s.phase !== 'ready') throw new Error(s.phase);
      expect(s.extraction.source).toBe('rules');
      expect(s.extraction.modelOutcome).toBe('failed');
    }
  });

  it('no intent → no engine decision; unconfirmed intent rejected', async () => {
    const { d } = deps();
    const c = new PanelController(d); await c.check();
    const s = c.state; if (s.phase !== 'ready') throw new Error(s.phase);
    expect(s.verify).toBeNull();
    expect(() => c.setIntent({ ...confirmed(), explicitlyConfirmed: false as unknown as true })).toThrow();
  });

  it('intent change re-runs only the engine (no model call) — F02/F11', async () => {
    const { d, local } = deps({}, async () => ({ ok: true, value: emptyProposal, source: 'on_device', durationMs: 1, promptId: 'N1', promptVersion: 'v' }));
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    const before = (c.state as { verify: { state: string } }).verify.state;
    c.setIntent(mkIntent({ maxTotal: usd(2000) }));
    const after = (c.state as { verify: { state: string } }).verify.state;
    expect(local!.generate).toHaveBeenCalledTimes(1);
    expect(before).not.toBe(after); // $26.99 fits $30 but not $20
  });

  it('F19: revision change marks the result STALE (engine state STALE)', async () => {
    const { d, fireRevision } = deps();
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    fireRevision(REV2);
    const s = c.state; expect(s.phase).toBe('stale');
    if (s.phase === 'stale') { expect(s.verify?.state).toBe('STALE'); expect(s.plan).toBeNull(); }
  });

  it('F19 (WP8b): markUnobserved keeps a finished result (phase, verdict, hunt) but flags it no longer observed; a fresh check resets it', async () => {
    const { d } = deps();
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    const before = c.state; if (before.phase !== 'ready') throw new Error(before.phase);
    expect(before.unobserved).toBe(false);
    c.markUnobserved();
    const s = c.state; if (s.phase !== 'ready') throw new Error(s.phase);
    expect(s.unobserved).toBe(true);
    expect(s.verify).toEqual(before.verify); // nothing about the verdict changes; only the flag
    expect(s.hunt).toBe(before.hunt); // F08: the Evidence Hunter is unaffected
    expect(c.currentRevision).toBe(REV1);
    c.setIntent(mkIntent({ maxTotal: usd(2000) })); // an intent change never makes it observed again
    expect((c.state as { unobserved?: boolean }).unobserved).toBe(true);
    await c.check();
    const after = c.state; if (after.phase !== 'ready') throw new Error(after.phase);
    expect(after.unobserved).toBe(false);
  });

  it('F19 (WP8b): markUnobserved is a no-op with no result, and keeps a STALE result STALE', async () => {
    const { d, fireRevision } = deps();
    const c = new PanelController(d);
    c.markUnobserved();
    expect(c.state).toEqual({ phase: 'idle' });
    c.setIntent(confirmed()); await c.check();
    fireRevision(REV2);
    c.markUnobserved();
    const s = c.state; expect(s.phase).toBe('stale');
    if (s.phase === 'stale') { expect(s.unobserved).toBe(true); expect(s.verify?.state).toBe('STALE'); }
  });

  it('F19: revision change during an in-flight model call discards the late result', async () => {
    let release: (v: InferenceOutcome<unknown>) => void = () => undefined;
    const { d, fireRevision } = deps({}, () => new Promise((r) => { release = r; }));
    const c = new PanelController(d); c.setIntent(confirmed());
    const p = c.check();
    await vi.waitFor(() => expect(c.state.phase).toBe('extracting'));
    fireRevision(REV2);
    release({ ok: true, value: emptyProposal, source: 'on_device', durationMs: 1, promptId: 'N1', promptVersion: 'v' });
    await p;
    expect(c.state.phase).toBe('interrupted'); // late result discarded; user must re-check
  });

  it('a newer check supersedes an older in-flight check (out-of-order safe)', async () => {
    const releases: ((v: InferenceOutcome<unknown>) => void)[] = [];
    const { d, captures } = deps({}, () => new Promise((r) => { releases.push(r); }));
    captures.push(REV2);
    const c = new PanelController(d); c.setIntent(confirmed());
    const p1 = c.check(); await vi.waitFor(() => expect(releases.length).toBe(1));
    const p2 = c.check(); await vi.waitFor(() => expect(releases.length).toBe(2));
    releases[1]!({ ok: true, value: emptyProposal, source: 'on_device', durationMs: 1, promptId: 'N1', promptVersion: 'v' });
    await p2;
    releases[0]!({ ok: false, reason: 'timeout', source: 'unknown', detail: 'late' });
    await p1;
    const s = c.state; if (s.phase !== 'ready') throw new Error(s.phase);
    expect(s.capture.revision).toBe(REV2);
    expect(s.extraction.source).toBe('on_device');
  });

  it('FutureLab setCancelAt re-runs the engine with the plan cancellation (no model)', async () => {
    const { d, local } = deps({}, async () => ({ ok: true, value: emptyProposal, source: 'on_device', durationMs: 1, promptId: 'N1', promptVersion: 'v' }));
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    c.setCancelAt('2026-12-02T00:00:00Z');
    const s = c.state; if (s.phase !== 'ready') throw new Error(s.phase);
    expect(s.cancelAt).toBe('2026-12-02T00:00:00Z');
    expect(s.verify?.worlds[0]?.plan.cancelRequestAt).toBe('2026-12-02T00:00:00Z');
    expect(local!.generate).toHaveBeenCalledTimes(1);
  });

  it('FutureLab: a request at the shown purchase moment stays valid after the clock moves on (no UNAVAILABLE)', async () => {
    // Regression (evidence-hunter scenario C flake): every recompute models a purchase made NOW.
    // Unticking "Don't cancel" emits the purchase moment the lab was showing; once the clock has
    // passed it, that request was handed to the engine as "before purchase" → EngineInputError →
    // the whole check turned UNAVAILABLE and the lab vanished.
    let clock = '2026-12-01T00:00:00Z';
    const { d } = deps({ now: () => clock });
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    const s0 = c.state; if (s0.phase !== 'ready') throw new Error(s0.phase);
    const shownPurchase = s0.verify?.worlds[0]?.plan.purchaseAt;
    expect(shownPurchase).toBe('2026-12-01T00:00:00Z');
    clock = '2026-12-01T00:00:01Z';
    c.setCancelAt(shownPurchase!);
    const s1 = c.state; if (s1.phase !== 'ready') throw new Error(s1.phase);
    expect(s1.verify?.state).not.toBe('UNAVAILABLE');
    expect(s1.verify?.worlds[0]?.plan).toMatchObject({ purchaseAt: '2026-12-01T00:00:01Z', cancelRequestAt: '2026-12-01T00:00:01Z' });
    expect(s1.cancelAt).toBe('2026-12-01T00:00:01Z'); // the lab shows the request actually modeled
    // Any later recompute (here a clarification answer) keeps it valid as time moves on.
    clock = '2026-12-01T00:00:07Z';
    expect(await c.answer('option:one_time.quantity', 1, '1 box')).toBe(true);
    const s2 = c.state; if (s2.phase !== 'ready') throw new Error(s2.phase);
    expect(s2.verify?.state).not.toBe('UNAVAILABLE');
    expect(s2.verify?.worlds[0]?.plan.cancelRequestAt).toBe('2026-12-01T00:00:07Z');
    // A request still in the future is modeled exactly as chosen (no rounding to the clock).
    c.setCancelAt('2026-12-02T00:00:00Z');
    const s3 = c.state; if (s3.phase !== 'ready') throw new Error(s3.phase);
    expect(s3.verify?.worlds[0]?.plan.cancelRequestAt).toBe('2026-12-02T00:00:00Z');
    expect(s3.cancelAt).toBe('2026-12-02T00:00:00Z');
  });

  it('answers are recorded as user_report evidence, never merchant evidence', async () => {
    const { d } = deps();
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    const ok = await c.answer('option:one_time.quantity', 1, '1 box');
    expect(ok).toBe(true);
    const s = c.state; if (s.phase !== 'ready') throw new Error(s.phase);
    const ev = s.evidence.at(-1)!;
    expect(ev.sourceKind).toBe('user_report');
    expect(ev.captureMethod).toBe('user_report');
    expect(ev.normalizedText).toBe('You said: 1 box');
    expect(await c.answer('no.such.field', 1, 'x')).toBe(false);
  });
});

