/**
 * WP1 (integrator item): the controller fails closed when the engine refuses the input — in
 * particular once the confirmed checking period has ended by the controller clock. REAL: pure
 * engine. FAKE: capture/extract ports (synthetic offer). Synthetic data only.
 */
import { describe, expect, it, vi } from 'vitest';
import { calendarDays, type CaptureResult, type Offer } from '@sd/domain';
import { evaluate } from '@sd/engine';
import { PanelController } from '../src/panel/controller.js';
import { intent as mkIntent, obs, offer, option, scope, usd } from '../../../packages/engine/test/fixtures.js';

const T0 = '2026-12-01T00:00:00Z';
const cap = (rev: string): CaptureResult => ({
  type: 'sd.captureResult', requestId: 'req_abcdefgh', sanitizedUrl: 'http://shop.sd-fixture.test/checkout', revision: rev,
  capturedAt: T0, language: 'en', title: 'Checkout', snippets: [], controls: [],
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
const o = (): Offer => offer({
  scope: { ...scope, merchantKey: 'shop.sd-fixture.test', observedAt: T0 },
  options: [option('annual', {
    dueNow: obs(usd(0), '$0.00 due today'),
    recurring: obs({ amount: usd(11988), period: { unit: 'calendar_year', n: 1 }, first: { kind: 'after_purchase', offset: calendarDays(7) } }, 'then $119.88 per year'),
  })],
});

function make() {
  let now = T0;
  let onRev: ((r: string) => void) | null = null;
  const c = new PanelController({
    capture: { capture: vi.fn(async () => cap(`sha256:${'1'.repeat(64)}`)), onRevisionChanged: (cb) => { onRev = cb; return () => undefined; } },
    extract: { rules: vi.fn(() => null), validate: vi.fn(() => ({ proposal: null, rejected: [] })), merge: vi.fn((a) => a as never), compile: vi.fn(async () => ({ offer: o(), evidence: [], unsupported: [] })), modelPayload: vi.fn(() => []) },
    local: null, now: () => now, merchantKeyFor: () => 'shop.sd-fixture.test',
  });
  return { c, setNow: (t: string) => { now = t; }, revise: (r: string) => onRev?.(r) };
}
const INTENT = mkIntent({ maxTotal: usd(0), horizonEnd: '2026-12-20T00:00:00Z', confirmedAt: T0 });

describe('controller: engine refuses → explicit unavailable, nothing computed', () => {
  it('the engine itself refuses UNAVAILABLE once the horizon has passed (why the controller needs its own state)', () => {
    expect(() => evaluate({ offer: o(), intent: INTENT, now: '2026-12-21T00:00:00Z', unavailable: true })).toThrow();
  });

  it('horizon passed → unavailable horizon_ended; no verify, total, plan, pack or promise tests; recovers with a later horizon', async () => {
    const { c, setNow } = make();
    c.setIntent(INTENT);
    await c.check();
    expect(c.state.phase === 'ready' && c.state.unavailable).toBeNull();
    expect(c.state.phase === 'ready' && c.state.total).not.toBeNull();
    setNow('2026-12-20T00:00:00Z'); // horizonEnd is exclusive: at the instant itself nothing is left to check
    await c.check();
    const s = c.state;
    if (s.phase !== 'ready') throw new Error(s.phase);
    expect(s.unavailable).toEqual({ reason: 'horizon_ended' });
    expect([s.verify, s.total, s.plan, s.packTests, s.promiseTests]).toEqual([null, null, null, null, null]);
    c.setIntent(mkIntent({ maxTotal: usd(0), horizonEnd: '2027-12-20T00:00:00Z', confirmedAt: '2026-12-20T00:00:00Z' }));
    const r = c.state;
    expect(r.phase === 'ready' && r.unavailable).toBeNull();
    expect(r.phase === 'ready' && r.verify).not.toBeNull();
  });

  it('a page change after the horizon passed goes STALE without throwing (stale decision fails closed to null)', async () => {
    const { c, setNow, revise } = make();
    c.setIntent(INTENT);
    await c.check();
    setNow('2026-12-25T00:00:00Z');
    expect(() => revise(`sha256:${'2'.repeat(64)}`)).not.toThrow();
    const s = c.state;
    expect(s.phase).toBe('stale');
    if (s.phase !== 'stale') throw new Error(s.phase);
    expect(s.verify).toBeNull();
    expect(s.unavailable).toBeNull();
  });
});
