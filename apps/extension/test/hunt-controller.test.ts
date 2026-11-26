/**
 * F08 Evidence Hunter flows in PanelController. REAL: @sd/extract adapters (rules claims + compile),
 * the pure engine. FAKE (labelled): the capture port and the selection port (synthetic fictional
 * page + synthetic selections; jsdom/node has no chrome.*). No model (local: null → rules only).
 */
import { describe, expect, it, vi } from 'vitest';
import { CaptureResultSchema, type CaptureResult, type Intent, type SelectionResult } from '@sd/domain';
import { PanelController, type PanelState, type SelectionPort } from '../src/panel/controller.js';
import { extractPort, merchantKeyFor } from '../src/panel/adapters.js';
import { selection } from './hunt-fixtures.js';

const NOW = '2026-11-26T00:00:00Z';
const REV1 = `sha256:${'1'.repeat(64)}`;
const REV2 = `sha256:${'2'.repeat(64)}`;
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice'; text: string };
/** One-option fictional annual trial whose cancellation effective time is ambiguous (store scenario C shape). */
const PAGE: S[] = [
  { id: 'head', role: 'heading', text: 'Annual membership' },
  { id: 'price', role: 'price', text: 'Try 7 days free, then $119.88 per year.' },
  { id: 'total', role: 'total', text: 'Due today: $0.00' },
  { id: 'renew', role: 'terms', text: 'Your membership renews automatically each year. Cancel before your trial ends to avoid being charged.' },
  { id: 'proc', role: 'terms', text: 'Cancellation requests are processed within 72 hours.' },
  { id: 'eff', role: 'terms', text: 'Cancellation is effective in line with our processing times.' },
  { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
  { id: 'stmt', role: 'terms', text: 'There are no other charges. There is no minimum term. There is no cancellation fee.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
];
const URL1 = 'https://store.example.test/checkout';
const page = (snips: S[] = PAGE, revision = REV1): CaptureResult => CaptureResultSchema.parse({
  type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: URL1, revision, capturedAt: NOW, language: 'en', title: 'Fictional checkout', controls: [],
  snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: 'visible', order: i })),
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
const intent: Intent = {
  id: 'intent_t', revision: 'i1', currency: 'USD', horizonEnd: '2027-12-01T00:00:00Z', recurrencePolicy: 'no_renewal_charge',
  explicitlyConfirmed: true, confirmedAt: NOW,
};
const help = (text: string, o: Parameters<typeof selection>[1] = {}): SelectionResult => selection(text, { url: 'https://store.example.test/help/cancel', ...o });

function setup(pages: CaptureResult[] = [page()]) {
  const queue = [...pages];
  const capture = vi.fn(async () => queue.shift() ?? page());
  let revCb: (r: string) => void = () => undefined;
  const reads: SelectionResult[] = [];
  const read = vi.fn<SelectionPort['read']>(async () => { const r = reads.shift(); if (!r) throw new Error('no selection queued'); return r; });
  const c = new PanelController({
    capture: { capture, onRevisionChanged: (cb) => { revCb = cb; return () => undefined; } },
    extract: extractPort, local: null, now: () => NOW, merchantKeyFor, selection: { read },
  });
  c.setIntent(intent);
  return { c, capture, read, reads, fireRevision: (r: string) => revCb(r) };
}
type Ready = Extract<PanelState, { phase: 'ready' | 'stale' }>;
const ready = (c: PanelController): Ready => { const s = c.state; if (s.phase !== 'ready' && s.phase !== 'stale') throw new Error(s.phase); return s; };
const fact = (s: Ready, k: 'effectiveOn') => s.offer.cancellation[k];

describe('PanelController.useSelection (F08)', () => {
  it('an applicable help-page sentence answers the open effective-time question; decision recomputed; provenance = policy page', async () => {
    const { c, reads } = setup();
    await c.check();
    c.setCancelAt('2026-12-01T10:00:00Z'); // 130 h after purchase: inside the 72 h window before the trial ends
    const before = ready(c);
    expect(fact(before, 'effectiveOn').kind).toBe('unknown');
    expect(before.verify?.nextQuestion?.field).toBe('cancellation.effectiveOn');
    reads.push(help('Cancellation takes effect at the time we receive your request.'));
    await c.useSelection();
    const after = ready(c);
    expect(after.hunt.last).toMatchObject({ kind: 'used', sourceKind: 'policy', field: 'cancellation.effectiveOn', effect: 'answered', conflicts: [] });
    expect(fact(after, 'effectiveOn')).toMatchObject({ kind: 'observed', value: 'request' });
    expect(after.verify?.state).not.toBe(before.verify?.state);
    expect(after.verify?.nextQuestion?.field).not.toBe('cancellation.effectiveOn');
    const ev = after.evidence.find((e) => e.id === 'ev_sel_0001');
    expect(ev).toMatchObject({ sourceKind: 'policy', captureMethod: 'selection', sanitizedOrigin: 'https://store.example.test' });
    expect(after.extraction.source).toBe('rules');
    expect(after.cancelAt).toBe('2026-12-01T10:00:00Z');
    // Every evidence record of the result is bound to the combined revision (quotes are not "changed").
    expect(new Set(after.evidence.map((e) => e.revision))).toEqual(new Set([after.capture.revision]));
    expect(c.currentRevision).toBe(after.capture.revision);
  });

  it('a contradicting sentence becomes a conflict (UNRESOLVED), citing both sides — never a silent preference', async () => {
    const snips = PAGE.map((s) => (s.id === 'eff' ? { ...s, text: 'Cancellation takes effect when processing is complete.' } : s));
    const { c, reads } = setup([page(snips)]);
    await c.check();
    expect(fact(ready(c), 'effectiveOn')).toMatchObject({ kind: 'observed', value: 'completion' });
    reads.push(help('Cancellation takes effect at the time we receive your request.'));
    await c.useSelection();
    const s = ready(c);
    const f = fact(s, 'effectiveOn');
    expect(f.kind).toBe('conflict');
    if (f.kind === 'conflict') expect(f.refs.map((r) => r.evidenceId).sort()).toEqual(['ev_eff', 'ev_sel_0001']);
    expect(s.hunt.last).toMatchObject({ kind: 'used', conflicts: ['cancellation.effectiveOn'] });
  });

  it('a sentence about another plan/region is NOT combined: offer, evidence and decision are unchanged, with reasons', async () => {
    const { c, reads } = setup();
    await c.check();
    c.setCancelAt('2026-12-01T10:00:00Z');
    const before = ready(c);
    reads.push(help('Yes. On the Monthly plan for UK customers, cancellation takes effect immediately.', { heading: 'FAQ' }));
    await c.useSelection();
    const after = ready(c);
    expect(after.hunt.last?.kind).toBe('not_used');
    if (after.hunt.last?.kind === 'not_used') {
      expect(after.hunt.last.reasons).toEqual([
        'It is about the Monthly plan, but the checkout you checked is for Annual membership.',
        'It is for customers in the United Kingdom; the checkout doesn’t say it is for that region.',
      ]);
    }
    expect(after.offer).toBe(before.offer);
    expect(after.evidence).toBe(before.evidence);
    expect(after.verify).toBe(before.verify);
  });

  it('typed refusals from the content side change nothing (no selection, too long, not visible, not page text)', async () => {
    const { c, reads } = setup();
    await c.check();
    const before = ready(c);
    for (const status of ['no_selection', 'too_long', 'not_visible', 'not_page_text'] as const) {
      reads.push({ ...help('x'), status, selection: null } as SelectionResult);
      await c.useSelection();
      expect(ready(c).hunt.last).toEqual({ kind: 'no_text', status });
      expect(ready(c).offer).toBe(before.offer);
    }
  });

  it('a sentence the fixed rules cannot read a term from changes nothing (no_term)', async () => {
    const { c, reads } = setup();
    await c.check();
    const before = ready(c);
    reads.push(help('We value every member of our fictional community.'));
    await c.useSelection();
    expect(ready(c).hunt.last).toEqual({ kind: 'no_term', quote: 'We value every member of our fictional community.' });
    expect(ready(c).offer).toBe(before.offer);
  });

  it('another page while the checkout result is STALE → refused (check the checkout again first)', async () => {
    const { c, reads, fireRevision } = setup();
    await c.check();
    fireRevision(REV2);
    expect(c.state.phase).toBe('stale');
    reads.push(help('Cancellation takes effect at the time we receive your request.'));
    await c.useSelection();
    const s = ready(c);
    expect(s.phase).toBe('stale');
    expect(s.hunt.last).toMatchObject({ kind: 'failed' });
  });

  it('same page whose revision changed (e.g. an on-page terms section was opened) → the checkout is re-read first, then combined', async () => {
    const opened = page([...PAGE, { id: 'terms_sec', role: 'terms', text: 'Cancellation takes effect at the time we receive your request.' }], REV2);
    const { c, reads, capture, fireRevision } = setup([page(), opened]);
    await c.check();
    fireRevision(REV2);
    reads.push(selection('Cancellation takes effect at the time we receive your request.', { url: URL1 }));
    await c.useSelection();
    expect(capture).toHaveBeenCalledTimes(2);
    const s = ready(c);
    expect(s.phase).toBe('ready');
    expect(s.hunt.checkout.revision).toBe(REV2);
    expect(s.hunt.last).toMatchObject({ kind: 'used', sourceKind: 'checkout' });
    expect(s.evidence.find((e) => e.id === 'ev_sel_0001')).toMatchObject({ sourceKind: 'checkout', captureMethod: 'selection' });
  });

  it('a new check clears applied selections; a page change during a hunt discards it', async () => {
    const { c, reads, read, fireRevision } = setup([page(), page()]);
    await c.check();
    reads.push(help('Cancellation takes effect at the time we receive your request.'));
    await c.useSelection();
    expect(ready(c).hunt.applied.length).toBe(1);
    await c.check();
    expect(ready(c).hunt.applied).toEqual([]);
    expect(fact(ready(c), 'effectiveOn').kind).toBe('unknown');
    read.mockImplementationOnce(async () => { fireRevision(REV2); return help('Cancellation takes effect at the time we receive your request.'); });
    await c.useSelection();
    expect(c.state.phase).toBe('stale');
    expect(fact(ready(c), 'effectiveOn').kind).toBe('unknown');
  });

  it('selection port errors are reported as typed copy, never thrown', async () => {
    const { c } = setup();
    await c.check();
    await c.useSelection(); // nothing queued → the fake port throws
    expect(ready(c).hunt.last).toEqual({ kind: 'failed', message: 'no selection queued' });
    expect(ready(c).hunt.busy).toBe(false);
  });
});

describe('PanelController.recheck (F16/F34)', () => {
  it('re-reads and compiles without touching the shown result; demo-store flag from page context', async () => {
    const { c, reads } = setup([page(), page()]);
    await c.check();
    const before = c.state;
    reads.push({ ...help('x'), status: 'context_only', selection: null, demoStore: true } as SelectionResult);
    const r = await c.recheck();
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.demoStore).toBe(true); expect(r.merchantKey).toBe('store.example.test'); expect(r.claims).not.toBeNull(); }
    expect(c.state).toBe(before);
  });
});
