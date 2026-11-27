// @vitest-environment jsdom
/**
 * F29 ScanFindings: the "not checked" state (language gate), the E categories (resetting countdown,
 * guilt-worded decline with its neutral alternative) and N2 model notes. Renders REAL detector output
 * (@sd/extract rules → compile → scanPage) on synthetic fictional captures; the N2 note comes from a
 * hand-built adapter outcome (fake: not real inference) passed through the real applyN2 validator.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { CaptureResult, Evidence, InferenceOutcome } from '@sd/domain';
import { applyN2, buildN2Payload, compileOffer, rulesExtract, scanPage, validateProposal } from '../../extract/src/index.js';
import { CTX, capture, type S } from '../../extract/test/fixtures.js';
import { ScanFindings, SCAN_COPY } from '../src/index.js';
import { bannedIn } from './cases.js';

afterEach(cleanup);
const ACCUSE = ['dark pattern', 'deceptive', 'trick', 'scam', 'illegal', 'manipulat'];
const RAW = ['resetting_countdown', 'guilt_worded_decline', 'countdown_single_read', 'language_not_supported', 'ev_', 'confidence'];

const RENEW = 'Your membership renews automatically every year at $119.88 until you cancel. Cancel before your trial ends to avoid being charged.';
const base = (extra: S[] = []): S[] => [
  { id: 'head', role: 'heading', text: 'Fictional Yoga Club' },
  { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
  { id: 'renew', role: 'terms', text: RENEW },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
  ...extra,
];
const later = (c: CaptureResult): CaptureResult => ({ ...c, revision: `sha256:${'cd'.repeat(32)}`, capturedAt: '2026-11-26T00:05:00Z', requestId: 'req_test0002' });

async function run(c: CaptureResult, first: CaptureResult | null = c) {
  const v = validateProposal(rulesExtract(c), c);
  const r = await compileOffer(v.proposal!, c, { ...CTX, now: c.capturedAt > CTX.now ? c.capturedAt : CTX.now });
  return { result: scanPage({ capture: c, offer: r.offer, firstCapture: first }), registry: new Map<string, Evidence>(r.evidence.map((e) => [e.id, e])), revision: c.revision };
}
const clean = (t: string): void => {
  expect(bannedIn(t)).toEqual([]);
  for (const w of ACCUSE) expect(t.toLowerCase()).not.toContain(w);
  for (const w of RAW) expect(t).not.toContain(w);
  expect(t).not.toMatch(/\d+\s?%|score/i);
};

describe('F29 ScanFindings: not checked', () => {
  it('a non-English page renders the not-checked notice, never "nothing to note" and never a finding', async () => {
    for (const language of ['fr', 'und']) {
      const r = await run({ ...capture(base()), language });
      expect(r.result.status).toBe('not_checked');
      const { container } = render(<ScanFindings findings={r.result} registry={r.registry} currentRevision={r.revision} />);
      const t = container.textContent ?? '';
      expect(t).toContain(SCAN_COPY.notChecked.language_not_supported);
      expect(t).not.toContain(SCAN_COPY.none);
      expect(container.querySelectorAll('article')).toHaveLength(0);
      clean(t);
      cleanup();
    }
  });

  it('control: the same page in English renders its finding; an empty checked result says "nothing to note"', async () => {
    const r = await run(capture(base()));
    const a = render(<ScanFindings findings={r.result} registry={r.registry} currentRevision={r.revision} />);
    expect(a.container.textContent).toMatch(/Renewal stated away from the price/);
    cleanup();
    const b = render(<ScanFindings findings={{ status: 'checked', findings: [] }} />);
    expect(b.container.textContent).toContain(SCAN_COPY.none);
    expect(b.container.textContent).not.toContain('not checked');
  });
});

describe('F29 ScanFindings: E categories', () => {
  it('resetting countdown: the exact quote, both readings with their times, neutral copy', async () => {
    const first = capture(base([{ id: 'timer', role: 'notice', text: 'Your discount is reserved — offer ends in 07:12' }]));
    const now = later(capture(base([{ id: 'timer', role: 'notice', text: 'Your discount is reserved — offer ends in 09:58' }])));
    const r = await run(now, first);
    const { container } = render(<ScanFindings findings={r.result} registry={r.registry} currentRevision={r.revision} />);
    const t = container.textContent ?? '';
    expect(t).toMatch(/Countdown showed more time on a later read: Your discount is reserved/);
    expect(t).toMatch(/“Your discount is reserved — offer ends in 09:58”/);
    expect(t).toMatch(/When Square Deal first read this page: 07:12 left/);
    expect(t).toMatch(/When it read the page again: 09:58 left/);
    expect(t).toContain(SCAN_COPY.categories.resetting_countdown.why);
    clean(t);
  });

  it('guilt-worded decline: exact label and the fixed neutral alternative; unknown variant has no alternative', async () => {
    const r = await run(capture(base([{ id: 'decline', role: 'button_label', text: 'No thanks, I don’t want to save money' }])));
    const a = render(<ScanFindings findings={r.result} registry={r.registry} currentRevision={r.revision} />);
    const t = a.container.textContent ?? '';
    expect(t).toMatch(/Guilt-worded way to say no: No thanks, I don’t want to save money/);
    expect(t).toMatch(/A neutral way to offer the same choice: “No thanks”/);
    clean(t);
    cleanup();
    const u = await run(capture(base([{ id: 'decline', role: 'other', text: 'No thanks, I don’t want to save money' }])));
    const b = render(<ScanFindings findings={u.result} registry={u.registry} currentRevision={u.revision} />);
    expect(b.container.textContent).toContain(SCAN_COPY.unknown.decline_control_not_identified);
    expect(b.container.textContent).not.toContain(SCAN_COPY.neutralAlternative);
  });
});

describe('F29 ScanFindings: N2 model notes (fake: not real inference)', () => {
  it('a validated model explanation is labelled as the on-device AI\'s, separate from the rules sentence', async () => {
    const c = capture(base());
    const r = await run(c);
    if (r.result.status !== 'checked') throw new Error('checked');
    const payload = buildN2Payload(c, r.result.findings)!;
    const fake: InferenceOutcome<unknown> = { ok: true, source: 'on_device', durationMs: 1, promptId: 'N2_classifyPattern', promptVersion: 'n2-1',
      value: { items: [{ findingIndex: 0, category: 'renewal_not_near_price', explanation: 'The yearly renewal appears only in the terms.', evidenceRefs: [{ evidenceId: 'ev_renew', quote: 'Your membership renews automatically every year at $119.88 until you cancel' }] }] } };
    const applied = applyN2(r.result.findings, fake, c, payload);
    expect(applied.applied).toBe(1);
    const { container } = render(<ScanFindings findings={{ status: 'checked', findings: applied.findings }} registry={r.registry} currentRevision={r.revision} />);
    const note = container.querySelector('[data-model-note]');
    expect(note?.textContent).toBe(`${SCAN_COPY.modelExplanation}The yearly renewal appears only in the terms.`);
    expect(container.textContent).toContain('What this may mean: Renews automatically');
  });

  it('a model note on an unknown finding is worded as a suggestion only', () => {
    const { container } = render(<ScanFindings findings={{ status: 'checked', findings: [{
      category: 'preselected_optional_addon', status: 'unknown', subject: { kind: 'add_on', id: 'addon_x', label: 'Gift wrap' }, observedFacts: [],
      suspectedPattern: null, unknownBecause: 'initial_state_not_observed', confidence: 'none',
      modelNote: { kind: 'suspected_model', text: 'The box looks ticked by default.', source: 'on_device', promptVersion: 'n2-1' },
    }] }} />);
    expect(container.querySelector('[data-model-note]')?.textContent).toBe(`${SCAN_COPY.modelSuspected}The box looks ticked by default.`);
    expect(container.textContent).not.toContain('What this may mean');
  });
});

describe('review: the typed scan result is the only way to render scan findings (compile-time guards)', () => {
  it('a bare findings array is a type error, and @sd/extract does not export scanPatterns', async () => {
    const extract = await import('../../extract/src/index.js');
    // @ts-expect-error scanPatterns is test-internal: a UI must call scanPage (keeps the not-checked state)
    expect(extract.scanPatterns).toBeUndefined();
    // @ts-expect-error a bare array would drop the language/revision gate
    const { container } = render(<ScanFindings findings={[]} />);
    expect(container).toBeTruthy();
  });
});
