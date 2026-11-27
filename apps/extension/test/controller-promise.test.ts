/**
 * F03 promise tests in the panel controller. REAL: @sd/extract adapters (rules → compile),
 * extractPromises, the pure engine. FAKE: the capture port (synthetic fictional pages) and, in one
 * test, an engine testPromise that throws EngineInputError (to prove the section fails closed).
 * No model. Synthetic fictional data only.
 */
import { describe, expect, it, vi } from 'vitest';
import { CaptureResultSchema, type CaptureResult, type Intent, type Offer } from '@sd/domain';
import * as engine from '@sd/engine';
import { PanelController, MAX_PROMISES, type ControllerDeps } from '../src/panel/controller.js';
import { extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { intent as mkIntent, usd } from '../../../packages/engine/test/fixtures.js';

const failPromise = { on: false };
vi.mock('@sd/engine', async (importOriginal) => {
  const real = await importOriginal<typeof import('@sd/engine')>();
  return {
    ...real,
    testPromise: (input: Parameters<typeof real.testPromise>[0]) => {
      if (failPromise.on) throw new real.EngineInputError(['synthetic: promise input outside the engine']);
      return real.testPromise(input);
    },
  };
});

const NOW = '2026-11-26T12:00:00Z';
const REV1 = `sha256:${'1'.repeat(64)}`, REV2 = `sha256:${'2'.repeat(64)}`, REV3 = `sha256:${'3'.repeat(64)}`;
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice'; text: string };
const page = (anytime: string, effective = 'Cancellation takes effect at the time we receive your request.'): S[] => [
  { id: 'head', role: 'heading', text: 'Fictional Stream Box Basic' },
  { id: 'price', role: 'price', text: '7-day free trial, then $7.99/month' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'renew', role: 'terms', text: 'Your free 7-day trial ends on Thu 3 Dec 2026, 12:00 UTC. Unless you cancel before then, your Basic plan renews automatically: you will be charged $7.99 on Thu 3 Dec 2026, 12:00 UTC and every month after that (next: Sun 3 Jan 2027, 12:00 UTC).' },
  { id: 'proc', role: 'terms', text: 'Cancellation requests may take up to 72 hours to process.' },
  { id: 'eff', role: 'terms', text: effective },
  { id: 'anytime', role: 'terms', text: anytime },
  { id: 'access', role: 'terms', text: 'You keep access until the end of your trial or billing period.' },
  { id: 'charges', role: 'terms', text: 'There are no other charges. There is no minimum term. There is no cancellation fee.' },
  { id: 'tz', role: 'notice', text: 'All times and dates are in UTC.' },
];
const STREAM_B = page('You can cancel at any time.');
const STREAM_C = page('You can cancel at any time.', 'Cancellation takes effect when processing is complete.');
// WP3 F03: 'Cancel whenever you like.' is now a reviewed variant; this wording is not on the list.
const PARAPHRASE = page('Leave whenever it suits you.');

const cap = (snips: S[], revision = REV1): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: 'https://store.example.test/checkout', revision,
  capturedAt: NOW, language: 'en', title: 'Fictional checkout', controls: [],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});

const confirmed = (): Intent => mkIntent({ maxTotal: usd(0), horizonEnd: '2027-12-01T00:00:00Z', confirmedAt: NOW });

function deps(pages: (() => Promise<CaptureResult>)[], over: Partial<ControllerDeps> = {}) {
  let revCb: (r: string) => void = () => undefined;
  const queue = [...pages];
  const d: ControllerDeps = {
    capture: { capture: vi.fn(() => (queue.shift() ?? (async () => cap(STREAM_B)))()), onRevisionChanged: (cb) => { revCb = cb; return () => undefined; } },
    extract: extractPort, local: null, now: () => NOW, merchantKeyFor, ...over,
  };
  return { d, fireRevision: (r: string) => revCb(r) };
}
const ready = (c: PanelController) => {
  const s = c.state;
  if (s.phase !== 'ready') throw new Error(`phase ${s.phase}`);
  return s;
};
const statuses = (c: PanelController) => (ready(c).promiseTests ?? []).map((t) => t.cases.map((x) => x.status));

describe('PanelController: F03 promise tests', () => {
  it('stream-monthly-b-like: one promise, three cases, all hold; bound to the capture revision and its evidence', async () => {
    const { d } = deps([async () => cap(STREAM_B)]);
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    const s = ready(c);
    expect(statuses(c)).toEqual([['hold', 'hold', 'hold']]);
    const t = s.promiseTests![0]!;
    expect(t.computedAt).toBe(NOW);
    expect(t.offerRevision).toBe(s.offer.revision);
    const ev = s.evidence.find((e) => e.id === t.promiseRef.evidenceId);
    expect(ev?.revision).toBe(s.capture.revision);
    expect(t.promiseRef.quote).toBe('You can cancel at any time.');
  });

  it('stream-monthly-c-like (effective on completion, up to 72 h): hold, hold, fail', async () => {
    const { d } = deps([async () => cap(STREAM_C)]);
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    expect(statuses(c)).toEqual([['hold', 'hold', 'fail']]);
  });

  it('a paraphrase gives [] (nothing to test), not null', async () => {
    const { d } = deps([async () => cap(PARAPHRASE)]);
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    expect(ready(c).promiseTests).toEqual([]);
  });

  it(`keeps at most ${MAX_PROMISES} promises`, async () => {
    const many: S[] = [...STREAM_B, ...[1, 2, 3, 4].map((i): S => ({ id: `more${i}`, role: 'terms', text: `Cancel anytime from page ${i} of your account.` }))];
    const { d } = deps([async () => cap(many)]);
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    expect(ready(c).promiseTests?.length).toBe(MAX_PROMISES);
  });

  it('no intent → no promise tests; clearing the intent clears them', async () => {
    const { d } = deps([async () => cap(STREAM_B)]);
    const c = new PanelController(d); await c.check();
    expect(ready(c).promiseTests).toBeNull();
    c.setIntent(confirmed());
    expect(ready(c).promiseTests).toHaveLength(1);
    c.setIntent(null);
    expect(ready(c).promiseTests).toBeNull();
  });

  it('F19: a revision change (page went stale) clears the promise tests', async () => {
    const { d, fireRevision } = deps([async () => cap(STREAM_B)]);
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    expect(ready(c).promiseTests).toHaveLength(1);
    fireRevision(REV2);
    const s = c.state;
    expect(s.phase).toBe('stale');
    expect(s.phase === 'stale' && s.promiseTests).toBeNull();
    c.setIntent(confirmed()); // intent change on a stale page never recomputes them
    expect(c.state.phase === 'stale' && c.state.promiseTests).toBeNull();
  });

  it('F19: an out-of-order (older) check result is discarded; the shown tests are from the newer capture', async () => {
    let releaseOld: (v: CaptureResult) => void = () => undefined;
    const { d } = deps([
      () => new Promise<CaptureResult>((r) => { releaseOld = r; }),
      async () => cap(PARAPHRASE, REV3),
    ]);
    const c = new PanelController(d); c.setIntent(confirmed());
    const p1 = c.check();
    const p2 = c.check();
    await p2;
    releaseOld(cap(STREAM_B, REV2)); // the older check finishes last, with a page that has a promise
    await p1;
    const s = ready(c);
    expect(s.capture.revision).toBe(REV3);
    expect(s.promiseTests).toEqual([]);
  });

  it('engine failure on the offer (evaluate EngineInputError) → no promise section', async () => {
    const broken = {
      ...extractPort,
      compile: async (...a: Parameters<typeof extractPort.compile>) => {
        const r = await extractPort.compile(...a);
        return { ...r, offer: { ...r.offer, selectedOptionId: 'no_such_option' } as Offer };
      },
    };
    const { d } = deps([async () => cap(STREAM_B)], { extract: broken });
    const c = new PanelController(d); c.setIntent(confirmed()); await c.check();
    const s = ready(c);
    expect(s.plan).toBeNull();
    expect(s.promiseTests).toBeNull();
  });

  it('testPromise EngineInputError → no promise section (fail closed); the decision itself is kept', async () => {
    const { d } = deps([async () => cap(STREAM_B)]);
    const c = new PanelController(d); c.setIntent(confirmed());
    failPromise.on = true;
    try { await c.check(); } finally { failPromise.on = false; }
    const s = ready(c);
    expect(s.verify).not.toBeNull();
    expect(s.promiseTests).toBeNull();
    expect(() => engine.testPromise({} as never)).toThrow(); // the real engine also rejects garbage input
  });
});
