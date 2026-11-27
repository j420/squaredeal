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
import { buildPack, packToEngineHints, validateCloudClauseFacts, validateScenarioCandidates } from '../../../packages/extract/src/pack/index.js';
import { FITNESS, NOW as FX_NOW, cancelTiming, engine as fxEngine, fitnessOffer, goodC1, intent as fxIntent, scope as fxScope } from '../../../packages/extract/test/pack-fixtures.js';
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
    expect(t(baseline)).toMatch(/^Standard check \(from this page\): conflicts with .+ \(\d+ failed requirements? found; each is counted once per modeled case \(one cancellation time under one reading of the terms\), across all the cancellation times the standard check tried\)\. The pack’s tests below are ranked against it\.$/);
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

describe('standard-check line: worded from the standard check\'s own state (review of 7fd495e)', () => {
  it('main Depends while the standard check found a definite conflict: stays "conflicts with", says the two differ and why', () => {
    const b = baselineText(['cancel_timing|max_total', 'cancel_timing|recurrence'], 'VIOLATION_FOUND', 'UNRESOLVED');
    expect(b).toMatch(/^conflicts with your budget, your renewal preference\. This differs from the result above \(Depends\), which checks only the cancellation time you chose/);
    expect(b).not.toContain('undetermined');
    expect(b).not.toContain('same as the result above');
  });
  it('main Matches with non-empty pairs: not "no conflict"; the conflicting times are named; the difference is stated', () => {
    const same = baselineText(['cancel_timing|max_total'], 'SUPPORTED_IN_MODEL', 'SUPPORTED_IN_MODEL');
    expect(same).toBe('Matches for the plan it checks, but conflicts with your budget at some of the other cancellation times it tried. It is the same as the result above (Matches)');
    const diff = baselineText(['cancel_timing|max_total'], 'VIOLATION_FOUND', 'SUPPORTED_IN_MODEL');
    expect(diff).toMatch(/^conflicts with your budget\. This differs from the result above \(Matches\)/);
  });
  it('"the same as the result above" only when the states are equal; Depends is never "no conflict"', () => {
    const none = baselineText([], 'UNRESOLVED', 'UNRESOLVED');
    expect(none).toBe('undetermined (Depends): it depends on something the page doesn’t say, so no conflict or match is claimed. It is the same as the result above (Depends)');
    expect(baselineText([], 'UNRESOLVED', 'VIOLATION_FOUND')).toMatch(/^undetermined \(Depends\).*This differs from the result above \(Conflicts\)/);
    expect(baselineText([], 'SUPPORTED_IN_MODEL', 'SUPPORTED_IN_MODEL')).toBe('no conflict found by the timing and access checks. It is the same as the result above (Matches)');
    expect(baselineText([], 'VIOLATION_FOUND', 'VIOLATION_FOUND')).toBe('Conflicts (the timing and access checks found no conflict of their own). It is the same as the result above (Conflicts)');
    // A reviewed pack's facts are named as a possible source of the difference.
    expect(baselineText(['cancel_timing|max_total'], 'VIOLATION_FOUND', 'UNRESOLVED', true)).toContain('and the reviewed pack’s facts');
    // Older hosts (no baseline state): pairs only, no claim about the result above.
    expect(baselineText([], undefined, 'UNRESOLVED')).toBe('no conflict found by the timing and access checks');
  });
  it('REAL: a cancellation time that makes the main card Depends keeps the standard check\'s own Conflicts wording', async () => {
    const f = validateCloudClauseFacts(goodC1(), FITNESS);
    const c = validateScenarioCandidates({ scenarioCandidates: [cancelTiming()] }, FITNESS, f.accepted);
    const built = await buildPack({ packId: 'pk_fitness-test', version: '0.1.0', scope: fxScope({}), docs: [{ ...FITNESS, rightsNote: 'synthetic' }],
      clauseFacts: f.accepted, scenarioCandidates: c.accepted, createdWith: { modelId: 'fake-model-for-tests', promptVersion: 'test', generatedAt: FX_NOW }, now: FX_NOW });
    if (!built.ok) throw new Error(built.issues.join(','));
    const o = fitnessOffer();
    const i = fxIntent();
    const h = packToEngineHints({ pack: built.pack, trust: 'bundled-reviewed', offer: o, intent: i, now: FX_NOW, engine: fxEngine });
    const plan = { optionId: o.selectedOptionId, addOnIds: o.addOns.filter((a) => a.initiallySelected).map((a) => a.id), purchaseAt: FX_NOW, cancelRequestAt: '2026-12-01T00:00:00Z' };
    const main = fxEngine.evaluate({ offer: o, intent: i, now: FX_NOW, plans: [plan] } as never).state;
    expect(main).toBe('UNRESOLVED');
    expect(h.state).toBe('VIOLATION_FOUND');
    const text = baselineText(h.baseline.pairs, h.state, main, true);
    expect(text).toMatch(/^conflicts with /);
    expect(text).toContain('This differs from the result above (Depends)');
    expect(text).not.toContain('undetermined');
    // Regression guard at the RENDERED level (confirmation review of 6b77f5c): the same real hints go
    // through packTestsInput into the PackTests component with a differing main state. If the component
    // or packTestsInput ever falls back to the main card's state, this fails.
    const el = await rowsFor(ACCESS);
    const input = packTestsInput({ packId: built.pack.packId, version: built.pack.version, trust: 'bundled-reviewed', provider: built.pack.createdWith.provider, hints: h } as never);
    expect(input?.baseline.state).toBe('VIOLATION_FOUND');
    act(() => root!.render(<PackTests input={input} mainState={main} />));
    const rendered = t(el.querySelector('[data-testid=pack-baseline]'));
    expect(rendered).toContain('Standard check (from this page): conflicts with ');
    expect(rendered).toContain('This differs from the result above (Depends)');
    expect(rendered).not.toContain('undetermined');
    expect(rendered).not.toContain('the same as the result above');
  });
  it('the rendered line uses the baseline state carried by packTestsInput', async () => {
    const el = await rowsFor(ACCESS);
    act(() => root!.render(<PackTests input={{ packId: 'pk_x', version: '1.0.0', trust: 'imported-candidate', candidates: [], material: { count: 0, pairs: [] }, baseline: { witnessCount: 0, pairs: [], state: 'UNRESOLVED' } }} mainState="UNRESOLVED" />));
    const b = t(el.querySelector('[data-testid=pack-baseline]'));
    expect(b).toContain('Standard check (from this page): undetermined (Depends)');
    expect(b).toContain('(0 failed requirements found; each is counted once per modeled case');
    expect(b).toMatch(/\)\. It is the same as the result above \(Depends\)\. The pack’s tests below are ranked against it\.$/);
    expect(b).not.toContain('no conflict found');
  });
});
