// @vitest-environment jsdom
/**
 * F15 expectation rows: each row is tied to the exact evidence behind it (F25 EvidenceQuote with
 * registry validation and exact-once Show on page), and says whose words it rests on — the
 * merchant's page or the user's own note. Real engine outputs on synthetic fixtures only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import type { Evidence } from '@sd/domain';
import { evaluate, reconcileExpectations } from '@sd/engine';
import { CrashTestCard, expectationsView } from '../src/index.js';
import { B_NOW, caseBIntent, caseBOffer, caseBPlan, completionB, mealKitA, registryFor, type Case } from './cases.js';

afterEach(cleanup);

const asUser = (reg: Map<string, Evidence>, ids?: string[]): Map<string, Evidence> => {
  for (const [k, e] of reg) if (!ids || ids.includes(k)) reg.set(k, { ...e, sourceKind: 'user_report', captureMethod: 'user_report' });
  return reg;
};
const rowsOf = (c: Case, reg?: Map<string, Evidence>) => expectationsView(reconcileExpectations(c.decision), c.intent, c.decision.state, reg);

describe('F15 expectation rows (view-model)', () => {
  it('page evidence: the mismatch row says "The terms" and carries the renewal clause as its own quote', () => {
    const c = completionB();
    const r = rowsOf(c, registryFor(c.offer)).find((x) => x.key === 'recurrence');
    expect(r?.status).toBe('mismatch');
    expect(r?.basis).toBe('page');
    expect(r?.text).toBe('The terms conflict with your renewal preference.');
    expect(r?.quotes.map((q) => q.quote)).toContain('then $119.88/year');
  });

  it('the user’s own note: the row never says "The terms" alone; it says it rests on what the user reported', () => {
    const c = completionB();
    for (const r of rowsOf(c, asUser(registryFor(c.offer)))) {
      expect(r.basis).toBe('user_report');
      expect(r.text.startsWith('The terms')).toBe(false);
      expect(r.text).toMatch(/^Based on what you reported/);
    }
    const rec = rowsOf(c, asUser(registryFor(c.offer))).find((x) => x.key === 'recurrence');
    expect(rec?.text).toBe('Based on what you reported, the terms conflict with your renewal preference.');
  });

  it('page and user evidence together are labelled as both; unresolvable evidence is never presented as the page', () => {
    const c = completionB();
    // A real mixed case: the renewal clause is page text, the "effective once processed" rule is the user's note.
    const offer = caseBOffer({ effectiveOn: { kind: 'observed', value: 'completion', refs: [{ evidenceId: 'ev_note', quote: 'my note: it counts once processed' }] } });
    const decision = evaluate({ offer, intent: caseBIntent(), now: B_NOW, plans: [caseBPlan()] });
    const mixed = asUser(registryFor(offer), ['ev_note']);
    const rec = expectationsView(reconcileExpectations(decision), caseBIntent(), decision.state, mixed).find((x) => x.key === 'recurrence');
    expect(rec?.status).toBe('mismatch');
    expect(rec?.basis).toBe('mixed');
    expect(rec?.text).toBe('Based on the page and what you reported, the terms conflict with your renewal preference.');
    expect(rec?.quotes.map((q) => q.quote)).toEqual(expect.arrayContaining(['then $119.88/year', 'my note: it counts once processed']));
    for (const r of rowsOf(c, new Map())) {
      if (r.quotes.length === 0) continue;
      expect(r.basis).toBe('unchecked');
      expect(r.text).toMatch(/^We couldn’t check where some of the text behind this comes from\./);
      expect(r.text).not.toMatch(/^The terms/);
    }
    for (const r of rowsOf(c)) if (r.quotes.length > 0) expect(r.basis).toBe('unchecked');
  });

  it('quantity mismatch on the meal kit cites the quantity quote, not the prices', () => {
    const c = mealKitA();
    const q = rowsOf(c, registryFor(c.offer)).find((x) => x.key === 'quantity');
    expect(q?.text).toBe('The terms conflict with the quantity you want.');
    expect(q?.quotes.map((x) => x.quote)).toEqual(['three boxes']);
  });
});

describe('F15 expectation rows (CrashTestCard, jsdom)', () => {
  it('each row shows its own quote with a working Show on page; the user-report control changes the wording', () => {
    const c = completionB();
    const show = vi.fn();
    const { container } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} registry={registryFor(c.offer)} currentRevision="rev1" onShowOnPage={show} />);
    const row = [...container.querySelectorAll('.sd-expectation')].find((r) => r.textContent?.includes('Your renewal preference:')) as HTMLElement;
    expect(row.querySelector('.sd-expectation__line')?.textContent).toBe('✕ Mismatch Your renewal preference: The terms conflict with your renewal preference.');
    const q = [...row.querySelectorAll('.sd-quote')].find((f) => f.textContent?.includes('“then $119.88/year”')) as HTMLElement;
    fireEvent.click(within(q).getByRole('button', { name: 'Show on page' }));
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ evidenceId: 'ev_checkout', quote: 'then $119.88/year' }));
    cleanup();
    const { container: u } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} registry={asUser(registryFor(c.offer))} currentRevision="rev1" onShowOnPage={vi.fn()} />);
    const urow = [...u.querySelectorAll('.sd-expectation')].find((r) => r.textContent?.includes('Your renewal preference:')) as HTMLElement;
    expect(urow.querySelector('.sd-expectation__line')?.textContent).toBe('✕ Mismatch Your renewal preference: Based on what you reported, the terms conflict with your renewal preference.');
    expect(urow.textContent).toContain('Your note');
  });

  it('a quote that is not found exactly once in the saved text gets the warning badge and no Show on page button', () => {
    const c = completionB();
    const reg = registryFor(c.offer);
    const ev = reg.get('ev_checkout') as Evidence;
    // The saved text now contains the renewal clause twice → ambiguous → not locatable.
    reg.set('ev_checkout', { ...ev, normalizedText: `${ev.normalizedText} | then $119.88/year` });
    const { container } = render(<CrashTestCard decision={c.decision} offer={c.offer} intent={c.intent} registry={reg} currentRevision="rev1" onShowOnPage={vi.fn()} />);
    const row = [...container.querySelectorAll('.sd-expectation')].find((r) => r.textContent?.includes('Your renewal preference:')) as HTMLElement;
    const q = [...row.querySelectorAll('.sd-quote')].find((f) => f.textContent?.includes('“then $119.88/year”')) as HTMLElement;
    expect(q.textContent).toContain('Not found exactly once in the saved page text');
    expect(within(q).queryByRole('button', { name: 'Show on page' })).toBeNull();
  });
});
