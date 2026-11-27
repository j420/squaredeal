// @vitest-environment jsdom
/**
 * WP1 F01: pack-candidate rows next to the standard-check (baseline) row. REAL: shipped fixture pack,
 * shared importer, packToEngineHints, pure engine, PanelController, @sd/ui PackTests, App's
 * packTestsInput mapping. FAKE: capture/extract ports (synthetic offer). Synthetic data only.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { calendarDays, type CaptureResult, type Intent, type Offer } from '@sd/domain';
import { PackTests, baselineText, changedConditionText, durationText } from '../../../packages/ui/src/components/PackTests.js';
import { PanelController } from '../src/panel/controller.js';
import { packTestsInput } from '../src/panel/App.js';
import { loadBundledPack } from '../src/panel/bundled-pack.js';
import { intent as mkIntent, obs, offer, option, scope, usd } from '../../../packages/engine/test/fixtures.js';

const NOW = '2026-12-01T00:00:00Z';
const SHOP = 'shop.sd-fixture.test';
const PACK_TEXT = readFileSync('apps/extension/src/panel/packs/pk_sd-fixture-shop-brightline.json', 'utf8');
const cap = (): CaptureResult => ({
  type: 'sd.captureResult', requestId: 'req_abcdefgh', sanitizedUrl: `http://${SHOP}/checkout`, revision: `sha256:${'1'.repeat(64)}`,
  capturedAt: NOW, language: 'en', title: 'Checkout', snippets: [], controls: [],
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
const trialOffer = (): Offer => offer({
  scope: { ...scope, merchantKey: SHOP, observedAt: NOW },
  options: [option('annual', {
    dueNow: obs(usd(0), '$0.00 due today'),
    recurring: obs({ amount: usd(11988), period: { unit: 'calendar_year', n: 1 }, first: { kind: 'after_purchase', offset: calendarDays(7) } }, 'then $119.88 per year'),
  })],
  cancellation: {
    effectiveOn: obs<'request' | 'completion'>('completion', 'takes effect when processing is complete'),
    processing: obs({ maxSec: '259200', maxClosed: true }, 'processed within 72 hours'),
    cutoff: obs({ kind: 'after_purchase', offset: calendarDays(7) }, 'cancel before your trial ends'),
    inclusivity: obs<'before' | 'at_or_before'>('before', 'before your trial ends'),
    accessEnd: { kind: 'unknown', missing: 'access end', reason: 'not evidenced' },
  },
});
const ACCESS: Intent = mkIntent({ maxTotal: usd(0), horizonEnd: '2027-12-01T00:00:00Z', accessUntil: '2026-12-07T00:00:00Z', confirmedAt: NOW });
const STRICT: Intent = mkIntent({ maxTotal: usd(0), horizonEnd: '2027-12-01T00:00:00Z', confirmedAt: NOW });

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

async function rowsFor(i: Intent): Promise<HTMLElement> {
  const c = new PanelController({
    capture: { capture: vi.fn(async () => cap()), onRevisionChanged: () => () => undefined },
    extract: { rules: vi.fn(() => null), validate: vi.fn(() => ({ proposal: null, rejected: [] })), merge: vi.fn((a) => a as never), compile: vi.fn(async () => ({ offer: trialOffer(), evidence: [], unsupported: [] })), modelPayload: vi.fn(() => []) },
    local: null, now: () => NOW, merchantKeyFor: () => SHOP, pack: await loadBundledPack(NOW, PACK_TEXT),
  });
  c.setIntent(i);
  await c.check();
  if (c.state.phase !== 'ready') throw new Error(c.state.phase);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const input = packTestsInput(c.state.packTests);
  act(() => root!.render(<PackTests input={input} />));
  return host;
}
const t = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('F01 pack rows next to the baseline', () => {
  it('baseline row first, then candidates ranked (new conflict → covered → none → n/a), each with changed condition, consequence, quotes, assumption', async () => {
    const el = await rowsFor(ACCESS);
    const sec = el.querySelector('.sd-pack-tests')!;
    const baseline = sec.querySelector('[data-testid=pack-baseline]')!;
    expect(t(baseline)).toMatch(/^Standard check \(from this page\): conflicts with .+ \(\d+ failed requirements? found across the modeled cases and the cancellation times tried; each requirement is counted once per case, so this is not the number of cases checked\)\. The pack’s tests below are ranked against it\.$/);
    // Baseline row precedes the candidate list in document order.
    expect(baseline.compareDocumentPosition(sec.querySelector('li.sd-pack-test')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const rows = [...sec.querySelectorAll('li.sd-pack-test')];
    expect(rows).toHaveLength(3);
    const ranks = rows.map((r) => Number(r.getAttribute('data-rank')));
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    // The access hypothesis adds a new conditional conflict here: ranked first.
    const first = rows[0]!;
    expect(ranks[0]).toBe(0);
    expect(t(first)).toContain('The standard check did not find this one.');
    expect(t(first)).toContain('conditional: only under some readings');
    expect(t(first.querySelector('.sd-pack-test__changed'))).toBe('Changed condition: cancel 2 days before the trial ends; reading: access ends when you ask to cancel.');
    expect(t(first.querySelector('.sd-pack-test__assumption'))).toBe('The pack’s assumption (not checked against this page): Request two days before the trial ends, reading the access clause as ending access when the request is made.');
    expect([...first.querySelectorAll('.sd-pack-test__quote')].map(t)).toEqual([
      'Members keep access until the end of the current trial or billing period.',
      'Brightline offers a 7-day free trial for new members.',
    ]);
    expect(t(first)).toContain('From the pack’s own source text, not from this page (its wording may name a different merchant):');
    // The 72 h probe row names its processing condition.
    const probe = rows.find((r) => /processing takes the full 3 days/.test(t(r)))!;
    expect(t(probe.querySelector('.sd-pack-test__changed'))).toBe('Changed condition: cancel 1 day before the trial ends; processing takes the full 3 days.');
    expect(t(sec)).toContain('No result from this pack is definite.');
    expect(t(sec)).not.toContain('in every reading of this test');
  });

  it('a different intent changes the rows: without an access date the access test is not applicable and ranked last', async () => {
    const el = await rowsFor(STRICT);
    const rows = [...el.querySelectorAll('li.sd-pack-test')];
    const last = rows[rows.length - 1]!;
    expect(last.getAttribute('data-rank')).toBe('3');
    expect(t(last)).toContain('Not applicable: you did not say you need access until a date.');
    expect(t(last.querySelector('.sd-pack-test__changed'))).toBe('Changed condition: cancel right at purchase; you need access for 7 days.');
    expect(t(el)).toContain('New conflicts the standard check did not already find: 0.');
  });

  it('durations are exact (no rounding) and offsets read in words', () => {
    expect(durationText('259200')).toBe('3 days');
    expect(durationText('-3600')).toBe('1 hour');
    expect(durationText('5400')).toBe('90 minutes');
    expect(durationText('61')).toBe('61 seconds');
    expect(changedConditionText('cancel_timing', { requestAnchor: 'next_charge', requestOffsetSec: '7200', processingSec: null, hypothesis: { field: 'inclusivity', value: 'at_or_before' } }))
      .toBe('cancel 2 hours after the next charge; reading: the deadline itself still counts');
    expect(changedConditionText('cancel_timing', { requestAnchor: 'trial_end', requestOffsetSec: '0', processingSec: null, hypothesis: null })).toBe('cancel when the trial ends');
  });
});

describe('standard-check line follows the main card (judge walkthrough)', () => {
  it('an undetermined main result is never described as "no conflict"', () => {
    const none = baselineText([], 'UNRESOLVED');
    expect(none).toContain('undetermined, the same as the result above (Depends)');
    expect(none).toContain('no conflict or match is claimed');
    expect(none).not.toMatch(/^no conflict/);
    expect(baselineText(['cancel_timing|budget'], 'UNRESOLVED')).toMatch(/^undetermined, .*may conflict with /);
  });
  it('matches, conflicts and other states use the main card word', () => {
    expect(baselineText([], 'SUPPORTED_IN_MODEL')).toBe('no conflict found by the timing and access checks');
    expect(baselineText(['cancel_timing|budget'], 'VIOLATION_FOUND')).toMatch(/^conflicts with /);
    expect(baselineText([], 'VIOLATION_FOUND')).toContain('the result above (Conflicts) still applies');
    expect(baselineText(['cancel_timing|budget'], 'SUPPORTED_IN_MODEL')).toMatch(/^may conflict with .*\(Matches\)$/);
  });
  it('the rendered line uses mainState when the host passes it', async () => {
    const el = await rowsFor(ACCESS);
    const input = packTestsInput(null);
    expect(input).toBeNull();
    act(() => root!.render(<PackTests input={{ packId: 'pk_x', version: '1.0.0', trust: 'imported-candidate', candidates: [], material: { count: 0, pairs: [] }, baseline: { witnessCount: 0, pairs: [] } }} mainState="UNRESOLVED" />));
    const b = t(el.querySelector('[data-testid=pack-baseline]'));
    expect(b).toContain('Standard check (from this page): undetermined, the same as the result above (Depends)');
    expect(b).toContain('(0 failed requirements found across the modeled cases');
    expect(b).not.toContain('no conflict found');
  });
});
